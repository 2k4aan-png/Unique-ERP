import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.js';
import { db } from './server/db/sheetsAdapter.js';

async function startServer() {
  const app = createApiApp();
  const PORT = Number(process.env.PORT || 3000);

  // ---------- VITE DEV MIDDLEWARE / PRODUCTION STATIC ----------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Unique Aluminium ERP] Server running on http://0.0.0.0:${PORT}`);
    if (db.isGoogleSheetsActive()) {
      db.initializeSchema()
        .then((res) => {
          console.log(
            `[GoogleSheets] Connected to "${res.status.spreadsheetTitle || 'Spreadsheet'}" — created ${res.createdTabs.length} tabs, updated ${res.updatedHeaders.length} header rows.`
          );
        })
        .catch((err) => {
          console.warn('[GoogleSheets] Startup schema initialization warning:', (err as Error).message);
        });
    }
  });
}

startServer().catch((err) => {
  console.error('[Unique Aluminium ERP] Fatal startup error:', err);
  process.exit(1);
});

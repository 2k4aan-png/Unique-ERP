import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  authenticateUser,
  AuthedRequest,
  changeUserPassword,
  hasOwnerAccount,
  requireAuth,
  revokeSessionToken,
  setupInitialOwner,
} from './server/auth.ts';
import { crmRouter } from './server/routes/crmRoutes.ts';
import { inventoryHardwareRouter } from './server/routes/inventoryHardwareRoutes.ts';
import { hrFinanceRouter } from './server/routes/hrFinanceRoutes.ts';
import { db } from './server/db/sheetsAdapter.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '15mb' }));

  // ---------- AUTH ROUTES ----------
  app.get('/api/auth/status', async (_req, res) => {
    try {
      const [ownerReady, settings] = await Promise.all([
        hasOwnerAccount(),
        db.getBusinessSettings().catch(() => null),
      ]);
      res.json({
        setupRequired: !ownerReady,
        businessName: settings?.businessName || 'UNIQUE ALUMINIUM & INTERIORS',
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/setup', async (req, res) => {
    const schema = z.object({
      username: z.string().trim().min(3, 'User ID must be at least 3 characters').max(40),
      fullName: z.string().trim().optional(),
      password: z.string().min(4, 'Password must be at least 4 characters'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup data' });
      return;
    }
    try {
      const session = await setupInitialOwner(parsed.data);
      res.status(201).json(session);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const schema = z.object({
      username: z.string().trim().min(1, 'User ID is required'),
      password: z.string().min(1, 'Password is required'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'User ID and password are required' });
      return;
    }
    try {
      const session = await authenticateUser(parsed.data.username, parsed.data.password);
      if (!session) {
        res.status(401).json({ error: 'Invalid User ID or password' });
        return;
      }
      res.json(session);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(4, 'New password must be at least 4 characters'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload' });
      return;
    }
    try {
      await changeUserPassword(req.user!.username, parsed.data.currentPassword, parsed.data.newPassword);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    revokeSessionToken(token);
    res.json({ ok: true });
  });

  // ---------- ERP API ROUTERS ----------
  app.use('/api', crmRouter);
  app.use('/api', inventoryHardwareRouter);
  app.use('/api', hrFinanceRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // ---------- VITE DEV MIDDLEWARE / PRODUCTION STATIC ----------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

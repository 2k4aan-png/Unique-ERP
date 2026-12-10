import 'dotenv/config';
import express from 'express';
import { z } from 'zod';
import {
  authenticateUser,
  AuthedRequest,
  changeUserPassword,
  hasOwnerAccount,
  requireAuth,
  revokeSessionToken,
  setupInitialOwner,
} from './auth.js';
import { crmRouter } from './routes/crmRoutes.js';
import { inventoryHardwareRouter } from './routes/inventoryHardwareRoutes.js';
import { hrFinanceRouter } from './routes/hrFinanceRoutes.js';
import { publicBillRouter } from './routes/publicBillRoutes.js';
import { db } from './db/sheetsAdapter.js';

export function createApiApp(options?: { serverless?: boolean }): express.Express {
  const app = express();

  app.set('trust proxy', 1);
  if (options?.serverless) {
    app.use((req, _res, next) => {
      if (req.url) {
        const parsed = new URL(req.url, 'http://localhost');
        if (parsed.pathname.startsWith('/.netlify/functions/api')) {
          const rest = parsed.pathname.slice('/.netlify/functions/api'.length).replace(/^\/+/, '');
          const qs = parsed.searchParams.toString();
          req.url = rest ? `/api/${rest}${qs ? `?${qs}` : ''}` : `/api/server${qs ? `?${qs}` : ''}`;
        } else if (
          parsed.pathname === '/api/server' ||
          parsed.pathname === '/api/server.js' ||
          parsed.pathname === '/api/index' ||
          parsed.pathname === '/api/index.js' ||
          parsed.pathname === '/api'
        ) {
          const vpath = parsed.searchParams.get('__vpath');
          if (vpath !== null) {
            parsed.searchParams.delete('__vpath');
            const qs = parsed.searchParams.toString();
            const cleanPath = vpath.replace(/^\/+/, '');
            req.url = `/api/${cleanPath}${qs ? `?${qs}` : ''}`;
          }
        } else if (!parsed.pathname.startsWith('/api')) {
          req.url = req.url.startsWith('/') ? `/api${req.url}` : `/api/${req.url}`;
        }
      }
      next();
    });
  }
  app.use(express.json({ limit: '15mb' }));

  // Ensure post-mutation reads always bypass in-memory cache (crucial on multi-instance serverless like Vercel)
  app.use((req, _res, next) => {
    if (req.headers['x-fresh-read'] === '1' || req.query.fresh === '1') {
      db.runWithFreshReads(() => next());
    } else {
      next();
    }
  });

  app.get(['/api', '/api/index', '/api/server'], (_req, res) => {
    res.json({ ok: true, sheetsConfigured: db.isGoogleSheetsActive() });
  });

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

  // ---------- PUBLIC SIGNED BILL PDF ROUTE (FOR WHATSAPP CUSTOMERS) ----------
  app.use('/api/public', publicBillRouter);

  // ---------- ERP API ROUTERS ----------
  app.use('/api', crmRouter);
  app.use('/api', inventoryHardwareRouter);
  app.use('/api', hrFinanceRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}

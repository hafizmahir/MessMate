import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import helmet from 'helmet';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB, getDbStatus, isCloudinaryConfigured } from './server/config/db.ts';
import { env, hasCustomJwtSecrets } from './server/config/env.ts';
import { sanitizeRequestBody } from './server/middleware/auth.ts';
import adminRoutes from './server/routes/adminRoutes.ts';
import authRoutes from './server/routes/authRoutes.ts';
import depositRoutes from './server/routes/depositRoutes.ts';
import expenseRoutes from './server/routes/expenseRoutes.ts';
import feedbackRoutes from './server/routes/feedbackRoutes.ts';
import financeRoutes from './server/routes/financeRoutes.ts';
import ledgerRoutes from './server/routes/ledgerRoutes.ts';
import managerRequestRoutes from './server/routes/managerRequestRoutes.ts';
import marketRoutes from './server/routes/marketRoutes.ts';
import mealRoutes from './server/routes/mealRoutes.ts';
import memberRoutes from './server/routes/memberRoutes.ts';
import messRoutes from './server/routes/messRoutes.ts';
import monthlyAccountRoutes from './server/routes/monthlyAccountRoutes.ts';
import reportRoutes from './server/routes/reportRoutes.ts';
import { isEmailConfigured } from './server/services/emailService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  const allowedOrigins = new Set<string>(
    [
      env.APP_URL,
      env.CLIENT_URL,
      ...env.CORS_ORIGINS,
      `http://localhost:${env.PORT}`,
      `http://127.0.0.1:${env.PORT}`,
    ].filter(Boolean)
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalizedOrigin = origin.replace(/\/+$/, '');
        if (
          allowedOrigins.has(normalizedOrigin) ||
          normalizedOrigin.endsWith('.run.app') ||
          normalizedOrigin.endsWith('.netlify.app')
        ) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(sanitizeRequestBody);

  // Non-fatal initial MongoDB Atlas connection attempt
  await connectDB();

  app.get('/api/health', async (_req: Request, res: Response) => {
    const db = getDbStatus();
    res.json({
      ok: true,
      database: db,
      jwtSecretsConfigured: hasCustomJwtSecrets(),
      cloudinaryConfigured: isCloudinaryConfigured(),
      emailConfigured: isEmailConfigured(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/messes', messRoutes);
  app.use('/api/messes/:messId/members', memberRoutes);
  app.use('/api/messes/:messId/meals', mealRoutes);
  app.use('/api/messes/:messId/market-purchases', marketRoutes);
  app.use('/api/messes/:messId/deposits', depositRoutes);
  app.use('/api/messes/:messId/expenses', expenseRoutes);
  app.use('/api/messes/:messId/monthly-accounts', monthlyAccountRoutes);
  app.use('/api/messes/:messId/reports', reportRoutes);
  app.use('/api/messes/:messId/ledger', ledgerRoutes);
  app.use('/api/messes/:messId/feedback', feedbackRoutes);
  app.use('/api/messes/:messId/manager-requests', managerRequestRoutes);

  // Section 14 top-level REST API aliases (resolve active mess automatically)
  app.use('/api/members', memberRoutes);
  app.use('/api/meals', mealRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/deposits', depositRoutes);
  app.use('/api/expenses', expenseRoutes);
  app.use('/api/monthly-accounts', monthlyAccountRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/ledger', ledgerRoutes);

  app.use('/api', financeRoutes);

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global API error handler (multer, JSON syntax, etc.)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 400;
    res.status(status).json({ error: message });
  });

  if (env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(env.PORT, '0.0.0.0', () => {
    const db = getDbStatus();
    console.log(
      `[MessMate] Server running on http://0.0.0.0:${env.PORT} | MongoDB: ${
        db.connected ? 'connected' : db.configured ? 'connecting/retry' : 'not configured'
      }`
    );
  });
}

startServer().catch((err) => {
  console.error('[MessMate] Fatal startup error:', err);
  process.exit(1);
});

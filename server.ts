import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { HttpError, store } from './server/store.ts';
import type { UserProfile } from './src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const rawPort = Number(process.env.PORT);
const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000;
const COOKIE_NAME = 'stocker_session';

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
  usedCookieAuth?: boolean;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
}

function extractAuth(req: Request): { token: string | null; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, fromCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) {
    return { token: cookies[COOKIE_NAME], fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

function setSessionCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${60 * 60 * 24 * 7}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function verifySameOriginOrHeader(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'STOCKER') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const targetHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    return Boolean(originHost && targetHost && originHost === targetHost);
  } catch {
    return false;
  }
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  void (async () => {
    const { token, fromCookie } = extractAuth(req);
    const user = await store.getUserByToken(token);
    if (!user || !token) {
      res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
      return;
    }
    if (
      fromCookie &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      !verifySameOriginOrHeader(req)
    ) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }
    req.user = user;
    req.authToken = token;
    req.usedCookieAuth = fromCookie;
    next();
  })().catch(next);
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    if (req.user?.role !== 'ADMIN') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

function asyncHandler(
  fn: (req: AuthenticatedRequest, res: Response) => Promise<void> | void
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

// Zod validation schemas
const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(80),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

const tradeSchema = z.object({
  symbol: z.string().trim().min(1).max(16),
  quantity: z.number().int().positive().max(100000),
  idempotencyKey: z.string().trim().min(8).max(120),
});

const walletTransferSchema = z.object({
  amount: z.number().positive().max(1000000),
  note: z.string().trim().max(80).optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
});

const profilePatchSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  riskProfile: z.enum(['Conservative', 'Balanced', 'Growth']).optional(),
  emailAlerts: z.boolean().optional(),
  priceAlerts: z.boolean().optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

const feedbackSchema = z.object({
  name: z.string().trim().min(2, 'Name is required.').max(80),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  subject: z.string().trim().min(3, 'Subject is required.').max(120),
  category: z.enum(['Support', 'Bug Report', 'Feature Request', 'Academic Inquiry']),
  message: z.string().trim().min(10, 'Message must be at least 10 characters.').max(2000),
});

const adminTickSchema = z.object({
  volatility: z.enum(['Low', 'Normal', 'High']).optional(),
});

const adminPriceSchema = z.object({
  price: z.number().positive().max(500000),
});

const adminTicketStatusSchema = z.object({
  status: z.enum(['Open', 'In Review', 'Resolved']),
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public liveness health check (used by AWS Elastic Beanstalk load balancer target group)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'stocker-api',
      backend: store.backendName,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness check verifying active datastore connectivity without exposing secrets
  app.get('/api/health/ready', async (_req, res) => {
    try {
      await store.checkHealth();
      res.json({
        status: 'ready',
        service: 'stocker-api',
        backend: store.backendName,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[STOCKER Readiness Check Failed]', err instanceof Error ? err.message : err);
      res.status(503).json({
        status: 'unavailable',
        service: 'stocker-api',
        backend: store.backendName,
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Auth status & session
  app.get(
    '/api/auth/me',
    asyncHandler(async (req, res) => {
      const { token } = extractAuth(req);
      const [user, adminSetupAvailable] = await Promise.all([
        store.getUserByToken(token),
        store.isAdminSetupAvailable(),
      ]);
      if (!user) {
        res.json({
          user: null,
          wallet: null,
          adminSetupAvailable,
        });
        return;
      }
      const { wallet, summary } = await store.getPortfolio(user.id);
      res.json({
        user,
        wallet,
        summary,
        adminSetupAvailable,
      });
    })
  );

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration data.' });
        return;
      }
      const { user, wallet, token } = await store.registerUser(parsed.data);
      setSessionCookie(res, token);
      res.status(201).json({ user, wallet, token });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login credentials.' });
        return;
      }
      const { user, wallet, token } = await store.loginUser(parsed.data);
      setSessionCookie(res, token);
      res.json({ user, wallet, token });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const { token } = extractAuth(req);
      await store.logout(token);
      clearSessionCookie(res);
      res.json({ ok: true });
    })
  );

  // One-time first-run admin bootstrap (locks itself once claimed or when ADMIN_PASSCODE is set)
  app.post(
    '/api/admin/claim',
    asyncHandler(async (req, res) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid administrator details.' });
        return;
      }
      const { user, wallet, token } = await store.claimFirstAdmin(parsed.data);
      setSessionCookie(res, token);
      res.status(201).json({ user, wallet, token });
    })
  );

  // Market data endpoints (public for exploration on Home / Stock Market / Stock Details)
  app.get(
    '/api/stocks',
    asyncHandler(async (req, res) => {
      const query = typeof req.query.q === 'string' ? req.query.q : undefined;
      const sector = typeof req.query.sector === 'string' ? req.query.sector : undefined;
      const [{ stocks, meta }, sectors] = await Promise.all([
        store.getStocks(query, sector),
        store.getSectors(),
      ]);
      res.json({ stocks, sectors, meta });
    })
  );

  app.get(
    '/api/stocks/:symbol',
    asyncHandler(async (req, res) => {
      const [stock, { meta }] = await Promise.all([
        store.getStockBySymbol(req.params.symbol),
        store.getStocks(),
      ]);
      res.json({ stock, meta });
    })
  );

  // Public or authenticated tick refresh for educational demo
  app.post(
    '/api/market/tick',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = adminTickSchema.safeParse(req.body ?? {});
      const { stocks, meta } = await store.advanceSimulationTick(
        parsed.success ? parsed.data.volatility : undefined
      );
      res.json({ stocks, meta });
    })
  );

  // Portfolio & Wallet
  app.get(
    '/api/portfolio',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [data, { meta }] = await Promise.all([
        store.getPortfolio(req.user!.id),
        store.getStocks(),
      ]);
      res.json({ ...data, marketMeta: meta });
    })
  );

  app.post(
    '/api/portfolio/reset',
    requireAuth,
    asyncHandler(async (req, res) => {
      await store.resetWallet(req.user!.id);
      const portfolio = await store.getPortfolio(req.user!.id);
      res.json(portfolio);
    })
  );

  // Virtual Wallet Deposit & Withdraw (server-validated, idempotent, atomic)
  app.post(
    '/api/wallet/deposit',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = walletTransferSchema.safeParse({
        amount: Number(req.body?.amount),
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        idempotencyKey: req.body?.idempotencyKey || crypto.randomUUID(),
      });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid deposit request.' });
        return;
      }
      const result = await store.executeDeposit({
        userId: req.user!.id,
        amount: parsed.data.amount,
        note: parsed.data.note,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      const portfolio = await store.getPortfolio(req.user!.id);
      res.status(result.duplicate ? 200 : 201).json({ ...result, portfolio });
    })
  );

  app.post(
    '/api/wallet/withdraw',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = walletTransferSchema.safeParse({
        amount: Number(req.body?.amount),
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        idempotencyKey: req.body?.idempotencyKey || crypto.randomUUID(),
      });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid withdrawal request.' });
        return;
      }
      const result = await store.executeWithdraw({
        userId: req.user!.id,
        amount: parsed.data.amount,
        note: parsed.data.note,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      const portfolio = await store.getPortfolio(req.user!.id);
      res.status(result.duplicate ? 200 : 201).json({ ...result, portfolio });
    })
  );

  // Trading (server-validated, idempotent, atomic)
  app.post(
    '/api/trade/buy',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = tradeSchema.safeParse({
        symbol: req.body?.symbol,
        quantity: Number(req.body?.quantity),
        idempotencyKey: req.body?.idempotencyKey || crypto.randomUUID(),
      });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid buy order.' });
        return;
      }
      const result = await store.executeBuy({
        userId: req.user!.id,
        symbol: parsed.data.symbol,
        quantity: parsed.data.quantity,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      const portfolio = await store.getPortfolio(req.user!.id);
      res.status(result.duplicate ? 200 : 201).json({ ...result, portfolio });
    })
  );

  app.post(
    '/api/trade/sell',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = tradeSchema.safeParse({
        symbol: req.body?.symbol,
        quantity: Number(req.body?.quantity),
        idempotencyKey: req.body?.idempotencyKey || crypto.randomUUID(),
      });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid sell order.' });
        return;
      }
      const result = await store.executeSell({
        userId: req.user!.id,
        symbol: parsed.data.symbol,
        quantity: parsed.data.quantity,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      const portfolio = await store.getPortfolio(req.user!.id);
      res.status(result.duplicate ? 200 : 201).json({ ...result, portfolio });
    })
  );

  // Transactions
  app.get(
    '/api/transactions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const type = typeof req.query.type === 'string' ? req.query.type : undefined;
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : undefined;
      const transactions = await store.getTransactions(req.user!.id, type, symbol);
      res.json({ transactions });
    })
  );

  // Watchlist
  app.get(
    '/api/watchlist',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await store.getWatchlist(req.user!.id);
      res.json({ items });
    })
  );

  app.post(
    '/api/watchlist',
    requireAuth,
    asyncHandler(async (req, res) => {
      const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol : '';
      if (!symbol) {
        res.status(400).json({ error: 'Stock symbol is required.' });
        return;
      }
      await store.addToWatchlist(req.user!.id, symbol);
      const items = await store.getWatchlist(req.user!.id);
      res.status(201).json({ items });
    })
  );

  app.delete(
    '/api/watchlist/:symbol',
    requireAuth,
    asyncHandler(async (req, res) => {
      await store.removeFromWatchlist(req.user!.id, req.params.symbol);
      const items = await store.getWatchlist(req.user!.id);
      res.json({ items });
    })
  );

  // Profile & Settings
  app.patch(
    '/api/profile',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = profilePatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' });
        return;
      }
      const user = await store.updateProfile(req.user!.id, parsed.data);
      res.json({ user });
    })
  );

  app.post(
    '/api/profile/password',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid password input.' });
        return;
      }
      await store.changePassword(
        req.user!.id,
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      res.json({ ok: true });
    })
  );

  // Feedback / Contact Us
  app.post(
    '/api/contact',
    asyncHandler(async (req, res) => {
      const parsed = feedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please check the form fields.' });
        return;
      }
      const { token } = extractAuth(req);
      const user = await store.getUserByToken(token);
      const ticket = await store.submitFeedback({
        userId: user?.id ?? null,
        ...parsed.data,
      });
      res.status(201).json({ ticket });
    })
  );

  app.get(
    '/api/contact/mine',
    requireAuth,
    asyncHandler(async (req, res) => {
      const tickets = await store.getUserTickets(req.user!.id);
      res.json({ tickets });
    })
  );

  // Admin Console Endpoints
  app.get(
    '/api/admin/overview',
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const overview = await store.getAdminOverview();
      res.json(overview);
    })
  );

  app.post(
    '/api/admin/stocks/:symbol/price',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const parsed = adminPriceSchema.safeParse({ price: Number(req.body?.price) });
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid positive price.' });
        return;
      }
      const stock = await store.setStockPrice(req.params.symbol, parsed.data.price);
      res.json({ stock });
    })
  );

  app.patch(
    '/api/admin/tickets/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const parsed = adminTicketStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ticket status.' });
        return;
      }
      const ticket = await store.updateTicketStatus(req.params.id, parsed.data.status);
      res.json({ ticket });
    })
  );

  // Central API Error Handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('[STOCKER API Error]', err);
    res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
  });

  // Frontend middleware / static serving (same origin as /api/*)
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = fs.existsSync(path.resolve(__dirname, 'dist', 'index.html'))
      ? path.resolve(__dirname, 'dist')
      : path.resolve(__dirname, '..', 'dist');
    const assetsDir = path.join(distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, { maxAge: '1y', immutable: true })
      );
    }
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    const regionInfo =
      store.backendName === 'dynamodb'
        ? ` region=${(process.env.AWS_REGION ?? '').trim() || 'ap-south-1'} tablePrefix=${(process.env.DYNAMODB_TABLE_PREFIX ?? '').trim() || 'stocker_'}`
        : '';
    console.log(
      `STOCKER server listening on http://localhost:${PORT} (env=${isProduction ? 'production' : 'development'} backend=${store.backendName}${regionInfo})`
    );
  });

  // Graceful shutdown for Elastic Beanstalk rolling updates
  const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Closing STOCKER HTTP server...`);
    server.close(() => {
      console.log('STOCKER HTTP server closed cleanly.');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start STOCKER server:', err);
  process.exit(1);
});

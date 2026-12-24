import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { HttpError, store } from './server/store.ts';
import type { UserProfile } from './src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT ?? 3000);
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
  const { token, fromCookie } = extractAuth(req);
  const user = store.getUserByToken(token);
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
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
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

  // Public health check (used by AWS Elastic Beanstalk target group health checks)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'stocker-api',
      timestamp: new Date().toISOString(),
    });
  });

  // Auth status & session
  app.get('/api/auth/me', (req, res) => {
    const { token } = extractAuth(req);
    const user = store.getUserByToken(token);
    if (!user) {
      res.json({
        user: null,
        wallet: null,
        adminSetupAvailable: store.isAdminSetupAvailable(),
      });
      return;
    }
    const { wallet, summary } = store.getPortfolio(user.id);
    res.json({
      user,
      wallet,
      summary,
      adminSetupAvailable: store.isAdminSetupAvailable(),
    });
  });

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
  app.get('/api/stocks', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const sector = typeof req.query.sector === 'string' ? req.query.sector : undefined;
    const { stocks, meta } = store.getStocks(query, sector);
    res.json({ stocks, sectors: store.getSectors(), meta });
  });

  app.get('/api/stocks/:symbol', (req, res, next) => {
    try {
      const stock = store.getStockBySymbol(req.params.symbol);
      const { meta } = store.getStocks();
      res.json({ stock, meta });
    } catch (err) {
      next(err);
    }
  });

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
      const data = store.getPortfolio(req.user!.id);
      const { meta } = store.getStocks();
      res.json({ ...data, marketMeta: meta });
    })
  );

  app.post(
    '/api/portfolio/reset',
    requireAuth,
    asyncHandler(async (req, res) => {
      await store.resetWallet(req.user!.id);
      const portfolio = store.getPortfolio(req.user!.id);
      res.json(portfolio);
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
      const portfolio = store.getPortfolio(req.user!.id);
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
      const portfolio = store.getPortfolio(req.user!.id);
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
      res.json({ transactions: store.getTransactions(req.user!.id, type, symbol) });
    })
  );

  // Watchlist
  app.get(
    '/api/watchlist',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ items: store.getWatchlist(req.user!.id) });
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
      res.status(201).json({ items: store.getWatchlist(req.user!.id) });
    })
  );

  app.delete(
    '/api/watchlist/:symbol',
    requireAuth,
    asyncHandler(async (req, res) => {
      await store.removeFromWatchlist(req.user!.id, req.params.symbol);
      res.json({ items: store.getWatchlist(req.user!.id) });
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
      const user = store.getUserByToken(token);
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
      res.json({ tickets: store.getUserTickets(req.user!.id) });
    })
  );

  // Admin Console Endpoints
  app.get(
    '/api/admin/overview',
    requireAdmin,
    asyncHandler(async (_req, res) => {
      res.json(store.getAdminOverview());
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

  // Frontend middleware / static serving
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`STOCKER server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start STOCKER server:', err);
  process.exit(1);
});

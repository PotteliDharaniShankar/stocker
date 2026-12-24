import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdminOverview,
  EnrichedHolding,
  FeedbackTicket,
  HoldingRecord,
  MarketMeta,
  PortfolioSummary,
  StockInfo,
  TransactionRecord,
  UserProfile,
  UserRole,
  WalletRecord,
  WatchlistItem,
} from '../src/lib/types.ts';
import {
  INITIAL_VIRTUAL_BALANCE,
  calculatePortfolioSummaryValues,
  calculateRealizedPnL,
  calculateUnrealizedPnL,
  calculateWeightedAverageCost,
  roundCurrency,
  validateBuyOrder,
  validateSellOrder,
} from '../src/lib/tradingMath.ts';
import { buildSeedStocks } from './seedStocks.ts';

interface StoredUser extends UserProfile {
  passwordHash: string;
  passwordSalt: string;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

interface StockerDatabase {
  users: Record<string, StoredUser>; // Key: userId
  emailIndex: Record<string, string>; // Key: lowercased email -> userId
  wallets: Record<string, WalletRecord>; // Key: userId
  stocks: Record<string, StockInfo>; // Key: symbol
  holdings: Record<string, HoldingRecord>; // Key: `${userId}#${symbol}`
  transactions: TransactionRecord[]; // Ordered newest first
  idempotencyKeys: Record<string, string>; // Key: `${userId}#${idempotencyKey}` -> transactionId
  watchlists: Record<string, WatchlistItem>; // Key: `${userId}#${symbol}`
  tickets: FeedbackTicket[];
  sessions: Record<string, StoredSession>; // Key: tokenHash
  marketMeta: MarketMeta;
  adminClaimed: boolean;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'stocker-db.json');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function holdingKey(userId: string, symbol: string): string {
  return `${userId}#${symbol}`;
}

function toPublicUser(u: StoredUser): UserProfile {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    riskProfile: u.riskProfile,
    emailAlerts: u.emailAlerts,
    priceAlerts: u.priceAlerts,
    createdAt: u.createdAt,
  };
}

class StockerStore {
  private db: StockerDatabase;
  private lockQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.db = this.loadOrInit();
  }

  private getProviderMeta(): Pick<MarketMeta, 'providerName' | 'mode' | 'updateFrequency' | 'disclaimer'> {
    const provider = (process.env.STOCK_API_PROVIDER ?? '').trim();
    const apiKey = (process.env.STOCK_API_KEY ?? '').trim();
    if (provider && apiKey) {
      return {
        providerName: `${provider} (Configured with Fallback)`,
        mode: 'delayed-live',
        updateFrequency: '15 min delayed quote refresh',
        disclaimer:
          'Educational simulation only. Quotes use your configured market-data provider with automatic simulated fallback when rate-limited.',
      };
    }
    return {
      providerName: 'STOCKER Sample Market Feed',
      mode: 'simulated',
      updateFrequency: 'On-demand simulated ticks (no live API key)',
      disclaimer:
        'Educational simulation using sample NSE/BSE market data. Prices are simulated for risk-free learning and do not represent real-time brokerage quotes.',
    };
  }

  private createInitialDb(): StockerDatabase {
    const stocks: Record<string, StockInfo> = {};
    for (const stock of buildSeedStocks()) {
      stocks[stock.symbol] = stock;
    }
    const providerMeta = this.getProviderMeta();
    return {
      users: {},
      emailIndex: {},
      wallets: {},
      stocks,
      holdings: {},
      transactions: [],
      idempotencyKeys: {},
      watchlists: {},
      tickets: [
        {
          id: 'TKT-1001',
          userId: null,
          name: 'Academic Reviewer',
          email: 'evaluator@college.edu',
          subject: 'AWS Elastic Beanstalk deployment checklist',
          category: 'Academic Inquiry',
          message:
            'Please verify that the IAM role policy covers DynamoDB, CloudWatch Logs, SSM Parameter Store, and S3 static assets.',
          status: 'Resolved',
          createdAt: new Date(Date.now() - 1000 * 60 * 60 * 36).toISOString(),
        },
      ],
      sessions: {},
      marketMeta: {
        ...providerMeta,
        lastRefreshedAt: new Date().toISOString(),
        simulationTickCount: 0,
        volatilityLevel: 'Normal',
      },
      adminClaimed: false,
    };
  }

  private loadOrInit(): StockerDatabase {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        const parsed = JSON.parse(raw) as StockerDatabase;
        // Refresh provider metadata dynamically from current env vars
        const meta = this.getProviderMeta();
        parsed.marketMeta = {
          ...parsed.marketMeta,
          ...meta,
        };
        if (!parsed.stocks || Object.keys(parsed.stocks).length === 0) {
          parsed.stocks = this.createInitialDb().stocks;
        }
        return parsed;
      } catch {
        // Re-initialize cleanly if file is corrupted
      }
    }
    const initial = this.createInitialDb();
    this.persist(initial);
    return initial;
  }

  private persist(db: StockerDatabase): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  }

  private async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.lockQueue;
    this.lockQueue = prev.then(() => gate);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  hasAnyAdmin(): boolean {
    if ((process.env.ADMIN_PASSCODE ?? '').trim().length > 0) return true;
    return this.db.adminClaimed || Object.values(this.db.users).some((u) => u.role === 'ADMIN');
  }

  isAdminSetupAvailable(): boolean {
    const envPasscodeSet = (process.env.ADMIN_PASSCODE ?? '').trim().length > 0;
    if (envPasscodeSet) return false;
    return !Object.values(this.db.users).some((u) => u.role === 'ADMIN');
  }

  private issueSession(userId: string): string {
    // Prune expired sessions opportunistically
    const nowMs = Date.now();
    for (const [k, s] of Object.entries(this.db.sessions)) {
      if (new Date(s.expiresAt).getTime() <= nowMs) {
        delete this.db.sessions[k];
      }
    }
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    this.db.sessions[tokenHash] = {
      tokenHash,
      userId,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + SESSION_TTL_MS).toISOString(),
    };
    return rawToken;
  }

  getUserByToken(rawToken: string | null | undefined): UserProfile | null {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const session = this.db.sessions[tokenHash];
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      delete this.db.sessions[tokenHash];
      this.persist(this.db);
      return null;
    }
    const user = this.db.users[session.userId];
    return user ? toPublicUser(user) : null;
  }

  async logout(rawToken: string | null | undefined): Promise<void> {
    if (!rawToken) return;
    await this.withLock(() => {
      delete this.db.sessions[hashToken(rawToken)];
      this.persist(this.db);
    });
  }

  async registerUser(params: {
    fullName: string;
    email: string;
    password: string;
    role?: UserRole;
  }): Promise<{ user: UserProfile; wallet: WalletRecord; token: string }> {
    return this.withLock(() => {
      const normalizedEmail = params.email.trim().toLowerCase();
      if (this.db.emailIndex[normalizedEmail]) {
        throw new HttpError(409, 'An account with this email already exists.');
      }

      const id = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const now = new Date().toISOString();
      const { hash, salt } = hashPassword(params.password);
      const role: UserRole = params.role ?? 'USER';

      const storedUser: StoredUser = {
        id,
        email: normalizedEmail,
        fullName: params.fullName.trim(),
        role,
        riskProfile: 'Balanced',
        emailAlerts: true,
        priceAlerts: true,
        createdAt: now,
        passwordHash: hash,
        passwordSalt: salt,
      };

      const wallet: WalletRecord = {
        userId: id,
        balance: INITIAL_VIRTUAL_BALANCE,
        initialBalance: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        updatedAt: now,
      };

      this.db.users[id] = storedUser;
      this.db.emailIndex[normalizedEmail] = id;
      this.db.wallets[id] = wallet;

      // Seed 3 helpful default watchlist items for new learners
      for (const sym of ['TCS', 'RELIANCE', 'HDFCBANK']) {
        if (this.db.stocks[sym]) {
          this.db.watchlists[holdingKey(id, sym)] = { userId: id, symbol: sym, addedAt: now };
        }
      }

      const token = this.issueSession(id);
      this.persist(this.db);
      return { user: toPublicUser(storedUser), wallet, token };
    });
  }

  async claimFirstAdmin(params: {
    fullName: string;
    email: string;
    password: string;
  }): Promise<{ user: UserProfile; wallet: WalletRecord; token: string }> {
    return this.withLock(() => {
      if (!this.isAdminSetupAvailable()) {
        throw new HttpError(403, 'Admin setup is already locked. Please sign in with your administrator credentials.');
      }
      const normalizedEmail = params.email.trim().toLowerCase();
      const existingId = this.db.emailIndex[normalizedEmail];
      if (existingId) {
        const existingUser = this.db.users[existingId];
        if (!verifyPassword(params.password, existingUser.passwordHash, existingUser.passwordSalt)) {
          throw new HttpError(401, 'An account with this email exists, but the password did not match.');
        }
        existingUser.role = 'ADMIN';
        this.db.adminClaimed = true;
        const token = this.issueSession(existingId);
        this.persist(this.db);
        return { user: toPublicUser(existingUser), wallet: this.db.wallets[existingId], token };
      }

      const id = `ADM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const now = new Date().toISOString();
      const { hash, salt } = hashPassword(params.password);
      const storedUser: StoredUser = {
        id,
        email: normalizedEmail,
        fullName: params.fullName.trim(),
        role: 'ADMIN',
        riskProfile: 'Balanced',
        emailAlerts: true,
        priceAlerts: true,
        createdAt: now,
        passwordHash: hash,
        passwordSalt: salt,
      };
      const wallet: WalletRecord = {
        userId: id,
        balance: INITIAL_VIRTUAL_BALANCE,
        initialBalance: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        updatedAt: now,
      };
      this.db.users[id] = storedUser;
      this.db.emailIndex[normalizedEmail] = id;
      this.db.wallets[id] = wallet;
      this.db.adminClaimed = true;
      const token = this.issueSession(id);
      this.persist(this.db);
      return { user: toPublicUser(storedUser), wallet, token };
    });
  }

  async loginUser(params: {
    email: string;
    password: string;
  }): Promise<{ user: UserProfile; wallet: WalletRecord; token: string }> {
    return this.withLock(() => {
      const normalizedEmail = params.email.trim().toLowerCase();
      const envAdminPasscode = (process.env.ADMIN_PASSCODE ?? '').trim();

      const userId = this.db.emailIndex[normalizedEmail];
      if (!userId) {
        // Optional ADMIN_PASSCODE bootstrap for dedicated admin email when configured via env
        if (envAdminPasscode && normalizedEmail === 'admin@stocker.edu') {
          const supplied = Buffer.from(params.password);
          const expected = Buffer.from(envAdminPasscode);
          if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) {
            const id = `ADM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
            const now = new Date().toISOString();
            const { hash, salt } = hashPassword(params.password);
            const storedUser: StoredUser = {
              id,
              email: normalizedEmail,
              fullName: 'STOCKER Administrator',
              role: 'ADMIN',
              riskProfile: 'Balanced',
              emailAlerts: true,
              priceAlerts: true,
              createdAt: now,
              passwordHash: hash,
              passwordSalt: salt,
            };
            const wallet: WalletRecord = {
              userId: id,
              balance: INITIAL_VIRTUAL_BALANCE,
              initialBalance: INITIAL_VIRTUAL_BALANCE,
              realizedPnL: 0,
              updatedAt: now,
            };
            this.db.users[id] = storedUser;
            this.db.emailIndex[normalizedEmail] = id;
            this.db.wallets[id] = wallet;
            const token = this.issueSession(id);
            this.persist(this.db);
            return { user: toPublicUser(storedUser), wallet, token };
          }
        }
        throw new HttpError(401, 'Invalid email or password.');
      }

      const stored = this.db.users[userId];
      let matched = verifyPassword(params.password, stored.passwordHash, stored.passwordSalt);

      // Configured ADMIN_PASSCODE always overrides admin fallback passcode
      if (!matched && stored.role === 'ADMIN' && envAdminPasscode) {
        const supplied = Buffer.from(params.password);
        const expected = Buffer.from(envAdminPasscode);
        matched = supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
      }

      if (!matched) {
        throw new HttpError(401, 'Invalid email or password.');
      }

      const token = this.issueSession(userId);
      this.persist(this.db);
      return { user: toPublicUser(stored), wallet: this.db.wallets[userId], token };
    });
  }

  getStocks(query?: string, sector?: string): { stocks: StockInfo[]; meta: MarketMeta } {
    let list = Object.values(this.db.stocks);
    if (query && query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.symbol.toLowerCase().includes(q) ||
          s.companyName.toLowerCase().includes(q) ||
          s.sector.toLowerCase().includes(q)
      );
    }
    if (sector && sector !== 'All') {
      list = list.filter((s) => s.sector === sector);
    }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return { stocks: list, meta: this.db.marketMeta };
  }

  getStockBySymbol(symbol: string): StockInfo {
    const stock = this.db.stocks[symbol.trim().toUpperCase()];
    if (!stock) {
      throw new HttpError(404, `Stock symbol '${symbol}' not found.`);
    }
    return stock;
  }

  getSectors(): string[] {
    const set = new Set<string>();
    for (const s of Object.values(this.db.stocks)) {
      set.add(s.sector);
    }
    return ['All', ...Array.from(set).sort()];
  }

  getPortfolio(userId: string): {
    wallet: WalletRecord;
    holdings: EnrichedHolding[];
    summary: PortfolioSummary;
  } {
    const wallet = this.db.wallets[userId];
    if (!wallet) throw new HttpError(404, 'Wallet not found.');

    const rawHoldings = Object.values(this.db.holdings).filter((h) => h.userId === userId && h.quantity > 0);
    const enrichedBase = rawHoldings.map((h) => {
      const stock = this.db.stocks[h.symbol];
      const currentPrice = stock ? stock.currentPrice : h.averageBuyPrice;
      const previousClose = stock ? stock.previousClose : currentPrice;
      const currentValue = roundCurrency(currentPrice * h.quantity);
      const { amount: unrealizedPnL, percent: unrealizedPnLPercent } = calculateUnrealizedPnL(
        h.averageBuyPrice,
        currentPrice,
        h.quantity
      );
      const dayChange = roundCurrency((currentPrice - previousClose) * h.quantity);
      const dayChangePercent =
        previousClose > 0 ? roundCurrency(((currentPrice - previousClose) / previousClose) * 100) : 0;

      return {
        ...h,
        companyName: stock?.companyName ?? h.symbol,
        sector: stock?.sector ?? 'Equities',
        currentPrice,
        previousClose,
        currentValue,
        unrealizedPnL,
        unrealizedPnLPercent,
        dayChange,
        dayChangePercent,
        allocationPercent: 0,
      };
    });

    const totalHoldingsVal = enrichedBase.reduce((acc, item) => acc + item.currentValue, 0);
    const holdings: EnrichedHolding[] = enrichedBase
      .map((item) => ({
        ...item,
        allocationPercent:
          totalHoldingsVal > 0 ? roundCurrency((item.currentValue / totalHoldingsVal) * 100) : 0,
      }))
      .sort((a, b) => b.currentValue - a.currentValue);

    const summary = calculatePortfolioSummaryValues(
      wallet.balance,
      wallet.initialBalance,
      wallet.realizedPnL,
      holdings.map((h) => ({
        quantity: h.quantity,
        averageBuyPrice: h.averageBuyPrice,
        currentPrice: h.currentPrice,
        previousClose: h.previousClose,
      }))
    );

    return { wallet, holdings, summary };
  }

  async executeBuy(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<{
    transaction: TransactionRecord;
    wallet: WalletRecord;
    duplicate?: boolean;
  }> {
    return this.withLock(() => {
      const symbol = params.symbol.trim().toUpperCase();
      const idemKey = `${params.userId}#${params.idempotencyKey}`;
      const existingTxId = this.db.idempotencyKeys[idemKey];
      if (existingTxId) {
        const tx = this.db.transactions.find((t) => t.id === existingTxId);
        if (tx) {
          return { transaction: tx, wallet: this.db.wallets[params.userId], duplicate: true };
        }
      }

      const stock = this.db.stocks[symbol];
      if (!stock) throw new HttpError(404, `Stock '${symbol}' does not exist.`);

      const wallet = this.db.wallets[params.userId];
      if (!wallet) throw new HttpError(404, 'Wallet not found.');

      const validation = validateBuyOrder(wallet.balance, stock.currentPrice, params.quantity);
      if (!validation.valid) {
        throw new HttpError(400, validation.error ?? 'Invalid buy order.');
      }

      const now = new Date().toISOString();
      const hKey = holdingKey(params.userId, symbol);
      const existingHolding = this.db.holdings[hKey];

      const newBalance = roundCurrency(wallet.balance - validation.totalAmount);
      wallet.balance = newBalance;
      wallet.updatedAt = now;

      if (existingHolding) {
        const newQty = existingHolding.quantity + params.quantity;
        const newAvg = calculateWeightedAverageCost(
          existingHolding.quantity,
          existingHolding.averageBuyPrice,
          params.quantity,
          stock.currentPrice
        );
        existingHolding.quantity = newQty;
        existingHolding.averageBuyPrice = newAvg;
        existingHolding.totalInvested = roundCurrency(newQty * newAvg);
        existingHolding.updatedAt = now;
      } else {
        this.db.holdings[hKey] = {
          userId: params.userId,
          symbol,
          quantity: params.quantity,
          averageBuyPrice: stock.currentPrice,
          totalInvested: validation.totalAmount,
          updatedAt: now,
        };
      }

      const tx: TransactionRecord = {
        id: `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        type: 'BUY',
        symbol,
        companyName: stock.companyName,
        quantity: params.quantity,
        price: stock.currentPrice,
        totalAmount: validation.totalAmount,
        realizedPnL: null,
        balanceAfter: newBalance,
        createdAt: now,
      };

      this.db.transactions.unshift(tx);
      this.db.idempotencyKeys[idemKey] = tx.id;
      this.persist(this.db);
      return { transaction: tx, wallet };
    });
  }

  async executeSell(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<{
    transaction: TransactionRecord;
    wallet: WalletRecord;
    duplicate?: boolean;
  }> {
    return this.withLock(() => {
      const symbol = params.symbol.trim().toUpperCase();
      const idemKey = `${params.userId}#${params.idempotencyKey}`;
      const existingTxId = this.db.idempotencyKeys[idemKey];
      if (existingTxId) {
        const tx = this.db.transactions.find((t) => t.id === existingTxId);
        if (tx) {
          return { transaction: tx, wallet: this.db.wallets[params.userId], duplicate: true };
        }
      }

      const stock = this.db.stocks[symbol];
      if (!stock) throw new HttpError(404, `Stock '${symbol}' does not exist.`);

      const wallet = this.db.wallets[params.userId];
      if (!wallet) throw new HttpError(404, 'Wallet not found.');

      const hKey = holdingKey(params.userId, symbol);
      const existingHolding = this.db.holdings[hKey];
      const ownedQty = existingHolding?.quantity ?? 0;

      const validation = validateSellOrder(ownedQty, stock.currentPrice, params.quantity);
      if (!validation.valid || !existingHolding) {
        throw new HttpError(400, validation.error ?? 'Invalid sell order.');
      }

      const now = new Date().toISOString();
      const realized = calculateRealizedPnL(
        existingHolding.averageBuyPrice,
        stock.currentPrice,
        params.quantity
      );

      const newBalance = roundCurrency(wallet.balance + validation.totalAmount);
      wallet.balance = newBalance;
      wallet.realizedPnL = roundCurrency(wallet.realizedPnL + realized);
      wallet.updatedAt = now;

      const remainingQty = existingHolding.quantity - params.quantity;
      if (remainingQty <= 0) {
        delete this.db.holdings[hKey];
      } else {
        existingHolding.quantity = remainingQty;
        existingHolding.totalInvested = roundCurrency(remainingQty * existingHolding.averageBuyPrice);
        existingHolding.updatedAt = now;
      }

      const tx: TransactionRecord = {
        id: `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        type: 'SELL',
        symbol,
        companyName: stock.companyName,
        quantity: params.quantity,
        price: stock.currentPrice,
        totalAmount: validation.totalAmount,
        realizedPnL: realized,
        balanceAfter: newBalance,
        createdAt: now,
      };

      this.db.transactions.unshift(tx);
      this.db.idempotencyKeys[idemKey] = tx.id;
      this.persist(this.db);
      return { transaction: tx, wallet };
    });
  }

  getTransactions(userId: string, type?: string, symbol?: string): TransactionRecord[] {
    let list = this.db.transactions.filter((t) => t.userId === userId);
    if (type && type !== 'ALL') {
      list = list.filter((t) => t.type === type);
    }
    if (symbol && symbol.trim()) {
      const q = symbol.trim().toLowerCase();
      list = list.filter(
        (t) => t.symbol.toLowerCase().includes(q) || t.companyName.toLowerCase().includes(q)
      );
    }
    return list;
  }

  getWatchlist(userId: string): Array<WatchlistItem & { stock: StockInfo }> {
    return Object.values(this.db.watchlists)
      .filter((w) => w.userId === userId && Boolean(this.db.stocks[w.symbol]))
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
      .map((w) => ({ ...w, stock: this.db.stocks[w.symbol] }));
  }

  async addToWatchlist(userId: string, symbol: string): Promise<void> {
    await this.withLock(() => {
      const sym = symbol.trim().toUpperCase();
      if (!this.db.stocks[sym]) throw new HttpError(404, `Stock '${sym}' not found.`);
      this.db.watchlists[holdingKey(userId, sym)] = {
        userId,
        symbol: sym,
        addedAt: new Date().toISOString(),
      };
      this.persist(this.db);
    });
  }

  async removeFromWatchlist(userId: string, symbol: string): Promise<void> {
    await this.withLock(() => {
      delete this.db.watchlists[holdingKey(userId, symbol.trim().toUpperCase())];
      this.persist(this.db);
    });
  }

  async updateProfile(
    userId: string,
    patch: {
      fullName?: string;
      riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
      emailAlerts?: boolean;
      priceAlerts?: boolean;
    }
  ): Promise<UserProfile> {
    return this.withLock(() => {
      const user = this.db.users[userId];
      if (!user) throw new HttpError(404, 'User not found.');
      if (patch.fullName !== undefined) user.fullName = patch.fullName.trim();
      if (patch.riskProfile !== undefined) user.riskProfile = patch.riskProfile;
      if (patch.emailAlerts !== undefined) user.emailAlerts = patch.emailAlerts;
      if (patch.priceAlerts !== undefined) user.priceAlerts = patch.priceAlerts;
      this.persist(this.db);
      return toPublicUser(user);
    });
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    await this.withLock(() => {
      const user = this.db.users[userId];
      if (!user) throw new HttpError(404, 'User not found.');
      if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
        throw new HttpError(400, 'Current password is incorrect.');
      }
      const { hash, salt } = hashPassword(newPassword);
      user.passwordHash = hash;
      user.passwordSalt = salt;
      this.persist(this.db);
    });
  }

  async resetWallet(userId: string): Promise<WalletRecord> {
    return this.withLock(() => {
      const wallet = this.db.wallets[userId];
      if (!wallet) throw new HttpError(404, 'Wallet not found.');
      const now = new Date().toISOString();
      wallet.balance = INITIAL_VIRTUAL_BALANCE;
      wallet.initialBalance = INITIAL_VIRTUAL_BALANCE;
      wallet.realizedPnL = 0;
      wallet.updatedAt = now;

      for (const key of Object.keys(this.db.holdings)) {
        if (key.startsWith(`${userId}#`)) {
          delete this.db.holdings[key];
        }
      }

      this.db.transactions.unshift({
        id: `RST-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        userId,
        idempotencyKey: `reset-${Date.now()}`,
        type: 'RESET',
        symbol: 'WALLET',
        companyName: 'Virtual Account Reset',
        quantity: 1,
        price: INITIAL_VIRTUAL_BALANCE,
        totalAmount: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        balanceAfter: INITIAL_VIRTUAL_BALANCE,
        createdAt: now,
      });

      this.persist(this.db);
      return wallet;
    });
  }

  async submitFeedback(params: {
    userId: string | null;
    name: string;
    email: string;
    subject: string;
    category: FeedbackTicket['category'];
    message: string;
  }): Promise<FeedbackTicket> {
    return this.withLock(() => {
      const ticket: FeedbackTicket = {
        id: `TKT-${1000 + this.db.tickets.length + 1}`,
        userId: params.userId,
        name: params.name.trim(),
        email: params.email.trim().toLowerCase(),
        subject: params.subject.trim(),
        category: params.category,
        message: params.message.trim(),
        status: 'Open',
        createdAt: new Date().toISOString(),
      };
      this.db.tickets.unshift(ticket);
      this.persist(this.db);
      return ticket;
    });
  }

  getUserTickets(userId: string): FeedbackTicket[] {
    return this.db.tickets.filter((t) => t.userId === userId);
  }

  async advanceSimulationTick(volatility?: 'Low' | 'Normal' | 'High'): Promise<{
    stocks: StockInfo[];
    meta: MarketMeta;
  }> {
    return this.withLock(() => {
      const level = volatility ?? this.db.marketMeta.volatilityLevel;
      this.db.marketMeta.volatilityLevel = level;
      const amplitude = level === 'Low' ? 0.008 : level === 'High' ? 0.032 : 0.017;
      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);

      for (const stock of Object.values(this.db.stocks)) {
        const deltaRatio = (Math.random() - 0.48) * 2 * amplitude;
        const nextPrice = roundCurrency(Math.max(10, stock.currentPrice * (1 + deltaRatio)));
        stock.currentPrice = nextPrice;
        stock.dayHigh = roundCurrency(Math.max(stock.dayHigh, nextPrice));
        stock.dayLow = roundCurrency(Math.min(stock.dayLow, nextPrice));
        stock.volume = Math.round(stock.volume * (0.98 + Math.random() * 0.06));
        stock.updatedAt = now.toISOString();

        const lastPoint = stock.history[stock.history.length - 1];
        if (lastPoint && lastPoint.date === todayStr) {
          lastPoint.price = nextPrice;
          lastPoint.volume = stock.volume;
        } else {
          stock.history.push({ date: todayStr, price: nextPrice, volume: stock.volume });
        }
      }

      this.db.marketMeta.simulationTickCount += 1;
      this.db.marketMeta.lastRefreshedAt = now.toISOString();
      this.persist(this.db);
      return { stocks: Object.values(this.db.stocks), meta: this.db.marketMeta };
    });
  }

  async setStockPrice(symbol: string, newPrice: number): Promise<StockInfo> {
    return this.withLock(() => {
      const sym = symbol.trim().toUpperCase();
      const stock = this.db.stocks[sym];
      if (!stock) throw new HttpError(404, `Stock '${sym}' not found.`);
      const clean = roundCurrency(newPrice);
      const now = new Date();
      stock.currentPrice = clean;
      stock.dayHigh = roundCurrency(Math.max(stock.dayHigh, clean));
      stock.dayLow = roundCurrency(Math.min(stock.dayLow, clean));
      stock.week52High = roundCurrency(Math.max(stock.week52High, clean));
      stock.week52Low = roundCurrency(Math.min(stock.week52Low, clean));
      stock.updatedAt = now.toISOString();
      if (stock.history.length > 0) {
        stock.history[stock.history.length - 1].price = clean;
      }
      this.db.marketMeta.lastRefreshedAt = now.toISOString();
      this.persist(this.db);
      return stock;
    });
  }

  async updateTicketStatus(
    ticketId: string,
    status: FeedbackTicket['status']
  ): Promise<FeedbackTicket> {
    return this.withLock(() => {
      const ticket = this.db.tickets.find((t) => t.id === ticketId);
      if (!ticket) throw new HttpError(404, 'Ticket not found.');
      ticket.status = status;
      this.persist(this.db);
      return ticket;
    });
  }

  getAdminOverview(): AdminOverview {
    const usersList = Object.values(this.db.users).map((u) => {
      const wallet = this.db.wallets[u.id];
      const holdingsCount = Object.values(this.db.holdings).filter(
        (h) => h.userId === u.id && h.quantity > 0
      ).length;
      const ordersCount = this.db.transactions.filter(
        (t) => t.userId === u.id && (t.type === 'BUY' || t.type === 'SELL')
      ).length;
      return {
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        balance: wallet?.balance ?? 0,
        realizedPnL: wallet?.realizedPnL ?? 0,
        holdingsCount,
        ordersCount,
        createdAt: u.createdAt,
      };
    });

    const tradeTxs = this.db.transactions.filter((t) => t.type === 'BUY' || t.type === 'SELL');
    const totalTradeVolume = roundCurrency(
      tradeTxs.reduce((acc, t) => acc + t.totalAmount, 0)
    );
    const openTickets = this.db.tickets.filter((t) => t.status !== 'Resolved').length;

    return {
      totalUsers: usersList.length,
      totalOrders: tradeTxs.length,
      totalTradeVolume,
      openTickets,
      totalStocks: Object.keys(this.db.stocks).length,
      marketMeta: this.db.marketMeta,
      users: usersList.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      tickets: this.db.tickets,
      recentTransactions: this.db.transactions.slice(0, 25).map((t) => ({
        ...t,
        userEmail: this.db.users[t.userId]?.email ?? 'unknown',
      })),
    };
  }
}

export const store = new StockerStore();

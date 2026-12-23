import crypto from 'node:crypto';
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
  calculatePortfolioSummaryValues,
  roundCurrency,
  calculateUnrealizedPnL,
} from '../src/lib/tradingMath.ts';
import { buildSeedStocks } from './seedStocks.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
  passwordSalt: string;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StockerDatabase {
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

export interface AuthResult {
  user: UserProfile;
  wallet: WalletRecord;
  token: string;
}

export interface PortfolioResult {
  wallet: WalletRecord;
  holdings: EnrichedHolding[];
  summary: PortfolioSummary;
}

export interface TradeResult {
  transaction: TransactionRecord;
  wallet: WalletRecord;
  duplicate?: boolean;
}

export interface StockerRepository {
  readonly backendName: 'json' | 'dynamodb';

  checkHealth(): Promise<{ ok: boolean }>;

  hasAnyAdmin(): Promise<boolean>;
  isAdminSetupAvailable(): Promise<boolean>;

  getUserByToken(rawToken: string | null | undefined): Promise<UserProfile | null>;
  logout(rawToken: string | null | undefined): Promise<void>;

  registerUser(params: {
    fullName: string;
    email: string;
    password: string;
    role?: UserRole;
  }): Promise<AuthResult>;

  claimFirstAdmin(params: {
    fullName: string;
    email: string;
    password: string;
  }): Promise<AuthResult>;

  loginUser(params: {
    email: string;
    password: string;
  }): Promise<AuthResult>;

  getStocks(query?: string, sector?: string): Promise<{ stocks: StockInfo[]; meta: MarketMeta }>;
  getStockBySymbol(symbol: string): Promise<StockInfo>;
  getSectors(): Promise<string[]>;

  getPortfolio(userId: string): Promise<PortfolioResult>;

  executeBuy(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<TradeResult>;

  executeSell(params: {
    userId: string;
    symbol: string;
    quantity: number;
    idempotencyKey: string;
  }): Promise<TradeResult>;

  executeDeposit(params: {
    userId: string;
    amount: number;
    note?: string;
    idempotencyKey: string;
  }): Promise<TradeResult>;

  executeWithdraw(params: {
    userId: string;
    amount: number;
    note?: string;
    idempotencyKey: string;
  }): Promise<TradeResult>;

  getTransactions(userId: string, type?: string, symbol?: string): Promise<TransactionRecord[]>;

  getWatchlist(userId: string): Promise<Array<WatchlistItem & { stock: StockInfo }>>;
  addToWatchlist(userId: string, symbol: string): Promise<void>;
  removeFromWatchlist(userId: string, symbol: string): Promise<void>;

  updateProfile(
    userId: string,
    patch: {
      fullName?: string;
      riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
      emailAlerts?: boolean;
      priceAlerts?: boolean;
    }
  ): Promise<UserProfile>;

  changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void>;
  resetWallet(userId: string): Promise<WalletRecord>;

  submitFeedback(params: {
    userId: string | null;
    name: string;
    email: string;
    subject: string;
    category: FeedbackTicket['category'];
    message: string;
  }): Promise<FeedbackTicket>;

  getUserTickets(userId: string): Promise<FeedbackTicket[]>;

  advanceSimulationTick(volatility?: 'Low' | 'Normal' | 'High'): Promise<{
    stocks: StockInfo[];
    meta: MarketMeta;
  }>;

  setStockPrice(symbol: string, newPrice: number): Promise<StockInfo>;

  updateTicketStatus(
    ticketId: string,
    status: FeedbackTicket['status']
  ): Promise<FeedbackTicket>;

  getAdminOverview(): Promise<AdminOverview>;
}

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
export const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000);
export const IDEMPOTENCY_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function hashPassword(
  password: string,
  existingSalt?: string
): { hash: string; salt: string } {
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

export function safeEqualSecret(supplied: string, expected: string): boolean {
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  if (suppliedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(suppliedBuf, expectedBuf);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function holdingKey(userId: string, symbol: string): string {
  return `${userId}#${symbol}`;
}

export function toPublicUser(u: StoredUser): UserProfile {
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

export function getAdminPasscode(): string {
  const raw = (process.env.ADMIN_PASSCODE ?? '').trim();
  const placeholders = new Set(['', 'demo', 'sample', 'simulated', 'mock', 'test', 'none', 'unset']);
  return placeholders.has(raw.toLowerCase()) ? '' : raw;
}

export function getProviderMeta(): Pick<
  MarketMeta,
  'providerName' | 'mode' | 'updateFrequency' | 'disclaimer'
> {
  const provider = (process.env.STOCK_API_PROVIDER ?? '').trim();
  const apiKey = (process.env.STOCK_API_KEY ?? '').trim();
  const placeholderValues = new Set(['', 'demo', 'sample', 'simulated', 'mock', 'test', 'none']);
  const isRealProvider =
    provider.length > 0 &&
    apiKey.length > 0 &&
    !placeholderValues.has(provider.toLowerCase()) &&
    !placeholderValues.has(apiKey.toLowerCase());

  if (isRealProvider) {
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

export function createInitialSeedStocks(): Record<string, StockInfo> {
  const stocks: Record<string, StockInfo> = {};
  for (const stock of buildSeedStocks()) {
    stocks[stock.symbol] = stock;
  }
  return stocks;
}

export function createInitialTickets(): FeedbackTicket[] {
  return [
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
  ];
}

export function createInitialMarketMeta(): MarketMeta {
  return {
    ...getProviderMeta(),
    lastRefreshedAt: new Date().toISOString(),
    simulationTickCount: 0,
    volatilityLevel: 'Normal',
  };
}

export function createInitialDb(): StockerDatabase {
  return {
    users: {},
    emailIndex: {},
    wallets: {},
    stocks: createInitialSeedStocks(),
    holdings: {},
    transactions: [],
    idempotencyKeys: {},
    watchlists: {},
    tickets: createInitialTickets(),
    sessions: {},
    marketMeta: createInitialMarketMeta(),
    adminClaimed: false,
  };
}

export function enrichPortfolio(
  wallet: WalletRecord,
  rawHoldings: HoldingRecord[],
  stockMap: Record<string, StockInfo>
): PortfolioResult {
  const activeHoldings = rawHoldings.filter((h) => h.quantity > 0);
  const enrichedBase = activeHoldings.map((h) => {
    const stock = stockMap[h.symbol];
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

  const summary: PortfolioSummary = calculatePortfolioSummaryValues(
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

export function filterStocks(
  stocks: StockInfo[],
  query?: string,
  sector?: string
): StockInfo[] {
  let list = [...stocks];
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
  return list;
}

export function filterTransactions(
  transactions: TransactionRecord[],
  type?: string,
  symbol?: string
): TransactionRecord[] {
  let list = [...transactions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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

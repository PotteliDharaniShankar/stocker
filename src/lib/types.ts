export type UserRole = 'USER' | 'ADMIN';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  riskProfile: 'Conservative' | 'Balanced' | 'Growth';
  emailAlerts: boolean;
  priceAlerts: boolean;
  createdAt: string;
}

export interface WalletRecord {
  userId: string;
  balance: number;
  initialBalance: number;
  realizedPnL: number;
  updatedAt: string;
}

export interface StockPricePoint {
  date: string;
  price: number;
  volume: number;
}

export interface StockInfo {
  symbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE';
  sector: string;
  currentPrice: number;
  previousClose: number;
  openPrice: number;
  dayHigh: number;
  dayLow: number;
  week52High: number;
  week52Low: number;
  marketCapCr: number;
  peRatio: number;
  dividendYield: number;
  volume: number;
  description: string;
  headquarters: string;
  foundedYear: number;
  history: StockPricePoint[];
  updatedAt: string;
}

export interface HoldingRecord {
  userId: string;
  symbol: string;
  quantity: number;
  averageBuyPrice: number;
  totalInvested: number;
  updatedAt: string;
}

export interface EnrichedHolding extends HoldingRecord {
  companyName: string;
  sector: string;
  currentPrice: number;
  previousClose: number;
  currentValue: number;
  unrealizedPnL: number;
  unrealizedPnLPercent: number;
  dayChange: number;
  dayChangePercent: number;
  allocationPercent: number;
}

export type TransactionType = 'BUY' | 'SELL' | 'DEPOSIT' | 'WITHDRAW' | 'RESET';

export interface TransactionRecord {
  id: string;
  userId: string;
  idempotencyKey: string;
  type: TransactionType;
  symbol: string;
  companyName: string;
  quantity: number;
  price: number;
  totalAmount: number;
  realizedPnL: number | null;
  balanceAfter: number;
  createdAt: string;
}

export interface WatchlistItem {
  userId: string;
  symbol: string;
  addedAt: string;
}

export interface FeedbackTicket {
  id: string;
  userId: string | null;
  name: string;
  email: string;
  subject: string;
  category: 'Support' | 'Bug Report' | 'Feature Request' | 'Academic Inquiry';
  message: string;
  status: 'Open' | 'In Review' | 'Resolved';
  createdAt: string;
}

export interface MarketMeta {
  providerName: string;
  mode: 'simulated' | 'delayed-live';
  updateFrequency: string;
  disclaimer: string;
  lastRefreshedAt: string;
  simulationTickCount: number;
  volatilityLevel: 'Low' | 'Normal' | 'High';
}

export interface PortfolioSummary {
  walletBalance: number;
  investedValue: number;
  currentHoldingsValue: number;
  totalPortfolioValue: number;
  unrealizedPnL: number;
  unrealizedPnLPercent: number;
  realizedPnL: number;
  totalPnL: number;
  totalReturnPercent: number;
  dayChange: number;
  dayChangePercent: number;
  holdingsCount: number;
}

export interface AdminOverview {
  totalUsers: number;
  totalOrders: number;
  totalTradeVolume: number;
  openTickets: number;
  totalStocks: number;
  marketMeta: MarketMeta;
  users: Array<{
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
    balance: number;
    realizedPnL: number;
    holdingsCount: number;
    ordersCount: number;
    createdAt: string;
  }>;
  tickets: FeedbackTicket[];
  recentTransactions: Array<TransactionRecord & { userEmail: string }>;
}

export type AppPage =
  | 'home'
  | 'register'
  | 'login'
  | 'dashboard'
  | 'market'
  | 'stock-details'
  | 'buy'
  | 'sell'
  | 'portfolio'
  | 'watchlist'
  | 'transactions'
  | 'profile'
  | 'about'
  | 'contact'
  | 'admin';

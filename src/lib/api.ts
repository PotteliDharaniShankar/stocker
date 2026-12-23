import type {
  AdminOverview,
  EnrichedHolding,
  FeedbackTicket,
  MarketMeta,
  PortfolioSummary,
  StockInfo,
  TransactionRecord,
  UserProfile,
  WalletRecord,
  WatchlistItem,
} from './types';

// Session Bearer token held strictly in JS memory (never localStorage/sessionStorage).
// Server also sets HttpOnly; Secure; SameSite=None; Partitioned cookie for reload persistence.
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'STOCKER');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }

  return data as T;
}

export const api = {
  authMe() {
    return request<{
      user: UserProfile | null;
      wallet: WalletRecord | null;
      summary?: PortfolioSummary;
      adminSetupAvailable: boolean;
    }>('/api/auth/me');
  },

  register(payload: { fullName: string; email: string; password: string }) {
    return request<{ user: UserProfile; wallet: WalletRecord; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: { email: string; password: string }) {
    return request<{ user: UserProfile; wallet: WalletRecord; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  claimFirstAdmin(payload: { fullName: string; email: string; password: string }) {
    return request<{ user: UserProfile; wallet: WalletRecord; token: string }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getStocks(q?: string, sector?: string) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (sector && sector !== 'All') params.set('sector', sector);
    const qs = params.toString();
    return request<{ stocks: StockInfo[]; sectors: string[]; meta: MarketMeta }>(
      `/api/stocks${qs ? `?${qs}` : ''}`
    );
  },

  getStock(symbol: string) {
    return request<{ stock: StockInfo; meta: MarketMeta }>(
      `/api/stocks/${encodeURIComponent(symbol)}`
    );
  },

  tickMarket(volatility?: 'Low' | 'Normal' | 'High') {
    return request<{ stocks: StockInfo[]; meta: MarketMeta }>('/api/market/tick', {
      method: 'POST',
      body: JSON.stringify(volatility ? { volatility } : {}),
    });
  },

  getPortfolio() {
    return request<{
      wallet: WalletRecord;
      holdings: EnrichedHolding[];
      summary: PortfolioSummary;
      marketMeta: MarketMeta;
    }>('/api/portfolio');
  },

  resetWallet() {
    return request<{
      wallet: WalletRecord;
      holdings: EnrichedHolding[];
      summary: PortfolioSummary;
    }>('/api/portfolio/reset', { method: 'POST' });
  },

  depositFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    return request<{
      transaction: TransactionRecord;
      wallet: WalletRecord;
      duplicate?: boolean;
      portfolio: {
        wallet: WalletRecord;
        holdings: EnrichedHolding[];
        summary: PortfolioSummary;
      };
    }>('/api/wallet/deposit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  withdrawFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    return request<{
      transaction: TransactionRecord;
      wallet: WalletRecord;
      duplicate?: boolean;
      portfolio: {
        wallet: WalletRecord;
        holdings: EnrichedHolding[];
        summary: PortfolioSummary;
      };
    }>('/api/wallet/withdraw', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  buyStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    return request<{
      transaction: TransactionRecord;
      wallet: WalletRecord;
      duplicate?: boolean;
      portfolio: {
        wallet: WalletRecord;
        holdings: EnrichedHolding[];
        summary: PortfolioSummary;
      };
    }>('/api/trade/buy', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  sellStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    return request<{
      transaction: TransactionRecord;
      wallet: WalletRecord;
      duplicate?: boolean;
      portfolio: {
        wallet: WalletRecord;
        holdings: EnrichedHolding[];
        summary: PortfolioSummary;
      };
    }>('/api/trade/sell', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getTransactions(type?: string, symbol?: string) {
    const params = new URLSearchParams();
    if (type && type !== 'ALL') params.set('type', type);
    if (symbol) params.set('symbol', symbol);
    const qs = params.toString();
    return request<{ transactions: TransactionRecord[] }>(
      `/api/transactions${qs ? `?${qs}` : ''}`
    );
  },

  getWatchlist() {
    return request<{ items: Array<WatchlistItem & { stock: StockInfo }> }>('/api/watchlist');
  },

  addWatchlist(symbol: string) {
    return request<{ items: Array<WatchlistItem & { stock: StockInfo }> }>('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({ symbol }),
    });
  },

  removeWatchlist(symbol: string) {
    return request<{ items: Array<WatchlistItem & { stock: StockInfo }> }>(
      `/api/watchlist/${encodeURIComponent(symbol)}`,
      { method: 'DELETE' }
    );
  },

  updateProfile(patch: {
    fullName?: string;
    riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
    emailAlerts?: boolean;
    priceAlerts?: boolean;
  }) {
    return request<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  changePassword(payload: { currentPassword: string; newPassword: string }) {
    return request<{ ok: boolean }>('/api/profile/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitFeedback(payload: {
    name: string;
    email: string;
    subject: string;
    category: FeedbackTicket['category'];
    message: string;
  }) {
    return request<{ ticket: FeedbackTicket }>('/api/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMyTickets() {
    return request<{ tickets: FeedbackTicket[] }>('/api/contact/mine');
  },

  getAdminOverview() {
    return request<AdminOverview>('/api/admin/overview');
  },

  adminSetPrice(symbol: string, price: number) {
    return request<{ stock: StockInfo }>(
      `/api/admin/stocks/${encodeURIComponent(symbol)}/price`,
      {
        method: 'POST',
        body: JSON.stringify({ price }),
      }
    );
  },

  adminUpdateTicket(id: string, status: FeedbackTicket['status']) {
    return request<{ ticket: FeedbackTicket }>(
      `/api/admin/tickets/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },
};

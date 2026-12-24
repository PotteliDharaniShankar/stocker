import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Shield } from 'lucide-react';
import type {
  AdminOverview,
  FeedbackTicket,
  StockInfo,
  UserProfile,
  WalletRecord,
} from '../lib/types';
import { api, ApiError } from '../lib/api';
import { BOOTSTRAP_ADMIN_EMAIL } from '../lib/firebase';
import { formatINR, formatSignedINR } from '../lib/tradingMath';

interface AdminPageProps {
  user: UserProfile | null;
  stocks: StockInfo[];
  adminSetupAvailable: boolean;
  onAdminAuthenticated: (payload: { user: UserProfile; wallet: WalletRecord; token: string }) => void;
  onMarketUpdated: () => Promise<void>;
}

export function AdminPage({
  user,
  stocks,
  adminSetupAvailable,
  onAdminAuthenticated,
  onMarketUpdated,
}: AdminPageProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<'users' | 'market' | 'tickets' | 'orders'>('users');

  // Price override form
  const [overrideSymbol, setOverrideSymbol] = useState(stocks[0]?.symbol ?? 'TCS');
  const [overridePrice, setOverridePrice] = useState('');
  const [volatility, setVolatility] = useState<'Low' | 'Normal' | 'High'>('Normal');

  // First-run admin setup claim form
  const [claimName, setClaimName] = useState(user?.fullName ?? '');
  const [claimEmail, setClaimEmail] = useState(user?.email ?? '');
  const [claimPassword, setClaimPassword] = useState('');
  const [claiming, setClaiming] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!user || user.role !== 'ADMIN') return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.getAdminOverview();
      setOverview(data);
      setVolatility(data.marketMeta.volatilityLevel);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleClaimAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (claimPassword.length < 8) {
      setError('Administrator password must be at least 8 characters long.');
      return;
    }
    setClaiming(true);
    try {
      const res = await api.claimFirstAdmin({
        fullName: claimName.trim(),
        email: claimEmail.trim(),
        password: claimPassword,
      });
      onAdminAuthenticated(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Admin setup failed.');
    } finally {
      setClaiming(false);
    }
  };

  const [seeding, setSeeding] = useState(false);

  const handleSeedStocks = async () => {
    setNotice(null);
    setError(null);
    setSeeding(true);
    try {
      await api.adminSeedStocks();
      await onMarketUpdated();
      await loadOverview();
      setNotice('Seeded all 15 NSE sample stocks into Cloud Firestore.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to initialize stock feed.');
    } finally {
      setSeeding(false);
    }
  };

  const handleAdminTick = async () => {
    setNotice(null);
    setError(null);
    try {
      await api.tickMarket(volatility);
      await onMarketUpdated();
      await loadOverview();
      setNotice(`Simulated market tick applied (${volatility} volatility).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to advance simulation tick.');
    }
  };

  const handleOverridePrice = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    const num = Number(overridePrice);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid positive INR price.');
      return;
    }
    try {
      await api.adminSetPrice(overrideSymbol, num);
      await onMarketUpdated();
      await loadOverview();
      setOverridePrice('');
      setNotice(`Updated ${overrideSymbol} simulated price to ${formatINR(num)}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update stock price.');
    }
  };

  const handleTicketStatus = async (id: string, status: FeedbackTicket['status']) => {
    setError(null);
    try {
      await api.adminUpdateTicket(id, status);
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update ticket status.');
    }
  };

  // Show one-time first-run admin setup when no admin exists yet
  if ((!user || user.role !== 'ADMIN') && adminSetupAvailable) {
    return (
      <div className="mx-auto max-w-md py-10 px-4">
        <div className="surface-panel rounded-xl p-7">
          <div className="flex items-center gap-2 text-blue-400">
            <Shield className="h-5 w-5" />
            <span className="text-xs font-semibold">First-Run Administrator Setup</span>
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold text-white">
            Claim Admin Console
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            No administrator account has been configured yet. Create the first administrator
            account below; this setup route locks automatically once claimed.
          </p>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleClaimAdmin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="adm-name" className="block text-xs font-medium text-slate-300">
                Full Name
              </label>
              <input
                id="adm-name"
                type="text"
                required
                value={claimName}
                onChange={(e) => setClaimName(e.target.value)}
                placeholder="Project Lead"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="adm-email" className="block text-xs font-medium text-slate-300">
                Admin Email
              </label>
              <input
                id="adm-email"
                type="email"
                required
                value={claimEmail}
                onChange={(e) => setClaimEmail(e.target.value)}
                placeholder="admin@stocker.edu"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="adm-pass" className="block text-xs font-medium text-slate-300">
                Password (min 8 chars)
              </label>
              <input
                id="adm-pass"
                type="password"
                required
                value={claimPassword}
                onChange={(e) => setClaimPassword(e.target.value)}
                placeholder="Set administrator password"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={claiming}
              className="electric-gradient w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {claiming ? 'Initializing...' : 'Initialize Admin Account'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!user || user.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-lg py-16 px-4 text-center">
        <div className="surface-panel rounded-xl p-8">
          <Shield className="mx-auto h-10 w-10 text-slate-500" />
          <h1 className="mt-4 font-display text-xl font-bold text-white">
            Administrator Access Required
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            This dashboard is restricted to verified STOCKER administrators. Sign in with your
            verified admin account (<span className="font-mono text-slate-200">{BOOTSTRAP_ADMIN_EMAIL}</span>)
            using Google Sign-In or a verified Email/Password login.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Registered Accounts</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {overview?.totalUsers ?? '—'}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Total Trade Orders</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {overview?.totalOrders ?? '—'}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Simulated Volume</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {overview ? formatINR(overview.totalTradeVolume, false) : '—'}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Open Support Tickets</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {overview?.openTickets ?? '—'}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-[#0B1325] p-1 border border-slate-800">
          {([
            ['users', 'Users & Wallets'],
            ['market', 'Market Controls'],
            ['tickets', 'Feedback Tickets'],
            ['orders', 'Recent Orders'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === key ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={loadOverview}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {tab === 'users' && overview && (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="px-5 py-3.5">User</th>
                <th className="px-4 py-3.5">Role</th>
                <th className="px-4 py-3.5 text-right">Wallet Balance</th>
                <th className="px-4 py-3.5 text-right">Realized P&amp;L</th>
                <th className="px-4 py-3.5 text-right">Holdings</th>
                <th className="px-5 py-3.5 text-right">Orders</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {overview.users.map((u) => (
                <tr key={u.id}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-white">{u.fullName}</p>
                    <p className="text-xs text-slate-400">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-blue-300">{u.role}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-white">
                    {formatINR(u.balance)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums text-xs ${
                      u.realizedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatSignedINR(u.realizedPnL)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                    {u.holdingsCount}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                    {u.ordersCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'market' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="surface-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Simulation Tick Engine</h2>
            <p className="mt-1 text-xs text-slate-400">
              Advance all 15 NSE stocks by one simulated pricing tick using the selected volatility.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <select
                aria-label="Simulation volatility level"
                value={volatility}
                onChange={(e) => setVolatility(e.target.value as 'Low' | 'Normal' | 'High')}
                className="rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white"
              >
                <option value="Low">Low Volatility (±0.8%)</option>
                <option value="Normal">Normal Volatility (±1.7%)</option>
                <option value="High">High Volatility (±3.2%)</option>
              </select>
              <button
                type="button"
                onClick={handleAdminTick}
                className="electric-gradient rounded-lg px-4 py-2 text-sm font-semibold text-white"
              >
                Advance Tick
              </button>
              <button
                type="button"
                onClick={handleSeedStocks}
                disabled={seeding}
                className="rounded-lg border border-slate-700 bg-[#0F1A33] px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-60"
              >
                {seeding ? 'Seeding...' : 'Initialize Stock Feed'}
              </button>
            </div>
            {overview && (
              <p className="mt-4 text-xs text-slate-500">
                Total ticks executed: {overview.marketMeta.simulationTickCount} · Last refreshed{' '}
                {new Date(overview.marketMeta.lastRefreshedAt).toLocaleTimeString('en-IN')}
              </p>
            )}
          </div>

          <div className="surface-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Override Simulated Price</h2>
            <p className="mt-1 text-xs text-slate-400">
              Useful for demonstrating unrealized gains, losses, or order validation during a demo.
            </p>
            <form onSubmit={handleOverridePrice} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <select
                  aria-label="Stock symbol to override"
                  value={overrideSymbol}
                  onChange={(e) => setOverrideSymbol(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white"
                >
                  {stocks.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol} ({formatINR(s.currentPrice)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  step="0.05"
                  required
                  value={overridePrice}
                  onChange={(e) => setOverridePrice(e.target.value)}
                  placeholder="New price (₹)"
                  className="rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 font-mono text-sm text-white placeholder-slate-500"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-slate-700 bg-[#0F1A33] px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Apply Price Override
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'tickets' && overview && (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="px-5 py-3.5">Ticket</th>
                <th className="px-4 py-3.5">Sender</th>
                <th className="px-4 py-3.5">Message</th>
                <th className="px-5 py-3.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {overview.tickets.map((t) => (
                <tr key={t.id}>
                  <td className="px-5 py-3 align-top">
                    <p className="font-mono text-xs text-slate-400">{t.id}</p>
                    <p className="mt-0.5 text-xs text-blue-300">{t.category}</p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <p className="text-sm font-medium text-white">{t.name}</p>
                    <p className="text-xs text-slate-400">{t.email}</p>
                  </td>
                  <td className="px-4 py-3 align-top max-w-md">
                    <p className="text-sm font-medium text-white">{t.subject}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{t.message}</p>
                  </td>
                  <td className="px-5 py-3 align-top text-right">
                    <select
                      aria-label={`Status for ticket ${t.id}`}
                      value={t.status}
                      onChange={(e) =>
                        handleTicketStatus(t.id, e.target.value as FeedbackTicket['status'])
                      }
                      className="rounded-lg border border-slate-700 bg-[#080E1E] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="Open">Open</option>
                      <option value="In Review">In Review</option>
                      <option value="Resolved">Resolved</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'orders' && overview && (
        <div className="surface-panel overflow-x-auto rounded-xl">
          {overview.recentTransactions.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-400">No platform orders yet.</p>
          ) : (
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="px-5 py-3.5">Order ID</th>
                  <th className="px-4 py-3.5">User</th>
                  <th className="px-4 py-3.5">Type</th>
                  <th className="px-4 py-3.5">Symbol</th>
                  <th className="px-4 py-3.5 text-right">Qty</th>
                  <th className="px-5 py-3.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {overview.recentTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-5 py-3 font-mono text-xs text-slate-300">{tx.id}</td>
                    <td className="px-4 py-3 text-xs text-slate-400">{tx.userEmail}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-blue-300">{tx.type}</td>
                    <td className="px-4 py-3 font-mono text-white">{tx.symbol}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                      {tx.quantity}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-white">
                      {formatINR(tx.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

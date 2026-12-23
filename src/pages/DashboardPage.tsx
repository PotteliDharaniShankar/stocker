import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import type {
  AppPage,
  EnrichedHolding,
  MarketMeta,
  PortfolioSummary,
  StockInfo,
  TransactionRecord,
  WatchlistItem,
} from '../lib/types';
import { formatINR, formatPercent, formatSignedINR } from '../lib/tradingMath';
import { AllocationDonutChart, HoldingsPnLBarChart } from '../components/Charts';

interface DashboardPageProps {
  summary: PortfolioSummary | null;
  holdings: EnrichedHolding[];
  stocks: StockInfo[];
  watchlist: Array<WatchlistItem & { stock: StockInfo }>;
  transactions: TransactionRecord[];
  marketMeta: MarketMeta | null;
  refreshing: boolean;
  onRefreshTick: () => void;
  onOpenFunds: (mode: 'DEPOSIT' | 'WITHDRAW') => void;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function DashboardPage({
  summary,
  holdings,
  stocks,
  watchlist,
  transactions,
  marketMeta,
  refreshing,
  onRefreshTick,
  onOpenFunds,
  onNavigate,
}: DashboardPageProps) {
  const topMovers = [...stocks]
    .sort((a, b) => {
      const pctA = Math.abs(((a.currentPrice - a.previousClose) / (a.previousClose || 1)) * 100);
      const pctB = Math.abs(((b.currentPrice - b.previousClose) / (b.previousClose || 1)) * 100);
      return pctB - pctA;
    })
    .slice(0, 5);

  const recentTx = transactions.slice(0, 5);

  const kpis = [
    {
      label: 'Total Portfolio Value',
      value: summary ? formatINR(summary.totalPortfolioValue) : '—',
      sub: summary ? `${formatPercent(summary.totalReturnPercent)} overall return` : 'Loading',
      tone:
        !summary || summary.totalReturnPercent === 0
          ? 'text-slate-400'
          : summary.totalReturnPercent < 0
          ? 'text-red-400'
          : 'text-emerald-400',
    },
    {
      label: 'Available Wallet Balance',
      value: summary ? formatINR(summary.walletBalance) : '—',
      sub: 'Available for virtual trades',
      tone: 'text-slate-400',
    },
    {
      label: 'Invested Capital',
      value: summary ? formatINR(summary.investedValue) : '—',
      sub: summary ? `${summary.holdingsCount} active holding${summary.holdingsCount === 1 ? '' : 's'}` : 'Loading',
      tone: 'text-slate-400',
    },
    {
      label: 'Total Profit / Loss',
      value: summary ? formatSignedINR(summary.totalPnL) : '—',
      sub: summary
        ? `Realized ${formatSignedINR(summary.realizedPnL)} · Unrealized ${formatSignedINR(summary.unrealizedPnL)}`
        : 'Loading',
      tone:
        !summary || summary.totalPnL === 0
          ? 'text-slate-400'
          : summary.totalPnL < 0
          ? 'text-red-400'
          : 'text-emerald-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <p className="text-sm text-slate-400">
            {marketMeta?.disclaimer ?? 'Simulated educational market data.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenFunds('DEPOSIT')}
            className="rounded-lg bg-blue-600/20 border border-blue-500/40 px-3.5 py-2 text-xs font-semibold text-blue-300 whitespace-nowrap transition-colors hover:bg-blue-600 hover:text-white"
          >
            Deposit Funds
          </button>
          <button
            type="button"
            onClick={() => onOpenFunds('WITHDRAW')}
            className="rounded-lg border border-slate-700 bg-[#0F1A33] px-3.5 py-2 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors hover:bg-slate-800 hover:text-white"
          >
            Withdraw
          </button>
          <button
            type="button"
            onClick={onRefreshTick}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0F1A33] px-3.5 py-2 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Simulate Market Tick
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="surface-panel rounded-xl p-5">
            <p className="text-xs font-medium text-slate-400">{kpi.label}</p>
            <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
              {kpi.value}
            </p>
            <p className={`mt-1.5 text-xs tabular-nums ${kpi.tone}`}>{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-panel rounded-xl p-5 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Portfolio Allocation</h2>
              <p className="text-xs text-slate-400">Cash and holdings distribution</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('portfolio')}
              className="text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Portfolio
            </button>
          </div>
          {summary ? (
            <AllocationDonutChart walletBalance={summary.walletBalance} holdings={holdings} />
          ) : (
            <div className="h-[260px] animate-pulse rounded-lg bg-slate-800/40" />
          )}
        </div>

        <div className="surface-panel rounded-xl p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Invested vs. Current Value</h2>
              <p className="text-xs text-slate-400">Comparison across active stock positions</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('buy')}
              className="text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Buy stock
            </button>
          </div>
          {holdings.length > 0 ? (
            <HoldingsPnLBarChart holdings={holdings} />
          ) : (
            <div className="flex h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-700/80 bg-[#080E1E]/50 px-6 text-center">
              <p className="text-sm font-medium text-white">No active holdings yet</p>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                Purchase your first virtual stock using your ₹1,00,000 wallet balance to see live
                valuation comparisons here.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('market')}
                className="electric-gradient mt-4 rounded-lg px-4 py-2 text-xs font-semibold text-white"
              >
                Browse Stock Market
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Market Overview + Watchlist */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-panel rounded-xl p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Top Market Movers</h2>
            <button
              type="button"
              onClick={() => onNavigate('market')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              All stocks <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-2.5">Symbol</th>
                  <th className="py-2.5">Company</th>
                  <th className="py-2.5 text-right">Price</th>
                  <th className="py-2.5 text-right">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {topMovers.map((stock) => {
                  const pct =
                    stock.previousClose > 0
                      ? ((stock.currentPrice - stock.previousClose) / stock.previousClose) * 100
                      : 0;
                  const pos = pct >= 0;
                  return (
                    <tr
                      key={stock.symbol}
                      className="cursor-pointer transition-colors hover:bg-slate-800/35"
                    >
                      <td className="py-3 font-mono font-semibold text-white">
                        <button
                          type="button"
                          onClick={() => onNavigate('stock-details', stock.symbol)}
                          className="hover:text-blue-400"
                        >
                          {stock.symbol}
                        </button>
                      </td>
                      <td className="py-3 text-slate-300">{stock.companyName}</td>
                      <td className="py-3 text-right font-mono tabular-nums text-white">
                        {formatINR(stock.currentPrice)}
                      </td>
                      <td className="py-3 text-right">
                        <span
                          className={`inline-flex items-center gap-0.5 font-mono tabular-nums text-xs font-medium ${
                            pos ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {pos ? (
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowDownRight className="h-3.5 w-3.5" />
                          )}
                          {formatPercent(pct)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-panel rounded-xl p-5 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Watchlist Snapshot</h2>
            <button
              type="button"
              onClick={() => onNavigate('watchlist')}
              className="text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Manage
            </button>
          </div>
          {watchlist.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Your watchlist is empty. Star stocks in the market to track them here.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/50">
              {watchlist.slice(0, 5).map(({ stock }) => {
                const pct =
                  stock.previousClose > 0
                    ? ((stock.currentPrice - stock.previousClose) / stock.previousClose) * 100
                    : 0;
                const pos = pct >= 0;
                return (
                  <div key={stock.symbol} className="flex items-center justify-between py-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onNavigate('stock-details', stock.symbol)}
                        className="font-mono text-sm font-semibold text-white hover:text-blue-400"
                      >
                        {stock.symbol}
                      </button>
                      <p className="truncate text-xs text-slate-400">{stock.sector}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono tabular-nums text-sm font-medium text-white">
                        {formatINR(stock.currentPrice)}
                      </p>
                      <p
                        className={`font-mono tabular-nums text-xs ${
                          pos ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {formatPercent(pct)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="surface-panel rounded-xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Recent Transactions</h2>
          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300"
          >
            View full history
          </button>
        </div>
        {recentTx.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            No transactions recorded yet. Place your first simulated buy order from the market.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-2.5">Type</th>
                  <th className="py-2.5">Symbol</th>
                  <th className="py-2.5 text-right">Quantity</th>
                  <th className="py-2.5 text-right">Price</th>
                  <th className="py-2.5 text-right">Total</th>
                  <th className="py-2.5 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {recentTx.map((tx) => (
                  <tr key={tx.id}>
                    <td
                      className={`py-3 text-xs font-semibold ${
                        tx.type === 'BUY'
                          ? 'text-blue-400'
                          : tx.type === 'SELL'
                          ? 'text-amber-400'
                          : tx.type === 'DEPOSIT'
                          ? 'text-emerald-400'
                          : tx.type === 'WITHDRAW'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {tx.type}
                    </td>
                    <td className="py-3 font-mono font-medium text-white">{tx.symbol}</td>
                    <td className="py-3 text-right font-mono tabular-nums text-slate-200">
                      {tx.quantity}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-slate-300">
                      {formatINR(tx.price)}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums font-medium text-white">
                      {formatINR(tx.totalAmount)}
                    </td>
                    <td className="py-3 text-right text-xs text-slate-400">
                      {new Date(tx.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

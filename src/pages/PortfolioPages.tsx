import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Download, Search, Trash2 } from 'lucide-react';
import type {
  AppPage,
  EnrichedHolding,
  PortfolioSummary,
  StockInfo,
  TransactionRecord,
  WatchlistItem,
} from '../lib/types';
import {
  formatINR,
  formatPercent,
  formatSignedINR,
  safeCsvCell,
} from '../lib/tradingMath';
import { AllocationDonutChart } from '../components/Charts';

interface PortfolioPageProps {
  summary: PortfolioSummary | null;
  holdings: EnrichedHolding[];
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function PortfolioPage({ summary, holdings, onNavigate }: PortfolioPageProps) {
  return (
    <div className="space-y-6">
      {/* Summary Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Holdings Current Value</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {summary ? formatINR(summary.currentHoldingsValue) : '—'}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Total Invested</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-white">
            {summary ? formatINR(summary.investedValue) : '—'}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Unrealized P&amp;L</p>
          <p
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              summary && summary.unrealizedPnL < 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {summary ? formatSignedINR(summary.unrealizedPnL) : '—'}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-slate-400">
            {summary ? formatPercent(summary.unrealizedPnLPercent) : ''}
          </p>
        </div>
        <div className="surface-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Realized P&amp;L</p>
          <p
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              summary && summary.realizedPnL < 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {summary ? formatSignedINR(summary.realizedPnL) : '—'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-panel overflow-x-auto rounded-xl lg:col-span-8">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
            <h2 className="text-base font-semibold text-white">My Holdings</h2>
            <button
              type="button"
              onClick={() => onNavigate('buy')}
              className="electric-gradient rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              Buy More
            </button>
          </div>
          {holdings.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-white">Your portfolio has no holdings yet</p>
              <p className="mt-1 text-xs text-slate-400">
                Explore the stock market to buy virtual NSE equities with your ₹1,00,000 balance.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('market')}
                className="electric-gradient mt-4 rounded-lg px-4 py-2 text-xs font-semibold text-white"
              >
                Explore Stock Market
              </button>
            </div>
          ) : (
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/70 text-xs text-slate-400">
                  <th className="px-5 py-3">Symbol</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Avg Buy</th>
                  <th className="px-4 py-3 text-right">LTP</th>
                  <th className="px-4 py-3 text-right">Current Value</th>
                  <th className="px-4 py-3 text-right">Unrealized P&amp;L</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {holdings.map((h) => {
                  const pos = h.unrealizedPnL >= 0;
                  return (
                    <tr key={h.symbol} className="hover:bg-slate-800/35">
                      <td className="px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => onNavigate('stock-details', h.symbol)}
                          className="font-mono font-semibold text-white hover:text-blue-400"
                        >
                          {h.symbol}
                        </button>
                        <p className="text-xs text-slate-400">{h.allocationPercent.toFixed(1)}% weight</p>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-white">
                        {h.quantity}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-300">
                        {formatINR(h.averageBuyPrice)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-white">
                        {formatINR(h.currentPrice)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium text-white">
                        {formatINR(h.currentValue)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <p
                          className={`font-mono tabular-nums text-xs font-semibold ${
                            pos ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {formatSignedINR(h.unrealizedPnL)}
                        </p>
                        <p
                          className={`font-mono tabular-nums text-[11px] ${
                            pos ? 'text-emerald-400/80' : 'text-red-400/80'
                          }`}
                        >
                          {formatPercent(h.unrealizedPnLPercent)}
                        </p>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('sell', h.symbol)}
                          className="rounded-md border border-slate-700 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-red-600/20 hover:border-red-500/40 hover:text-red-300"
                        >
                          Sell
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="surface-panel rounded-xl p-5 lg:col-span-4">
          <h2 className="mb-4 text-base font-semibold text-white">Allocation Breakdown</h2>
          {summary ? (
            <AllocationDonutChart walletBalance={summary.walletBalance} holdings={holdings} />
          ) : (
            <div className="h-[260px] animate-pulse rounded-lg bg-slate-800/40" />
          )}
        </div>
      </div>
    </div>
  );
}

interface WatchlistPageProps {
  watchlist: Array<WatchlistItem & { stock: StockInfo }>;
  onRemove: (symbol: string) => void;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function WatchlistPage({ watchlist, onRemove, onNavigate }: WatchlistPageProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <p className="text-sm text-slate-400">
          Monitor favourite equities and jump straight into chart analysis or virtual orders.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('market')}
          className="electric-gradient rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
        >
          Add Stocks
        </button>
      </div>

      {watchlist.length === 0 ? (
        <div className="surface-panel rounded-xl p-12 text-center">
          <p className="text-base font-semibold text-white">Your watchlist is empty</p>
          <p className="mt-1 text-sm text-slate-400">
            Bookmark stocks from the Stock Market or Stock Details page to monitor them here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('market')}
            className="electric-gradient mt-5 rounded-lg px-5 py-2.5 text-sm font-semibold text-white"
          >
            Browse Stock Market
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {watchlist.map(({ stock }) => {
            const diff = stock.currentPrice - stock.previousClose;
            const pct = stock.previousClose > 0 ? (diff / stock.previousClose) * 100 : 0;
            const pos = diff >= 0;
            return (
              <div key={stock.symbol} className="surface-panel flex flex-col justify-between rounded-xl p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('stock-details', stock.symbol)}
                      className="font-mono text-lg font-bold text-white hover:text-blue-400"
                    >
                      {stock.symbol}
                    </button>
                    <p className="text-xs text-slate-400">{stock.companyName}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{stock.sector}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${stock.symbol} from watchlist`}
                    onClick={() => onRemove(stock.symbol)}
                    className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-red-500/15 hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-5 flex items-baseline justify-between">
                  <span className="font-mono tabular-nums text-2xl font-semibold text-white">
                    {formatINR(stock.currentPrice)}
                  </span>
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
                </div>

                <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-800/70 pt-4">
                  <button
                    type="button"
                    onClick={() => onNavigate('stock-details', stock.symbol)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    View Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('buy', stock.symbol)}
                    className="electric-gradient rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Buy
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface TransactionsPageProps {
  transactions: TransactionRecord[];
  onNavigate: (page: AppPage) => void;
}

export function TransactionsPage({ transactions, onNavigate }: TransactionsPageProps) {
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'DEPOSIT' | 'WITHDRAW' | 'RESET'>('ALL');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      const matchType = typeFilter === 'ALL' || tx.type === typeFilter;
      const matchQuery =
        !q ||
        tx.symbol.toLowerCase().includes(q) ||
        tx.companyName.toLowerCase().includes(q) ||
        tx.id.toLowerCase().includes(q);
      return matchType && matchQuery;
    });
  }, [transactions, typeFilter, search]);

  const handleExportCsv = () => {
    const header = [
      'Order ID',
      'Date',
      'Type',
      'Symbol',
      'Company',
      'Quantity',
      'Price (INR)',
      'Total (INR)',
      'Realized P&L (INR)',
      'Balance After (INR)',
    ];
    const rows = filtered.map((tx) => [
      tx.id,
      tx.createdAt,
      tx.type,
      tx.symbol,
      tx.companyName,
      tx.quantity,
      tx.price,
      tx.totalAmount,
      tx.realizedPnL ?? '',
      tx.balanceAfter,
    ]);
    const csv = [header, ...rows].map((row) => row.map(safeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stocker-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="surface-panel rounded-xl p-4 sm:p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              aria-label="Search transactions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, symbol, or company"
              className="w-full rounded-lg border border-slate-700 bg-[#080E1E] py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#080E1E] p-1">
              {(['ALL', 'BUY', 'SELL', 'DEPOSIT', 'WITHDRAW', 'RESET'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    typeFilter === t ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV
            </button>
          </div>
        </div>
      </div>

      <div className="surface-panel overflow-x-auto rounded-xl">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-white">No transactions found</p>
            <p className="mt-1 text-xs text-slate-400">
              {transactions.length === 0
                ? 'Every virtual buy and sell order you place will appear in this audit ledger.'
                : 'No records match your current search or type filter.'}
            </p>
            {transactions.length === 0 && (
              <button
                type="button"
                onClick={() => onNavigate('buy')}
                className="electric-gradient mt-4 rounded-lg px-4 py-2 text-xs font-semibold text-white"
              >
                Place First Order
              </button>
            )}
          </div>
        ) : (
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="px-5 py-3.5">Order ID</th>
                <th className="px-4 py-3.5">Type</th>
                <th className="px-4 py-3.5">Symbol</th>
                <th className="px-4 py-3.5 text-right">Qty</th>
                <th className="px-4 py-3.5 text-right">Price</th>
                <th className="px-4 py-3.5 text-right">Total</th>
                <th className="px-4 py-3.5 text-right">Realized P&amp;L</th>
                <th className="px-5 py-3.5 text-right">Balance After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {filtered.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-800/35">
                  <td className="px-5 py-3.5">
                    <p className="font-mono text-xs text-slate-200">{tx.id}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(tx.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </td>
                  <td
                    className={`px-4 py-3.5 text-xs font-semibold ${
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
                  <td className="px-4 py-3.5">
                    <p className="font-mono font-semibold text-white">{tx.symbol}</p>
                    <p className="text-xs text-slate-400">{tx.companyName}</p>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-white">
                    {tx.quantity}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-300">
                    {formatINR(tx.price)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium text-white">
                    {formatINR(tx.totalAmount)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-xs">
                    {tx.realizedPnL === null || tx.type === 'RESET' ? (
                      <span className="text-slate-500">—</span>
                    ) : (
                      <span className={tx.realizedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                        {formatSignedINR(tx.realizedPnL)}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-200">
                    {formatINR(tx.balanceAfter)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

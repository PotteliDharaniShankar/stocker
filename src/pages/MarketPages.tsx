import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { AppPage, EnrichedHolding, MarketMeta, StockInfo, UserProfile } from '../lib/types';
import {
  formatCompactNumber,
  formatINR,
  formatPercent,
  sliceHistoryByRange,
} from '../lib/tradingMath';
import { api, ApiError } from '../lib/api';
import { StockPriceChart } from '../components/Charts';

interface MarketPageProps {
  user: UserProfile | null;
  stocks: StockInfo[];
  sectors: string[];
  meta: MarketMeta | null;
  watchlistSymbols: Set<string>;
  refreshing: boolean;
  onRefreshTick: () => void;
  onToggleWatchlist: (symbol: string) => void;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function MarketPage({
  user,
  stocks,
  sectors,
  meta,
  watchlistSymbols,
  refreshing,
  onRefreshTick,
  onToggleWatchlist,
  onNavigate,
}: MarketPageProps) {
  const [query, setQuery] = useState('');
  const [selectedSector, setSelectedSector] = useState('All');
  const [sortBy, setSortBy] = useState<'symbol' | 'price-desc' | 'price-asc' | 'change-desc'>('symbol');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = stocks.filter((s) => {
      const matchesSector = selectedSector === 'All' || s.sector === selectedSector;
      const matchesQuery =
        !q ||
        s.symbol.toLowerCase().includes(q) ||
        s.companyName.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q);
      return matchesSector && matchesQuery;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'price-desc') return b.currentPrice - a.currentPrice;
      if (sortBy === 'price-asc') return a.currentPrice - b.currentPrice;
      if (sortBy === 'change-desc') {
        const pctA = ((a.currentPrice - a.previousClose) / (a.previousClose || 1)) * 100;
        const pctB = ((b.currentPrice - b.previousClose) / (b.previousClose || 1)) * 100;
        return pctB - pctA;
      }
      return a.symbol.localeCompare(b.symbol);
    });
  }, [stocks, query, selectedSector, sortBy]);

  return (
    <div className="space-y-6">
      {!user && (
        <div className="mx-auto max-w-7xl px-4 pt-10 sm:px-6 lg:px-8">
          <h1 className="font-display text-3xl font-bold text-white">Stock Market</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Search and inspect simulated NSE equities. Create a free account to place virtual trades.
          </p>
        </div>
      )}

      <div className={!user ? 'mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8 space-y-5' : 'space-y-5'}>
        <div className="surface-panel rounded-xl p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                aria-label="Search stocks by symbol, company name, or sector"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search symbol or company (e.g. TCS, HDFC)"
                className="w-full rounded-lg border border-slate-700 bg-[#080E1E] py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter by sector"
                value={selectedSector}
                onChange={(e) => setSelectedSector(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                {(sectors.length > 0 ? sectors : ['All']).map((sector) => (
                  <option key={sector} value={sector}>
                    {sector === 'All' ? 'All Sectors' : sector}
                  </option>
                ))}
              </select>

              <select
                aria-label="Sort stocks"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="symbol">Sort: Symbol (A–Z)</option>
                <option value="price-desc">Sort: Price High–Low</option>
                <option value="price-asc">Sort: Price Low–High</option>
                <option value="change-desc">Sort: Top Gainers</option>
              </select>

              {user && (
                <button
                  type="button"
                  onClick={onRefreshTick}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0F1A33] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh Tick
                </button>
              )}
            </div>
          </div>
          {meta && (
            <p className="mt-3 text-xs text-slate-400">
              {meta.providerName} · {meta.updateFrequency} · Showing {filtered.length} of{' '}
              {stocks.length} stocks
            </p>
          )}
        </div>

        <div className="surface-panel overflow-x-auto rounded-xl">
          {filtered.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-white">No matching stocks found</p>
              <p className="mt-1 text-xs text-slate-400">
                Try clearing your search query or selecting All Sectors.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedSector('All');
                }}
                className="mt-4 rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400">
                  <th className="px-4 py-3.5">Watch</th>
                  <th className="px-4 py-3.5">Symbol</th>
                  <th className="px-4 py-3.5">Company</th>
                  <th className="px-4 py-3.5">Sector</th>
                  <th className="px-4 py-3.5 text-right">Price</th>
                  <th className="px-4 py-3.5 text-right">Change</th>
                  <th className="px-4 py-3.5 text-right">Volume</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {filtered.map((stock) => {
                  const change = stock.currentPrice - stock.previousClose;
                  const changePct = stock.previousClose > 0 ? (change / stock.previousClose) * 100 : 0;
                  const pos = change >= 0;
                  const saved = watchlistSymbols.has(stock.symbol);
                  return (
                    <tr key={stock.symbol} className="transition-colors hover:bg-slate-800/35">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          aria-label={
                            saved
                              ? `Remove ${stock.symbol} from watchlist`
                              : `Add ${stock.symbol} to watchlist`
                          }
                          onClick={() => {
                            if (!user) {
                              onNavigate('login');
                              return;
                            }
                            onToggleWatchlist(stock.symbol);
                          }}
                          className={`rounded-md p-1.5 transition-colors ${
                            saved
                              ? 'text-blue-400 hover:bg-blue-500/15'
                              : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'
                          }`}
                        >
                          <Bookmark className="h-4 w-4" fill={saved ? 'currentColor' : 'none'} />
                        </button>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-white">
                        <button
                          type="button"
                          onClick={() => onNavigate('stock-details', stock.symbol)}
                          className="hover:text-blue-400"
                        >
                          {stock.symbol}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-200">{stock.companyName}</td>
                      <td className="px-4 py-3 text-xs text-slate-400">{stock.sector}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-white">
                        {formatINR(stock.currentPrice)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`inline-flex items-center justify-end gap-0.5 font-mono tabular-nums text-xs font-medium ${
                            pos ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {pos ? (
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowDownRight className="h-3.5 w-3.5" />
                          )}
                          {formatPercent(changePct)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-400">
                        {formatCompactNumber(stock.volume)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onNavigate('stock-details', stock.symbol)}
                            className="text-xs font-medium text-slate-300 hover:text-white"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate(user ? 'buy' : 'login', stock.symbol)}
                            className="rounded-md bg-blue-600/20 px-2.5 py-1 text-xs font-semibold text-blue-300 transition-colors hover:bg-blue-600 hover:text-white"
                          >
                            Buy
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

interface StockDetailsPageProps {
  symbol: string;
  user: UserProfile | null;
  holdings: EnrichedHolding[];
  watchlistSymbols: Set<string>;
  onToggleWatchlist: (symbol: string) => void;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function StockDetailsPage({
  symbol,
  user,
  holdings,
  watchlistSymbols,
  onToggleWatchlist,
  onNavigate,
}: StockDetailsPageProps) {
  const [stock, setStock] = useState<StockInfo | null>(null);
  const [meta, setMeta] = useState<MarketMeta | null>(null);
  const [range, setRange] = useState<'1W' | '1M' | '3M' | '6M' | '1Y'>('3M');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getStock(symbol)
      .then((res) => {
        if (!active) return;
        setStock(res.stock);
        setMeta(res.meta);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load stock details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [symbol]);

  const holding = holdings.find((h) => h.symbol === symbol);
  const saved = watchlistSymbols.has(symbol);

  const chartPoints = useMemo(() => {
    if (!stock) return [];
    return sliceHistoryByRange(stock.history, range);
  }, [stock, range]);

  const rangeChange = useMemo(() => {
    if (chartPoints.length < 2) return { delta: 0, pct: 0 };
    const first = chartPoints[0].price;
    const last = chartPoints[chartPoints.length - 1].price;
    return { delta: last - first, pct: first > 0 ? ((last - first) / first) * 100 : 0 };
  }, [chartPoints]);

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="h-[420px] animate-pulse rounded-xl bg-slate-800/40" />
      </div>
    );
  }

  if (error || !stock) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-lg font-semibold text-white">{error ?? 'Stock not found'}</p>
        <button
          type="button"
          onClick={() => onNavigate('market')}
          className="mt-4 rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
        >
          Back to Market
        </button>
      </div>
    );
  }

  const dayChange = stock.currentPrice - stock.previousClose;
  const dayPct = stock.previousClose > 0 ? (dayChange / stock.previousClose) * 100 : 0;
  const positive = rangeChange.delta >= 0;

  return (
    <div className={!user ? 'mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 space-y-6' : 'space-y-6'}>
      <button
        type="button"
        onClick={() => onNavigate('market')}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Stock Market
      </button>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-panel rounded-xl p-6 lg:col-span-8">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-800/70 pb-5 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs text-slate-400">
                {stock.exchange} · {stock.sector}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold text-white">
                {stock.companyName}{' '}
                <span className="font-mono text-lg font-medium text-slate-400">({stock.symbol})</span>
              </h1>
              <div className="mt-3 flex flex-wrap items-baseline gap-3">
                <span className="font-mono tabular-nums text-3xl font-bold text-white">
                  {formatINR(stock.currentPrice)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-mono tabular-nums text-sm font-medium ${
                    dayChange >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {dayChange >= 0 ? (
                    <ArrowUpRight className="h-4 w-4" />
                  ) : (
                    <ArrowDownRight className="h-4 w-4" />
                  )}
                  {formatINR(Math.abs(dayChange))} ({formatPercent(dayPct)}) today
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  onNavigate('login');
                  return;
                }
                onToggleWatchlist(stock.symbol);
              }}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                saved
                  ? 'border-blue-500/50 bg-blue-500/15 text-blue-300'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" fill={saved ? 'currentColor' : 'none'} />
              {saved ? 'In Watchlist' : 'Add to Watchlist'}
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-[#080E1E] p-1">
              {(['1W', '1M', '3M', '6M', '1Y'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setRange(tf)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    range === tf ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
            <p className={`text-xs font-mono tabular-nums ${positive ? 'text-emerald-400' : 'text-red-400'}`}>
              {range} trend: {formatPercent(rangeChange.pct)}
            </p>
          </div>

          <div className="mt-5">
            <StockPriceChart points={chartPoints} positive={positive} label={stock.symbol} />
          </div>

          {meta && (
            <p className="mt-3 text-xs text-slate-500">
              {meta.providerName} · {meta.updateFrequency} · Historical curve generated for educational simulation
            </p>
          )}
        </div>

        {/* Right Action & Metrics Panel */}
        <div className="space-y-6 lg:col-span-4">
          <div className="surface-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Trade {stock.symbol}</h2>
            <p className="mt-1 text-xs text-slate-400">
              {holding
                ? `You currently hold ${holding.quantity} share${holding.quantity === 1 ? '' : 's'} at avg ${formatINR(holding.averageBuyPrice)}.`
                : 'Execute a risk-free virtual order with instant portfolio update.'}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate(user ? 'buy' : 'login', stock.symbol)}
                className="electric-gradient rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                Buy Stock
              </button>
              <button
                type="button"
                disabled={Boolean(user) && !holding}
                onClick={() => onNavigate(user ? 'sell' : 'login', stock.symbol)}
                className="rounded-lg border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Sell Stock
              </button>
            </div>
          </div>

          <div className="surface-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Key Metrics</h2>
            <dl className="mt-4 divide-y divide-slate-800/60 text-sm">
              {[
                ['Open', formatINR(stock.openPrice)],
                ['Previous Close', formatINR(stock.previousClose)],
                ['Day High / Low', `${formatINR(stock.dayHigh, false)} / ${formatINR(stock.dayLow, false)}`],
                ['52W High / Low', `${formatINR(stock.week52High, false)} / ${formatINR(stock.week52Low, false)}`],
                ['Market Cap', `₹${stock.marketCapCr.toLocaleString('en-IN')} Cr`],
                ['P/E Ratio', stock.peRatio.toFixed(1)],
                ['Dividend Yield', `${stock.dividendYield.toFixed(2)}%`],
                ['Volume', formatCompactNumber(stock.volume)],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-400">{k}</dt>
                  <dd className="font-mono tabular-nums font-medium text-white">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      <div className="surface-panel rounded-xl p-6">
        <h2 className="text-base font-semibold text-white">About {stock.companyName}</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-slate-300">{stock.description}</p>
        <p className="mt-3 text-xs text-slate-400">
          Headquarters: {stock.headquarters} · Founded: {stock.foundedYear} · Exchange: {stock.exchange}
        </p>
      </div>
    </div>
  );
}

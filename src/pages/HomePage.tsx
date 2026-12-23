import { useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Lock, Server, Wallet } from 'lucide-react';
import type { AppPage, MarketMeta, StockInfo, UserProfile } from '../lib/types';
import { formatINR, formatPercent } from '../lib/tradingMath';

const HERO_IMG = '/src/assets/images/stocker_hero_terminal_1797849263087.jpg';
const CLOUD_IMG = '/src/assets/images/stocker_cloud_architecture_1797849262898.jpg';

interface HomePageProps {
  user: UserProfile | null;
  stocks: StockInfo[];
  meta: MarketMeta | null;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function HomePage({ user, stocks, meta, onNavigate }: HomePageProps) {
  const [heroFailed, setHeroFailed] = useState(false);
  const [cloudFailed, setCloudFailed] = useState(false);

  const highlights = stocks.slice(0, 6);

  return (
    <div>
      {/* Hero Split */}
      <section className="relative overflow-hidden border-b border-slate-800/70">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-stretch gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:py-20">
          <div className="flex flex-col justify-center lg:col-span-6">
            <p className="text-xs font-semibold tracking-wide text-blue-400">
              Educational Stock Trading Simulation · Python Flask &amp; AWS
            </p>
            <h1 className="mt-4 font-display text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl">
              Practice equity trading with ₹1,00,000 in virtual capital.
            </h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-slate-300 [text-wrap:pretty]">
              STOCKER is a cloud-based market simulator for practicing portfolio allocation, order
              validation, and profit-and-loss tracking with zero financial risk.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate(user ? 'dashboard' : 'register')}
                className="electric-gradient inline-flex items-center gap-2 rounded-lg px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                {user ? 'Open Dashboard' : 'Start with ₹1,00,000'}
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('market')}
                className="rounded-lg border border-slate-700 px-6 py-3 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800/80 hover:text-white"
              >
                Explore Market
              </button>
            </div>
            <p className="mt-6 text-xs text-slate-400">
              {meta
                ? `${meta.providerName} · ${meta.updateFrequency}`
                : 'Simulated NSE/BSE equity prices · No real-money brokerage'}
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[300px] overflow-hidden rounded-xl border border-slate-700/50 bg-[#0B1325]">
              {!heroFailed ? (
                <img
                  src={HERO_IMG}
                  alt="Dark navy institutional trading desk overlooking city skyline"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full min-h-[300px] w-full flex-col items-center justify-center bg-gradient-to-br from-[#0F1E3D] to-[#080E1E] p-8 text-center">
                  <BarChart3 className="h-12 w-12 text-blue-400" />
                  <p className="mt-3 font-display text-lg font-semibold text-white">STOCKER Equity Terminal</p>
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060B17]/80 via-[#060B17]/15 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between text-white">
                <div>
                  <p className="text-xs text-slate-300">Starting Virtual Balance</p>
                  <p className="font-mono tabular-nums text-2xl font-semibold">₹1,00,000.00</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-300">Tracked Equities</p>
                  <p className="font-mono tabular-nums text-lg font-semibold">
                    {stocks.length || 15} NSE Stocks
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Market Highlights Table */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
              Market Highlights
            </h2>
            <p className="mt-1.5 text-sm text-slate-400">
              Sample NSE equities with simulated daily movement. Clearly labeled as educational data.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('market')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-400 hover:text-blue-300"
          >
            View all {stocks.length || 15} stocks
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="surface-panel mt-6 overflow-x-auto rounded-xl">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs font-medium text-slate-400">
                <th className="px-5 py-3.5">Symbol</th>
                <th className="px-5 py-3.5">Company</th>
                <th className="px-5 py-3.5">Sector</th>
                <th className="px-5 py-3.5 text-right">Price</th>
                <th className="px-5 py-3.5 text-right">Day Change</th>
                <th className="px-5 py-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {highlights.map((stock) => {
                const change = stock.currentPrice - stock.previousClose;
                const changePct = stock.previousClose > 0 ? (change / stock.previousClose) * 100 : 0;
                const positive = change >= 0;
                return (
                  <tr key={stock.symbol} className="transition-colors hover:bg-slate-800/35">
                    <td className="px-5 py-3.5 font-mono font-semibold text-white">
                      {stock.symbol}
                    </td>
                    <td className="px-5 py-3.5 text-slate-200">{stock.companyName}</td>
                    <td className="px-5 py-3.5 text-slate-400">{stock.sector}</td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-white">
                      {formatINR(stock.currentPrice)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <span
                        className={`inline-flex items-center justify-end gap-1 font-mono tabular-nums font-medium ${
                          positive ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {positive ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {formatPercent(changePct)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => onNavigate('stock-details', stock.symbol)}
                        className="text-xs font-medium text-blue-400 hover:text-blue-300"
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Capabilities */}
      <section className="border-y border-slate-800/70 bg-[#080F1E]">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Built for accurate learning, end to end
          </h2>
          <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="border-t border-slate-700/70 pt-5">
              <Wallet className="h-5 w-5 text-blue-400" />
              <h3 className="mt-3 text-lg font-semibold text-white">01. Server-Validated Wallet</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Every user starts with ₹1,00,000 in virtual capital. Buy and sell orders recalculate
                prices, cash balances, and ownership atomically on the server with duplicate-order
                protection.
              </p>
            </div>
            <div className="border-t border-slate-700/70 pt-5">
              <BarChart3 className="h-5 w-5 text-blue-400" />
              <h3 className="mt-3 text-lg font-semibold text-white">02. Interactive Analytics</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Track realized and unrealized profit and loss, weighted average purchase cost,
                portfolio allocation charts, watchlists, and exportable transaction ledgers.
              </p>
            </div>
            <div className="border-t border-slate-700/70 pt-5">
              <Lock className="h-5 w-5 text-blue-400" />
              <h3 className="mt-3 text-lg font-semibold text-white">03. Cloud Security Practices</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Passwords use salted cryptographic hashing locally and Amazon Cognito adapters in
                production, paired with IAM least-privilege roles and Parameter Store configuration.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* AWS Architecture Feature */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <div className="h-full overflow-hidden rounded-xl border border-slate-700/50 bg-[#0B1325]">
              {!cloudFailed ? (
                <img
                  src={CLOUD_IMG}
                  alt="Isometric dark navy cloud architecture nodes connected by electric blue lines"
                  referrerPolicy="no-referrer"
                  onError={() => setCloudFailed(true)}
                  className="h-full min-h-[260px] w-full object-cover"
                />
              ) : (
                <div className="flex h-full min-h-[260px] w-full flex-col items-center justify-center bg-[#0B1325]">
                  <Server className="h-12 w-12 text-blue-400" />
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-col justify-center lg:col-span-6">
            <p className="text-xs font-semibold text-blue-400">Cloud Architecture Blueprint</p>
            <h2 className="mt-2 font-display text-2xl font-bold text-white sm:text-3xl">
              User Browser → Flask on Elastic Beanstalk → DynamoDB
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate-300">
              Alongside this live interactive terminal, the project repository includes the complete
              Python Flask application factory, DynamoDB transactional table definitions, Cognito
              authentication adapter, IAM policy templates, and step-by-step Windows PowerShell
              deployment guides for a six-member student team.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate('about')}
                className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
              >
                Inspect AWS Architecture
              </button>
              <button
                type="button"
                onClick={() => onNavigate(user ? 'dashboard' : 'register')}
                className="electric-gradient rounded-lg px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                {user ? 'Go to Dashboard' : 'Create Free Account'}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

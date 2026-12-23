import { useState, type ReactNode } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Bookmark,
  Briefcase,
  History,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Shield,
  TrendingUp,
  UserCircle2,
  X,
} from 'lucide-react';
import type { AppPage, MarketMeta, UserProfile } from '../lib/types';
import { formatINR } from '../lib/tradingMath';

interface PublicLayoutProps {
  currentPage: AppPage;
  user: UserProfile | null;
  onNavigate: (page: AppPage, symbol?: string) => void;
  children: ReactNode;
}

export function PublicLayout({ currentPage, user, onNavigate, children }: PublicLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinks: Array<{ label: string; page: AppPage }> = [
    { label: 'Home', page: 'home' },
    { label: 'Market', page: 'market' },
    { label: 'About', page: 'about' },
    { label: 'Contact', page: 'contact' },
    { label: user ? 'Dashboard' : 'Login', page: user ? 'dashboard' : 'login' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#060B17] text-slate-100">
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#060B17]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single-line brand wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            STOCKER
          </button>

          {/* Zone 2: Clean single-line text links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300" aria-label="Primary navigation">
            {navLinks.map((link) => (
              <button
                key={link.page}
                type="button"
                onClick={() => onNavigate(link.page)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-white ${
                  currentPage === link.page
                    ? 'text-white border-b-2 border-blue-500'
                    : 'text-slate-300'
                }`}
              >
                {link.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="hidden md:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(user ? 'dashboard' : 'register')}
              className="electric-gradient rounded-lg px-4 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            >
              {user ? 'Open Terminal' : 'Create Account'}
            </button>
          </div>

          <button
            type="button"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden rounded-lg p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-800 bg-[#0B1325] px-4 py-4 space-y-2">
            {navLinks.map((link) => (
              <button
                key={link.page}
                type="button"
                onClick={() => {
                  onNavigate(link.page);
                  setMobileMenuOpen(false);
                }}
                className={`block w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium ${
                  currentPage === link.page
                    ? 'bg-blue-600/20 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {link.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                onNavigate(user ? 'dashboard' : 'register');
                setMobileMenuOpen(false);
              }}
              className="electric-gradient mt-2 block w-full rounded-lg px-4 py-2.5 text-center text-sm font-semibold text-white"
            >
              {user ? 'Open Terminal' : 'Create Account'}
            </button>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-800/80 bg-[#070D1B]">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-start">
            <div className="max-w-sm">
              <p className="font-display text-lg font-extrabold tracking-tight text-white">STOCKER</p>
              <p className="mt-2 text-sm text-slate-400">
                Educational cloud-based stock trading simulation designed with Python Flask and AWS
                architecture. No real money or brokerage transactions occur on this platform.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-10 text-sm sm:grid-cols-3">
              <div className="space-y-2.5">
                <p className="font-semibold text-slate-200">Platform</p>
                <button type="button" onClick={() => onNavigate('market')} className="block text-slate-400 hover:text-white">Stock Market</button>
                <button type="button" onClick={() => onNavigate('dashboard')} className="block text-slate-400 hover:text-white">Dashboard</button>
                <button type="button" onClick={() => onNavigate('portfolio')} className="block text-slate-400 hover:text-white">My Portfolio</button>
              </div>
              <div className="space-y-2.5">
                <p className="font-semibold text-slate-200">Account</p>
                <button type="button" onClick={() => onNavigate('register')} className="block text-slate-400 hover:text-white">Register</button>
                <button type="button" onClick={() => onNavigate('login')} className="block text-slate-400 hover:text-white">Login</button>
                <button type="button" onClick={() => onNavigate('admin')} className="block text-slate-400 hover:text-white">Admin Console</button>
              </div>
              <div className="space-y-2.5">
                <p className="font-semibold text-slate-200">Project</p>
                <button type="button" onClick={() => onNavigate('about')} className="block text-slate-400 hover:text-white">About &amp; AWS</button>
                <button type="button" onClick={() => onNavigate('contact')} className="block text-slate-400 hover:text-white">Contact Us</button>
              </div>
            </div>
          </div>
          <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-slate-800/80 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center">
            <p>© {new Date().getFullYear()} STOCKER Educational Trading Simulation.</p>
            <p>Simulated NSE/BSE equity data · Virtual balance ₹1,00,000</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

interface WorkspaceLayoutProps {
  currentPage: AppPage;
  pageTitle: string;
  user: UserProfile;
  walletBalance: number | null;
  marketMeta: MarketMeta | null;
  onNavigate: (page: AppPage, symbol?: string) => void;
  onOpenFunds: (mode: 'DEPOSIT' | 'WITHDRAW') => void;
  onLogout: () => void;
  children: ReactNode;
}

const SIDEBAR_GROUPS: Array<{
  heading: string;
  items: Array<{ label: string; page: AppPage; icon: typeof LayoutDashboard }>;
}> = [
  {
    heading: 'Overview',
    items: [
      { label: 'Dashboard', page: 'dashboard', icon: LayoutDashboard },
      { label: 'Stock Market', page: 'market', icon: TrendingUp },
      { label: 'Watchlist', page: 'watchlist', icon: Bookmark },
    ],
  },
  {
    heading: 'Trading',
    items: [
      { label: 'Buy Stocks', page: 'buy', icon: ArrowUpCircle },
      { label: 'Sell Stocks', page: 'sell', icon: ArrowDownCircle },
      { label: 'My Portfolio', page: 'portfolio', icon: Briefcase },
      { label: 'Transactions', page: 'transactions', icon: History },
    ],
  },
  {
    heading: 'Account & Info',
    items: [
      { label: 'Profile & Settings', page: 'profile', icon: UserCircle2 },
      { label: 'About Us', page: 'about', icon: Info },
      { label: 'Contact Us', page: 'contact', icon: Mail },
      { label: 'Admin Dashboard', page: 'admin', icon: Shield },
    ],
  },
];

export function WorkspaceLayout({
  currentPage,
  pageTitle,
  user,
  walletBalance,
  marketMeta,
  onNavigate,
  onOpenFunds,
  onLogout,
  children,
}: WorkspaceLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setSidebarOpen(false);
          }}
          className="font-display text-lg font-extrabold tracking-tight text-white"
        >
          STOCKER
        </button>
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6" aria-label="Workspace navigation">
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.heading}>
            <p className="px-3 text-xs font-medium text-slate-500">{group.heading}</p>
            <div className="mt-2 space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  currentPage === item.page ||
                  (item.page === 'market' && currentPage === 'stock-details');
                return (
                  <button
                    key={item.page}
                    type="button"
                    onClick={() => {
                      onNavigate(item.page);
                      setSidebarOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-600/18 text-blue-300'
                        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-800/80 p-4">
        <div className="mb-3 px-1">
          <p className="truncate text-sm font-medium text-white">{user.fullName}</p>
          <p className="truncate text-xs text-slate-400">
            {user.email} · {user.role === 'ADMIN' ? 'Admin' : 'Trader'}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          Log out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#060B17] text-slate-100 lg:flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64 lg:border-r lg:border-slate-800/80 lg:bg-[#091020]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile slide-over sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 w-64 border-r border-slate-800 bg-[#091020]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="flex min-h-screen flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#060B17]/95 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open sidebar navigation"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-white sm:text-lg">
                {pageTitle}
              </h1>
              {marketMeta && (
                <p className="hidden truncate text-xs text-slate-400 sm:block">
                  {marketMeta.mode === 'simulated' ? 'Simulated Data' : 'Delayed Live Feed'} ·{' '}
                  {marketMeta.updateFrequency}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {walletBalance !== null && (
              <div className="hidden text-right sm:block">
                <p className="text-[11px] text-slate-400">Available Cash</p>
                <p className="font-mono tabular-nums text-sm font-semibold text-white">
                  {formatINR(walletBalance)}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => onOpenFunds('DEPOSIT')}
              className="rounded-lg border border-slate-700 bg-[#0F1A33] px-3 py-2 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 hover:text-white sm:text-sm"
            >
              Funds
            </button>
            <button
              type="button"
              onClick={() => onNavigate('buy')}
              className="electric-gradient rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 sm:text-sm"
            >
              Trade Stock
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}

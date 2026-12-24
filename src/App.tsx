import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppPage,
  EnrichedHolding,
  MarketMeta,
  PortfolioSummary,
  StockInfo,
  TransactionRecord,
  UserProfile,
  WalletRecord,
  WatchlistItem,
} from './lib/types';
import { api, setAuthToken } from './lib/api';
import { testConnection } from './lib/firebase';
import { subscribeAuthState } from './lib/firebaseStore';
import { PublicLayout, WorkspaceLayout } from './components/Layout';
import { WalletFundsModal } from './components/WalletFundsModal';
import { HomePage } from './pages/HomePage';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { MarketPage, StockDetailsPage } from './pages/MarketPages';
import { BuyStocksPage, SellStocksPage } from './pages/TradingPages';
import { PortfolioPage, TransactionsPage, WatchlistPage } from './pages/PortfolioPages';
import { AboutPage, ContactPage, ProfilePage } from './pages/InfoPages';
import { AdminPage } from './pages/AdminPage';

const PROTECTED_PAGES: Set<AppPage> = new Set([
  'dashboard',
  'buy',
  'sell',
  'portfolio',
  'watchlist',
  'transactions',
  'profile',
]);

const PAGE_TITLES: Record<AppPage, string> = {
  home: 'STOCKER',
  register: 'Register',
  login: 'Login',
  dashboard: 'Dashboard',
  market: 'Stock Market',
  'stock-details': 'Stock Details',
  buy: 'Buy Stocks',
  sell: 'Sell Stocks',
  portfolio: 'My Portfolio',
  watchlist: 'Watchlist',
  transactions: 'Transaction History',
  profile: 'Profile & Settings',
  about: 'About Us & AWS Architecture',
  contact: 'Contact Us',
  admin: 'Admin Dashboard',
};

function parseRoute(pathname: string): { page: AppPage; symbol?: string } {
  if (pathname.startsWith('/stock/')) {
    const sym = decodeURIComponent(pathname.slice('/stock/'.length)).toUpperCase();
    return { page: 'stock-details', symbol: sym || 'TCS' };
  }
  const map: Record<string, AppPage> = {
    '/': 'home',
    '/register': 'register',
    '/login': 'login',
    '/dashboard': 'dashboard',
    '/market': 'market',
    '/buy': 'buy',
    '/sell': 'sell',
    '/portfolio': 'portfolio',
    '/watchlist': 'watchlist',
    '/transactions': 'transactions',
    '/profile': 'profile',
    '/about': 'about',
    '/contact': 'contact',
    '/admin': 'admin',
  };
  return { page: map[pathname] ?? 'home' };
}

function routePath(page: AppPage, symbol?: string): string {
  if (page === 'home') return '/';
  if (page === 'stock-details') return `/stock/${encodeURIComponent((symbol || 'TCS').toUpperCase())}`;
  return `/${page}`;
}

export default function App() {
  const initial = useMemo(() => parseRoute(window.location.pathname), []);
  const [currentPage, setCurrentPage] = useState<AppPage>(initial.page);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(initial.symbol ?? 'TCS');

  const [bootLoading, setBootLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [wallet, setWallet] = useState<WalletRecord | null>(null);
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [holdings, setHoldings] = useState<EnrichedHolding[]>([]);
  const [stocks, setStocks] = useState<StockInfo[]>([]);
  const [sectors, setSectors] = useState<string[]>(['All']);
  const [marketMeta, setMarketMeta] = useState<MarketMeta | null>(null);
  const [watchlist, setWatchlist] = useState<Array<WatchlistItem & { stock: StockInfo }>>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [adminSetupAvailable, setAdminSetupAvailable] = useState(false);
  const [refreshingTick, setRefreshingTick] = useState(false);
  const [fundsModalOpen, setFundsModalOpen] = useState(false);
  const [fundsModalMode, setFundsModalMode] = useState<'DEPOSIT' | 'WITHDRAW'>('DEPOSIT');
  const [toast, setToast] = useState<string | null>(null);

  const openFundsModal = useCallback((mode: 'DEPOSIT' | 'WITHDRAW') => {
    setFundsModalMode(mode);
    setFundsModalOpen(true);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const navigate = useCallback((page: AppPage, symbol?: string) => {
    if (symbol) setSelectedSymbol(symbol.toUpperCase());
    setCurrentPage(page);
    const nextPath = routePath(page, symbol);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseRoute(window.location.pathname);
      setCurrentPage(parsed.page);
      if (parsed.symbol) setSelectedSymbol(parsed.symbol);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const loadMarket = useCallback(async () => {
    const res = await api.getStocks();
    setStocks(res.stocks);
    setSectors(res.sectors);
    setMarketMeta(res.meta);
  }, []);

  const loadUserWorkspace = useCallback(async () => {
    const [portRes, watchRes, txRes] = await Promise.all([
      api.getPortfolio(),
      api.getWatchlist(),
      api.getTransactions(),
    ]);
    setWallet(portRes.wallet);
    setHoldings(portRes.holdings);
    setSummary(portRes.summary);
    setMarketMeta(portRes.marketMeta);
    setWatchlist(watchRes.items);
    setTransactions(txRes.transactions);
  }, []);

  useEffect(() => {
    let active = true;
    testConnection().catch(() => {});
    loadMarket().catch(() => {});

    const unsubscribe = subscribeAuthState(async (fbUser) => {
      if (!active) return;
      try {
        if (fbUser) {
          const me = await api.authMe();
          if (!active) return;
          setAdminSetupAvailable(me.adminSetupAvailable);
          if (me.user) {
            setUser(me.user);
            setWallet(me.wallet);
            if (me.summary) setSummary(me.summary);
            await loadUserWorkspace();
          }
        } else {
          setAdminSetupAvailable(false);
          setUser(null);
          setWallet(null);
          setSummary(null);
          setHoldings([]);
          setWatchlist([]);
          setTransactions([]);
        }
      } catch (err) {
        console.error('Failed to synchronize Firebase workspace:', err);
      } finally {
        if (active) setBootLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadMarket, loadUserWorkspace]);

  // Redirect unauthenticated users away from protected workspace routes after boot
  useEffect(() => {
    if (!bootLoading && !user && PROTECTED_PAGES.has(currentPage)) {
      navigate('login');
    }
  }, [bootLoading, user, currentPage, navigate]);

  const watchlistSymbols = useMemo(
    () => new Set(watchlist.map((w) => w.symbol)),
    [watchlist]
  );

  const handleAuthSuccess = async (payload: {
    user: UserProfile;
    wallet: WalletRecord;
    token: string;
  }) => {
    setUser(payload.user);
    setWallet(payload.wallet);
    if (payload.user.role === 'ADMIN') {
      setAdminSetupAvailable(false);
    }
    await loadUserWorkspace();
    navigate(payload.user.role === 'ADMIN' && currentPage === 'admin' ? 'admin' : 'dashboard');
    showToast(`Signed in as ${payload.user.fullName}.`);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setUser(null);
    setWallet(null);
    setSummary(null);
    setHoldings([]);
    setWatchlist([]);
    setTransactions([]);
    navigate('home');
    showToast('You have been logged out safely.');
  };

  const handleRefreshTick = async () => {
    setRefreshingTick(true);
    try {
      const res = await api.tickMarket();
      setStocks(res.stocks);
      setMarketMeta(res.meta);
      if (user) {
        await loadUserWorkspace();
      }
      showToast('Simulated market prices updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to refresh market prices.');
    } finally {
      setRefreshingTick(false);
    }
  };

  const handleToggleWatchlist = async (symbol: string) => {
    if (!user) {
      navigate('login');
      return;
    }
    try {
      if (watchlistSymbols.has(symbol)) {
        const res = await api.removeWatchlist(symbol);
        setWatchlist(res.items);
        showToast(`Removed ${symbol} from watchlist.`);
      } else {
        const res = await api.addWatchlist(symbol);
        setWatchlist(res.items);
        showToast(`Added ${symbol} to watchlist.`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update watchlist.');
    }
  };

  const handleMarketUpdated = async () => {
    await loadMarket();
    if (user) {
      await loadUserWorkspace();
    }
  };

  if (bootLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#060B17] text-slate-300">
        <div className="text-center">
          <p className="font-display text-2xl font-extrabold tracking-tight text-white">STOCKER</p>
          <p className="mt-2 text-xs text-slate-400">Loading market workspace...</p>
        </div>
      </div>
    );
  }

  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        return <HomePage user={user} stocks={stocks} meta={marketMeta} onNavigate={navigate} />;
      case 'register':
        return <RegisterPage onSuccess={handleAuthSuccess} onNavigate={navigate} />;
      case 'login':
        return <LoginPage onSuccess={handleAuthSuccess} onNavigate={navigate} />;
      case 'dashboard':
        return (
          <DashboardPage
            summary={summary}
            holdings={holdings}
            stocks={stocks}
            watchlist={watchlist}
            transactions={transactions}
            marketMeta={marketMeta}
            refreshing={refreshingTick}
            onRefreshTick={handleRefreshTick}
            onOpenFunds={openFundsModal}
            onNavigate={navigate}
          />
        );
      case 'market':
        return (
          <MarketPage
            user={user}
            stocks={stocks}
            sectors={sectors}
            meta={marketMeta}
            watchlistSymbols={watchlistSymbols}
            refreshing={refreshingTick}
            onRefreshTick={handleRefreshTick}
            onToggleWatchlist={handleToggleWatchlist}
            onNavigate={navigate}
          />
        );
      case 'stock-details':
        return (
          <StockDetailsPage
            symbol={selectedSymbol}
            user={user}
            holdings={holdings}
            watchlistSymbols={watchlistSymbols}
            onToggleWatchlist={handleToggleWatchlist}
            onNavigate={navigate}
          />
        );
      case 'buy':
        return (
          <BuyStocksPage
            stocks={stocks}
            initialSymbol={selectedSymbol}
            wallet={wallet}
            holdings={holdings}
            onTradeComplete={loadUserWorkspace}
            onNavigate={navigate}
          />
        );
      case 'sell':
        return (
          <SellStocksPage
            initialSymbol={selectedSymbol}
            wallet={wallet}
            holdings={holdings}
            onTradeComplete={loadUserWorkspace}
            onNavigate={navigate}
          />
        );
      case 'portfolio':
        return <PortfolioPage summary={summary} holdings={holdings} onNavigate={navigate} />;
      case 'watchlist':
        return (
          <WatchlistPage
            watchlist={watchlist}
            onRemove={handleToggleWatchlist}
            onNavigate={navigate}
          />
        );
      case 'transactions':
        return <TransactionsPage transactions={transactions} onNavigate={navigate} />;
      case 'profile':
        return user ? (
          <ProfilePage
            user={user}
            onUserUpdated={(updated) => setUser(updated)}
            onWalletReset={loadUserWorkspace}
          />
        ) : null;
      case 'about':
        return <AboutPage isAuthenticated={Boolean(user)} />;
      case 'contact':
        return <ContactPage user={user} />;
      case 'admin':
        return (
          <AdminPage
            user={user}
            stocks={stocks}
            adminSetupAvailable={adminSetupAvailable}
            onAdminAuthenticated={handleAuthSuccess}
            onMarketUpdated={handleMarketUpdated}
          />
        );
      default:
        return <HomePage user={user} stocks={stocks} meta={marketMeta} onNavigate={navigate} />;
    }
  };

  const useWorkspaceShell =
    Boolean(user) && !['home', 'register', 'login'].includes(currentPage);

  return (
    <>
      {useWorkspaceShell && user ? (
        <WorkspaceLayout
          currentPage={currentPage}
          pageTitle={
            currentPage === 'stock-details'
              ? `${selectedSymbol} Details`
              : PAGE_TITLES[currentPage]
          }
          user={user}
          walletBalance={wallet?.balance ?? null}
          marketMeta={marketMeta}
          onNavigate={navigate}
          onOpenFunds={openFundsModal}
          onLogout={handleLogout}
        >
          {renderPage()}
        </WorkspaceLayout>
      ) : (
        <PublicLayout currentPage={currentPage} user={user} onNavigate={navigate}>
          {renderPage()}
        </PublicLayout>
      )}

      {user && (
        <WalletFundsModal
          open={fundsModalOpen}
          initialMode={fundsModalMode}
          walletBalance={wallet?.balance ?? 0}
          onClose={() => setFundsModalOpen(false)}
          onComplete={async (msg) => {
            await loadUserWorkspace();
            showToast(msg);
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 rounded-lg border border-blue-500/40 bg-[#0F1A33] px-4 py-2.5 text-sm font-medium text-white shadow-xl"
        >
          {toast}
        </div>
      )}
    </>
  );
}

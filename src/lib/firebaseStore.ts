import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile as updateFirebaseProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  FIREBASE_PROJECT_ID,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { buildSeedStocks } from './seedStocks';
import {
  calculatePortfolioSummaryValues,
  calculateRealizedPnL,
  calculateUnrealizedPnL,
  calculateWeightedAverageCost,
  INITIAL_VIRTUAL_BALANCE,
  roundCurrency,
  validateBuyOrder,
  validateDepositAmount,
  validateSellOrder,
  validateWithdrawAmount,
} from './tradingMath';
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
} from './types';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_WATCHLIST = ['TCS', 'RELIANCE', 'HDFCBANK'];
const MARKET_DISCLAIMER =
  'Simulated NSE/BSE market prices for educational practice only. Not real financial data or brokerage advice.';

let cachedStocks: StockInfo[] | null = null;
let cachedMeta: MarketMeta | null = null;

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string' && value.length > 0) return value;
  return new Date().toISOString();
}

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 118);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function sanitizeSymbol(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
}

function makeTxId(): string {
  return `TX-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

function makeTicketId(): string {
  return `TKT-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function normalizeFullName(raw: string | null | undefined, email: string): string {
  const candidate = (raw || email.split('@')[0] || 'Investor').trim().slice(0, 80);
  if (candidate.length >= 2) return candidate;
  return `${candidate} User`.slice(0, 80);
}

function getAuthErrorMessage(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return new ApiError(401, 'Invalid email or password. Please check your credentials and try again.', code);
    case 'auth/email-already-in-use':
      return new ApiError(409, 'An account with this email already exists. Try signing in instead.', code);
    case 'auth/invalid-email':
      return new ApiError(400, 'Please enter a valid email address.', code);
    case 'auth/weak-password':
      return new ApiError(400, 'Password is too weak. Use at least 8 characters with letters and numbers.', code);
    case 'auth/too-many-requests':
      return new ApiError(429, 'Too many attempts. Please wait a moment and try again.', code);
    case 'auth/network-request-failed':
      return new ApiError(503, 'Network error contacting Firebase Authentication. Check your connection and retry.', code);
    case 'auth/operation-not-allowed':
      return new ApiError(
        403,
        `Email/Password sign-in is not yet enabled in Firebase Console (${FIREBASE_PROJECT_ID}). Enable it under Authentication → Sign-in method → Email/Password, or use Continue with Google.`,
        code
      );
    case 'auth/popup-closed-by-user':
      return new ApiError(400, 'Google sign-in popup was closed before completing.', code);
    case 'auth/popup-blocked':
      return new ApiError(400, 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.', code);
    case 'auth/requires-recent-login':
      return new ApiError(401, 'For security, please sign out and sign back in before changing your password.', code);
    case 'auth/user-disabled':
      return new ApiError(403, 'This account has been disabled.', code);
    default: {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      return new ApiError(500, msg, code || undefined);
    }
  }
}

async function checkAdminMarker(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

function isVerifiedBootstrapAdmin(fbUser: FirebaseUser | null): boolean {
  return Boolean(
    fbUser &&
      fbUser.email &&
      fbUser.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      fbUser.emailVerified
  );
}

async function resolveIsAdmin(fbUser: FirebaseUser): Promise<boolean> {
  if (isVerifiedBootstrapAdmin(fbUser)) return true;
  return checkAdminMarker(fbUser.uid);
}

function defaultMarketMeta(partial?: Partial<MarketMeta>): MarketMeta {
  return {
    providerName: 'STOCKER Simulation Engine (Cloud Firestore)',
    mode: 'simulated',
    updateFrequency: 'On-demand simulated ticks',
    disclaimer: MARKET_DISCLAIMER,
    lastRefreshedAt: partial?.lastRefreshedAt ?? new Date().toISOString(),
    simulationTickCount: partial?.simulationTickCount ?? 0,
    volatilityLevel: partial?.volatilityLevel ?? 'Normal',
  };
}

function mapUserDoc(data: Record<string, unknown>, effectiveRole?: UserRole): UserProfile {
  return {
    id: String(data.id ?? ''),
    email: String(data.email ?? ''),
    fullName: String(data.fullName ?? 'Investor'),
    role: effectiveRole ?? (data.role === 'ADMIN' ? 'ADMIN' : 'USER'),
    riskProfile:
      data.riskProfile === 'Conservative' || data.riskProfile === 'Growth'
        ? data.riskProfile
        : 'Balanced',
    emailAlerts: Boolean(data.emailAlerts),
    priceAlerts: Boolean(data.priceAlerts),
    createdAt: toIso(data.createdAt),
  };
}

function mapWalletDoc(data: Record<string, unknown>): WalletRecord & { holdingsCount: number; ordersCount: number } {
  return {
    userId: String(data.userId ?? ''),
    balance: roundCurrency(Number(data.balance ?? INITIAL_VIRTUAL_BALANCE)),
    initialBalance: roundCurrency(Number(data.initialBalance ?? INITIAL_VIRTUAL_BALANCE)),
    realizedPnL: roundCurrency(Number(data.realizedPnL ?? 0)),
    holdingsCount: Math.max(0, Math.round(Number(data.holdingsCount ?? 0))),
    ordersCount: Math.max(0, Math.round(Number(data.ordersCount ?? 0))),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapStockDoc(data: Record<string, unknown>): StockInfo {
  const historyRaw = Array.isArray(data.history) ? data.history : [];
  return {
    symbol: String(data.symbol ?? ''),
    companyName: String(data.companyName ?? ''),
    exchange: data.exchange === 'BSE' ? 'BSE' : 'NSE',
    sector: String(data.sector ?? 'Equities'),
    currentPrice: roundCurrency(Number(data.currentPrice ?? 1)),
    previousClose: roundCurrency(Number(data.previousClose ?? 1)),
    openPrice: roundCurrency(Number(data.openPrice ?? 1)),
    dayHigh: roundCurrency(Number(data.dayHigh ?? 1)),
    dayLow: roundCurrency(Number(data.dayLow ?? 1)),
    week52High: roundCurrency(Number(data.week52High ?? 1)),
    week52Low: roundCurrency(Number(data.week52Low ?? 1)),
    marketCapCr: Number(data.marketCapCr ?? 0),
    peRatio: Number(data.peRatio ?? 0),
    dividendYield: Number(data.dividendYield ?? 0),
    volume: Math.round(Number(data.volume ?? 0)),
    description: String(data.description ?? ''),
    headquarters: String(data.headquarters ?? ''),
    foundedYear: Math.round(Number(data.foundedYear ?? 2000)),
    history: historyRaw.map((p) => {
      const pt = p as Record<string, unknown>;
      return {
        date: String(pt.date ?? ''),
        price: roundCurrency(Number(pt.price ?? 0)),
        volume: Math.round(Number(pt.volume ?? 0)),
      };
    }),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapHoldingDoc(data: Record<string, unknown>): HoldingRecord {
  return {
    userId: String(data.userId ?? ''),
    symbol: String(data.symbol ?? ''),
    quantity: Math.round(Number(data.quantity ?? 0)),
    averageBuyPrice: roundCurrency(Number(data.averageBuyPrice ?? 0)),
    totalInvested: roundCurrency(Number(data.totalInvested ?? 0)),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapTransactionDoc(data: Record<string, unknown>): TransactionRecord & { userEmail: string } {
  const t = data.type;
  const type: TransactionRecord['type'] =
    t === 'BUY' || t === 'SELL' || t === 'DEPOSIT' || t === 'WITHDRAW' || t === 'RESET' ? t : 'BUY';
  return {
    id: String(data.id ?? ''),
    userId: String(data.userId ?? ''),
    userEmail: String(data.userEmail ?? ''),
    idempotencyKey: String(data.idempotencyKey ?? ''),
    type,
    symbol: String(data.symbol ?? 'WALLET'),
    companyName: String(data.companyName ?? ''),
    quantity: Math.round(Number(data.quantity ?? 1)),
    price: roundCurrency(Number(data.price ?? 0)),
    totalAmount: roundCurrency(Number(data.totalAmount ?? 0)),
    realizedPnL: data.realizedPnL === null || data.realizedPnL === undefined ? null : roundCurrency(Number(data.realizedPnL)),
    balanceAfter: roundCurrency(Number(data.balanceAfter ?? 0)),
    createdAt: toIso(data.createdAt),
  };
}

function mapTicketDoc(data: Record<string, unknown>): FeedbackTicket {
  const cat = data.category;
  const category: FeedbackTicket['category'] =
    cat === 'Support' || cat === 'Bug Report' || cat === 'Feature Request' || cat === 'Academic Inquiry'
      ? cat
      : 'Support';
  const st = data.status;
  const status: FeedbackTicket['status'] =
    st === 'Open' || st === 'In Review' || st === 'Resolved' ? st : 'Open';
  return {
    id: String(data.id ?? ''),
    userId: typeof data.userId === 'string' && data.userId.length > 0 ? data.userId : null,
    name: String(data.name ?? ''),
    email: String(data.email ?? ''),
    subject: String(data.subject ?? ''),
    category,
    message: String(data.message ?? ''),
    status,
    createdAt: toIso(data.createdAt),
  };
}

function stockToFirestorePayload(stock: StockInfo) {
  return {
    symbol: stock.symbol,
    companyName: stock.companyName,
    exchange: stock.exchange,
    sector: stock.sector,
    currentPrice: roundCurrency(stock.currentPrice),
    previousClose: roundCurrency(stock.previousClose),
    openPrice: roundCurrency(stock.openPrice),
    dayHigh: roundCurrency(stock.dayHigh),
    dayLow: roundCurrency(stock.dayLow),
    week52High: roundCurrency(stock.week52High),
    week52Low: roundCurrency(stock.week52Low),
    marketCapCr: Number(stock.marketCapCr),
    peRatio: Number(stock.peRatio),
    dividendYield: Number(stock.dividendYield),
    volume: Math.round(stock.volume),
    description: stock.description.slice(0, 1000),
    headquarters: stock.headquarters.slice(0, 120),
    foundedYear: Math.round(stock.foundedYear),
    history: stock.history.slice(-365).map((pt) => ({
      date: pt.date,
      price: roundCurrency(pt.price),
      volume: Math.round(pt.volume),
    })),
    updatedAt: serverTimestamp(),
  };
}

function applyTickToStock(stock: StockInfo, volatility: 'Low' | 'Normal' | 'High'): StockInfo {
  const amp = volatility === 'Low' ? 0.008 : volatility === 'High' ? 0.032 : 0.017;
  const deltaPct = (Math.random() * 2 - 1) * amp;
  const nextPrice = roundCurrency(Math.max(1, stock.currentPrice * (1 + deltaPct)));
  const dayHigh = roundCurrency(Math.max(stock.dayHigh, nextPrice));
  const dayLow = roundCurrency(Math.max(1, Math.min(stock.dayLow, nextPrice)));
  const week52High = roundCurrency(Math.max(stock.week52High, dayHigh));
  const week52Low = roundCurrency(Math.max(1, Math.min(stock.week52Low, dayLow)));
  const volDelta = Math.round(stock.volume * (0.004 + Math.random() * 0.015));
  const nextVolume = Math.round(stock.volume + volDelta);
  const today = new Date().toISOString().slice(0, 10);
  const nextHistory = [...stock.history];
  if (nextHistory.length > 0 && nextHistory[nextHistory.length - 1].date === today) {
    nextHistory[nextHistory.length - 1] = {
      ...nextHistory[nextHistory.length - 1],
      price: nextPrice,
      volume: nextVolume,
    };
  } else {
    nextHistory.push({ date: today, price: nextPrice, volume: nextVolume });
  }
  return {
    ...stock,
    currentPrice: nextPrice,
    dayHigh,
    dayLow,
    week52High,
    week52Low,
    volume: nextVolume,
    history: nextHistory.slice(-365),
    updatedAt: new Date().toISOString(),
  };
}

function requireSignedInUser(): FirebaseUser {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new ApiError(401, 'Please sign in to continue.');
  }
  return fbUser;
}

function extractSectors(stocks: StockInfo[]): string[] {
  const unique = Array.from(new Set(stocks.map((s) => s.sector))).sort();
  return ['All', ...unique];
}

function buildPortfolioPayload(
  wallet: WalletRecord,
  rawHoldings: HoldingRecord[],
  stocks: StockInfo[]
): {
  wallet: WalletRecord;
  holdings: EnrichedHolding[];
  summary: PortfolioSummary;
} {
  const stockMap = new Map(stocks.map((s) => [s.symbol, s]));
  const totalCurrentHoldings = rawHoldings.reduce((acc, h) => {
    const quote = stockMap.get(h.symbol);
    return acc + h.quantity * (quote?.currentPrice ?? h.averageBuyPrice);
  }, 0);

  const holdings: EnrichedHolding[] = rawHoldings
    .map((h) => {
      const quote = stockMap.get(h.symbol);
      const currentPrice = quote?.currentPrice ?? h.averageBuyPrice;
      const previousClose = quote?.previousClose ?? currentPrice;
      const currentValue = roundCurrency(h.quantity * currentPrice);
      const unrl = calculateUnrealizedPnL(h.averageBuyPrice, currentPrice, h.quantity);
      const dayChange = roundCurrency(h.quantity * (currentPrice - previousClose));
      const dayChangePercent =
        previousClose > 0 ? roundCurrency(((currentPrice - previousClose) / previousClose) * 100) : 0;
      const allocationPercent =
        totalCurrentHoldings > 0 ? roundCurrency((currentValue / totalCurrentHoldings) * 100) : 0;

      return {
        ...h,
        companyName: quote?.companyName ?? h.symbol,
        sector: quote?.sector ?? 'Equities',
        currentPrice,
        previousClose,
        currentValue,
        unrealizedPnL: unrl.amount,
        unrealizedPnLPercent: unrl.percent,
        dayChange,
        dayChangePercent,
        allocationPercent,
      };
    })
    .sort((a, b) => b.currentValue - a.currentValue);

  const summary = calculatePortfolioSummaryValues(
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

const workspaceInitInFlight = new Map<string, Promise<{ user: UserProfile; wallet: WalletRecord }>>();

export async function ensureUserWorkspace(
  fbUser: FirebaseUser,
  overrideFullName?: string
): Promise<{ user: UserProfile; wallet: WalletRecord }> {
  const existingPromise = workspaceInitInFlight.get(fbUser.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const work = (async () => {
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    const isAdmin = await resolveIsAdmin(fbUser);
    const userRef = doc(db, 'users', uid);
    const walletRef = doc(db, 'wallets', uid);

    let userSnap;
    let walletSnap;
    try {
      [userSnap, walletSnap] = await Promise.all([getDoc(userRef), getDoc(walletRef)]);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }

    let isNewUser = false;
    if (!userSnap.exists() || !walletSnap.exists()) {
      const batch = writeBatch(db);
      if (!userSnap.exists()) {
        isNewUser = true;
        const fullName = normalizeFullName(overrideFullName ?? fbUser.displayName, email);
        batch.set(userRef, {
          id: uid,
          email,
          fullName,
          role: isAdmin ? 'ADMIN' : 'USER',
          riskProfile: 'Balanced',
          emailAlerts: true,
          priceAlerts: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (!walletSnap.exists()) {
        batch.set(walletRef, {
          userId: uid,
          balance: INITIAL_VIRTUAL_BALANCE,
          initialBalance: INITIAL_VIRTUAL_BALANCE,
          realizedPnL: 0,
          holdingsCount: 0,
          ordersCount: 0,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }

      // Seed starter watchlist in a second batch so Firestore exists(/users/{uid}) rules pass cleanly
      if (isNewUser) {
        const watchBatch = writeBatch(db);
        for (const sym of DEFAULT_WATCHLIST) {
          watchBatch.set(doc(db, 'users', uid, 'watchlist', sym), {
            userId: uid,
            symbol: sym,
            addedAt: serverTimestamp(),
          });
        }
        await watchBatch.commit().catch(() => {
          // Non-critical starter convenience items
        });
      }

      const [freshUser, freshWallet] = await Promise.all([getDoc(userRef), getDoc(walletRef)]);
      userSnap = freshUser;
      walletSnap = freshWallet;
    }

    const userData = userSnap.data() as Record<string, unknown>;
    const walletData = walletSnap.data() as Record<string, unknown>;
    const effectiveRole: UserRole = isAdmin || userData.role === 'ADMIN' ? 'ADMIN' : 'USER';

    return {
      user: mapUserDoc(userData, effectiveRole),
      wallet: mapWalletDoc(walletData),
    };
  })();

  workspaceInitInFlight.set(fbUser.uid, work);
  try {
    return await work;
  } finally {
    workspaceInitInFlight.delete(fbUser.uid);
  }
}

export function subscribeAuthState(
  callback: (fbUser: FirebaseUser | null) => void
): () => void {
  return onAuthStateChanged(auth, callback);
}

export function getAuthProviders(): string[] {
  return auth.currentUser?.providerData.map((p) => p.providerId) ?? [];
}

export const firebaseStore = {
  async authMe(): Promise<{
    user: UserProfile | null;
    wallet: WalletRecord | null;
    summary?: PortfolioSummary;
    adminSetupAvailable: boolean;
  }> {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      return { user: null, wallet: null, adminSetupAvailable: false };
    }
    const { user, wallet } = await ensureUserWorkspace(fbUser);
    const [stocksRes, holdingsSnap] = await Promise.all([
      firebaseStore.getStocks(),
      getDocs(collection(db, 'users', fbUser.uid, 'holdings')),
    ]);
    const rawHoldings = holdingsSnap.docs.map((d) => mapHoldingDoc(d.data() as Record<string, unknown>));
    const { summary } = buildPortfolioPayload(wallet, rawHoldings, stocksRes.stocks);
    return { user, wallet, summary, adminSetupAvailable: false };
  },

  async register(payload: { fullName: string; email: string; password: string }) {
    const fullName = payload.fullName.trim();
    const email = payload.email.trim().toLowerCase();
    if (fullName.length < 2) throw new ApiError(400, 'Please enter your full name (at least 2 characters).');
    if (!email.includes('@')) throw new ApiError(400, 'Please enter a valid email address.');
    if (payload.password.length < 8) throw new ApiError(400, 'Password must be at least 8 characters long.');

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, payload.password);
      await updateFirebaseProfile(cred.user, { displayName: fullName.slice(0, 80) }).catch(() => {});
      // Send verification email non-blockingly so standard user options work immediately
      sendEmailVerification(cred.user).catch(() => {});
      const { user, wallet } = await ensureUserWorkspace(cred.user, fullName);
      const token = await cred.user.getIdToken();
      return { user, wallet, token };
    } catch (err) {
      throw getAuthErrorMessage(err);
    }
  },

  async login(payload: { email: string; password: string }) {
    const email = payload.email.trim().toLowerCase();
    if (!email || !payload.password) {
      throw new ApiError(400, 'Please enter both your email and password.');
    }
    try {
      const cred = await signInWithEmailAndPassword(auth, email, payload.password);
      const { user, wallet } = await ensureUserWorkspace(cred.user);
      const token = await cred.user.getIdToken();
      return { user, wallet, token };
    } catch (err) {
      throw getAuthErrorMessage(err);
    }
  },

  async loginWithGoogle() {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const { user, wallet } = await ensureUserWorkspace(cred.user);
      const token = await cred.user.getIdToken();
      return { user, wallet, token };
    } catch (err) {
      throw getAuthErrorMessage(err);
    }
  },

  async resetPassword(email: string) {
    const clean = email.trim().toLowerCase();
    if (!clean.includes('@')) {
      throw new ApiError(400, 'Enter your valid account email address first.');
    }
    try {
      await sendPasswordResetEmail(auth, clean);
      return { ok: true };
    } catch (err) {
      throw getAuthErrorMessage(err);
    }
  },

  async claimFirstAdmin() {
    throw new ApiError(
      403,
      `Admin access is verified automatically via Firebase Auth for ${BOOTSTRAP_ADMIN_EMAIL} (verified email) or an authorized /admins record.`
    );
  },

  async logout() {
    await signOut(auth);
    return { ok: true };
  },

  async getStocks(q?: string, sector?: string) {
    if (!cachedStocks || !cachedMeta) {
      try {
        const [stocksSnap, metaSnap] = await Promise.all([
          getDocs(query(collection(db, 'stocks'), limit(100))),
          getDoc(doc(db, 'config', 'market_meta')),
        ]);

        if (stocksSnap.empty) {
          cachedStocks = buildSeedStocks();
        } else {
          cachedStocks = stocksSnap.docs
            .map((d) => mapStockDoc(d.data() as Record<string, unknown>))
            .sort((a, b) => a.symbol.localeCompare(b.symbol));
        }

        if (metaSnap.exists()) {
          const md = metaSnap.data() as Record<string, unknown>;
          cachedMeta = defaultMarketMeta({
            volatilityLevel:
              md.volatilityLevel === 'Low' || md.volatilityLevel === 'High'
                ? md.volatilityLevel
                : 'Normal',
            simulationTickCount: Math.round(Number(md.simulationTickCount ?? 0)),
            lastRefreshedAt: toIso(md.lastRefreshedAt),
          });
        } else {
          cachedMeta = defaultMarketMeta();
        }
      } catch (err) {
        console.warn('Falling back to local seed market feed:', err);
        cachedStocks = buildSeedStocks();
        cachedMeta = defaultMarketMeta();
      }
    }

    const queryLower = (q ?? '').trim().toLowerCase();
    const filtered = cachedStocks.filter((s) => {
      if (sector && sector !== 'All' && s.sector !== sector) return false;
      if (queryLower) {
        return (
          s.symbol.toLowerCase().includes(queryLower) ||
          s.companyName.toLowerCase().includes(queryLower) ||
          s.sector.toLowerCase().includes(queryLower)
        );
      }
      return true;
    });

    return {
      stocks: filtered,
      sectors: extractSectors(cachedStocks),
      meta: cachedMeta,
    };
  },

  async getStock(symbol: string) {
    const clean = sanitizeSymbol(symbol);
    const all = await firebaseStore.getStocks();
    const found = all.stocks.find((s) => s.symbol === clean);
    if (!found) {
      throw new ApiError(404, `Stock "${clean}" not found.`);
    }
    return { stock: found, meta: all.meta };
  },

  async adminSeedStocks() {
    const fbUser = requireSignedInUser();
    const isAdmin = await resolveIsAdmin(fbUser);
    if (!isAdmin) {
      throw new ApiError(403, 'Administrator access required to seed global market quotes.');
    }
    const seed = buildSeedStocks();
    const batch = writeBatch(db);
    for (const s of seed) {
      batch.set(doc(db, 'stocks', s.symbol), stockToFirestorePayload(s));
    }
    batch.set(doc(db, 'config', 'market_meta'), {
      configKey: 'market_meta',
      volatilityLevel: 'Normal',
      simulationTickCount: 0,
      lastRefreshedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'stocks');
    }
    cachedStocks = seed;
    cachedMeta = defaultMarketMeta({ lastRefreshedAt: new Date().toISOString() });
    return { stocks: seed, meta: cachedMeta };
  },

  async tickMarket(volatility?: 'Low' | 'Normal' | 'High') {
    const current = await firebaseStore.getStocks();
    const vol = volatility ?? current.meta.volatilityLevel ?? 'Normal';
    const updatedStocks = current.stocks.map((s) => applyTickToStock(s, vol));
    const nextTick = (current.meta.simulationTickCount ?? 0) + 1;
    const nextMeta: MarketMeta = defaultMarketMeta({
      volatilityLevel: vol,
      simulationTickCount: nextTick,
      lastRefreshedAt: new Date().toISOString(),
    });

    // Persist global ticks when signed in as verified Admin; otherwise simulate locally in session
    const fbUser = auth.currentUser;
    if (fbUser && (await resolveIsAdmin(fbUser))) {
      const batch = writeBatch(db);
      for (const s of updatedStocks) {
        batch.set(doc(db, 'stocks', s.symbol), stockToFirestorePayload(s));
      }
      batch.set(doc(db, 'config', 'market_meta'), {
        configKey: 'market_meta',
        volatilityLevel: vol,
        simulationTickCount: nextTick,
        lastRefreshedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'stocks');
      }
    }

    cachedStocks = updatedStocks;
    cachedMeta = nextMeta;
    return { stocks: updatedStocks, meta: nextMeta };
  },

  async getPortfolio() {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    try {
      const [walletSnap, holdingsSnap, stocksRes] = await Promise.all([
        getDoc(doc(db, 'wallets', uid)),
        getDocs(query(collection(db, 'users', uid, 'holdings'), limit(200))),
        firebaseStore.getStocks(),
      ]);
      const wallet = walletSnap.exists()
        ? mapWalletDoc(walletSnap.data() as Record<string, unknown>)
        : (await ensureUserWorkspace(fbUser)).wallet;
      const rawHoldings = holdingsSnap.docs.map((d) => mapHoldingDoc(d.data() as Record<string, unknown>));
      const payload = buildPortfolioPayload(wallet, rawHoldings, stocksRes.stocks);
      return { ...payload, marketMeta: stocksRes.meta };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.GET, `wallets/${uid}`);
    }
  },

  async resetWallet() {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    try {
      const [walletSnap, holdingsSnap, stocksRes] = await Promise.all([
        getDoc(doc(db, 'wallets', uid)),
        getDocs(collection(db, 'users', uid, 'holdings')),
        firebaseStore.getStocks(),
      ]);
      const prevOrders = walletSnap.exists() ? Math.round(Number(walletSnap.data().ordersCount ?? 0)) : 0;
      const batch = writeBatch(db);
      for (const hDoc of holdingsSnap.docs) {
        batch.delete(hDoc.ref);
      }
      const txId = makeTxId();
      const idemKey = sanitizeId(`reset-${txId}`, 'rst');
      batch.update(doc(db, 'wallets', uid), {
        balance: INITIAL_VIRTUAL_BALANCE,
        initialBalance: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        holdingsCount: 0,
        ordersCount: prevOrders + 1,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', uid, 'transactions', txId), {
        id: txId,
        userId: uid,
        userEmail: email,
        idempotencyKey: idemKey,
        type: 'RESET',
        symbol: 'WALLET',
        companyName: 'Virtual Wallet Reset',
        quantity: 1,
        price: INITIAL_VIRTUAL_BALANCE,
        totalAmount: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        balanceAfter: INITIAL_VIRTUAL_BALANCE,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', uid, 'idempotency', idemKey), {
        userId: uid,
        idempotencyKey: idemKey,
        txId,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      const freshWallet: WalletRecord = {
        userId: uid,
        balance: INITIAL_VIRTUAL_BALANCE,
        initialBalance: INITIAL_VIRTUAL_BALANCE,
        realizedPnL: 0,
        updatedAt: new Date().toISOString(),
      };
      return buildPortfolioPayload(freshWallet, [], stocksRes.stocks);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `wallets/${uid}`);
    }
  },

  async depositFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    const check = validateDepositAmount(Number(payload.amount));
    if (!check.valid) throw new ApiError(400, check.error || 'Invalid deposit amount.');
    const idemKey = sanitizeId(payload.idempotencyKey, 'dep');
    const walletRef = doc(db, 'wallets', uid);
    const idemRef = doc(db, 'users', uid, 'idempotency', idemKey);
    const noteText = (payload.note ?? '').trim().slice(0, 60);
    const companyName = noteText ? `Virtual Deposit — ${noteText}`.slice(0, 120) : 'Virtual Wallet Deposit';

    let txRecord: TransactionRecord | null = null;
    let duplicate = false;

    try {
      await runTransaction(db, async (tx) => {
        const [idemSnap, walletSnap] = await Promise.all([tx.get(idemRef), tx.get(walletRef)]);
        if (idemSnap.exists()) {
          duplicate = true;
          const prevTxId = String(idemSnap.data().txId);
          const prevTxSnap = await tx.get(doc(db, 'users', uid, 'transactions', prevTxId));
          if (prevTxSnap.exists()) {
            txRecord = mapTransactionDoc(prevTxSnap.data() as Record<string, unknown>);
          }
          return;
        }
        if (!walletSnap.exists()) throw new ApiError(404, 'Wallet not found. Please reload and try again.');

        const w = mapWalletDoc(walletSnap.data() as Record<string, unknown>);
        const nextBalance = roundCurrency(w.balance + check.totalAmount);
        const nextInitial = roundCurrency(w.initialBalance + check.totalAmount);
        if (nextBalance > 100000000 || nextInitial > 100000000) {
          throw new ApiError(400, 'Wallet balance limit (₹10,00,00,000) exceeded.');
        }

        const txId = makeTxId();
        tx.update(walletRef, {
          balance: nextBalance,
          initialBalance: nextInitial,
          ordersCount: w.ordersCount + 1,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'users', uid, 'transactions', txId), {
          id: txId,
          userId: uid,
          userEmail: email,
          idempotencyKey: idemKey,
          type: 'DEPOSIT',
          symbol: 'WALLET',
          companyName,
          quantity: 1,
          price: check.totalAmount,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: serverTimestamp(),
        });
        tx.set(idemRef, {
          userId: uid,
          idempotencyKey: idemKey,
          txId,
          createdAt: serverTimestamp(),
        });

        txRecord = {
          id: txId,
          userId: uid,
          idempotencyKey: idemKey,
          type: 'DEPOSIT',
          symbol: 'WALLET',
          companyName,
          quantity: 1,
          price: check.totalAmount,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: new Date().toISOString(),
        };
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `wallets/${uid}`);
    }

    const portfolio = await firebaseStore.getPortfolio();
    return {
      transaction: txRecord!,
      wallet: portfolio.wallet,
      duplicate,
      portfolio: {
        wallet: portfolio.wallet,
        holdings: portfolio.holdings,
        summary: portfolio.summary,
      },
    };
  },

  async withdrawFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    const idemKey = sanitizeId(payload.idempotencyKey, 'wdr');
    const walletRef = doc(db, 'wallets', uid);
    const idemRef = doc(db, 'users', uid, 'idempotency', idemKey);
    const noteText = (payload.note ?? '').trim().slice(0, 60);
    const companyName = noteText ? `Virtual Withdrawal — ${noteText}`.slice(0, 120) : 'Virtual Wallet Withdrawal';

    let txRecord: TransactionRecord | null = null;
    let duplicate = false;

    try {
      await runTransaction(db, async (tx) => {
        const [idemSnap, walletSnap] = await Promise.all([tx.get(idemRef), tx.get(walletRef)]);
        if (idemSnap.exists()) {
          duplicate = true;
          const prevTxId = String(idemSnap.data().txId);
          const prevTxSnap = await tx.get(doc(db, 'users', uid, 'transactions', prevTxId));
          if (prevTxSnap.exists()) {
            txRecord = mapTransactionDoc(prevTxSnap.data() as Record<string, unknown>);
          }
          return;
        }
        if (!walletSnap.exists()) throw new ApiError(404, 'Wallet not found. Please reload and try again.');

        const w = mapWalletDoc(walletSnap.data() as Record<string, unknown>);
        const check = validateWithdrawAmount(w.balance, Number(payload.amount));
        if (!check.valid) throw new ApiError(400, check.error || 'Invalid withdrawal amount.');

        const nextBalance = roundCurrency(w.balance - check.totalAmount);
        const nextInitial = Math.max(0, roundCurrency(w.initialBalance - check.totalAmount));
        const txId = makeTxId();

        tx.update(walletRef, {
          balance: nextBalance,
          initialBalance: nextInitial,
          ordersCount: w.ordersCount + 1,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'users', uid, 'transactions', txId), {
          id: txId,
          userId: uid,
          userEmail: email,
          idempotencyKey: idemKey,
          type: 'WITHDRAW',
          symbol: 'WALLET',
          companyName,
          quantity: 1,
          price: check.totalAmount,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: serverTimestamp(),
        });
        tx.set(idemRef, {
          userId: uid,
          idempotencyKey: idemKey,
          txId,
          createdAt: serverTimestamp(),
        });

        txRecord = {
          id: txId,
          userId: uid,
          idempotencyKey: idemKey,
          type: 'WITHDRAW',
          symbol: 'WALLET',
          companyName,
          quantity: 1,
          price: check.totalAmount,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: new Date().toISOString(),
        };
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `wallets/${uid}`);
    }

    const portfolio = await firebaseStore.getPortfolio();
    return {
      transaction: txRecord!,
      wallet: portfolio.wallet,
      duplicate,
      portfolio: {
        wallet: portfolio.wallet,
        holdings: portfolio.holdings,
        summary: portfolio.summary,
      },
    };
  },

  async buyStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    const symbol = sanitizeSymbol(payload.symbol);
    const qty = Number(payload.quantity);
    const idemKey = sanitizeId(payload.idempotencyKey, 'buy');

    const stockInfo = (await firebaseStore.getStock(symbol)).stock;
    const walletRef = doc(db, 'wallets', uid);
    const holdingRef = doc(db, 'users', uid, 'holdings', symbol);
    const idemRef = doc(db, 'users', uid, 'idempotency', idemKey);

    let txRecord: TransactionRecord | null = null;
    let duplicate = false;

    try {
      await runTransaction(db, async (tx) => {
        const [idemSnap, walletSnap, holdingSnap] = await Promise.all([
          tx.get(idemRef),
          tx.get(walletRef),
          tx.get(holdingRef),
        ]);
        if (idemSnap.exists()) {
          duplicate = true;
          const prevTxId = String(idemSnap.data().txId);
          const prevTxSnap = await tx.get(doc(db, 'users', uid, 'transactions', prevTxId));
          if (prevTxSnap.exists()) {
            txRecord = mapTransactionDoc(prevTxSnap.data() as Record<string, unknown>);
          }
          return;
        }
        if (!walletSnap.exists()) throw new ApiError(404, 'Wallet not found.');

        const w = mapWalletDoc(walletSnap.data() as Record<string, unknown>);
        const unitPrice = stockInfo.currentPrice;
        const check = validateBuyOrder(w.balance, unitPrice, qty);
        if (!check.valid) throw new ApiError(400, check.error || 'Invalid buy order.');

        const existingHolding = holdingSnap.exists()
          ? mapHoldingDoc(holdingSnap.data() as Record<string, unknown>)
          : null;
        const nextQty = (existingHolding?.quantity ?? 0) + qty;
        const nextAvg = calculateWeightedAverageCost(
          existingHolding?.quantity ?? 0,
          existingHolding?.averageBuyPrice ?? 0,
          qty,
          unitPrice
        );
        const nextInvested = roundCurrency(nextQty * nextAvg);
        const nextBalance = roundCurrency(w.balance - check.totalAmount);
        const nextHoldingsCount = existingHolding ? w.holdingsCount : w.holdingsCount + 1;
        const txId = makeTxId();

        tx.update(walletRef, {
          balance: nextBalance,
          holdingsCount: nextHoldingsCount,
          ordersCount: w.ordersCount + 1,
          updatedAt: serverTimestamp(),
        });

        if (existingHolding) {
          tx.update(holdingRef, {
            quantity: nextQty,
            averageBuyPrice: nextAvg,
            totalInvested: nextInvested,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(holdingRef, {
            userId: uid,
            symbol,
            quantity: nextQty,
            averageBuyPrice: nextAvg,
            totalInvested: nextInvested,
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, 'users', uid, 'transactions', txId), {
          id: txId,
          userId: uid,
          userEmail: email,
          idempotencyKey: idemKey,
          type: 'BUY',
          symbol,
          companyName: stockInfo.companyName.slice(0, 120),
          quantity: qty,
          price: unitPrice,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: serverTimestamp(),
        });

        tx.set(idemRef, {
          userId: uid,
          idempotencyKey: idemKey,
          txId,
          createdAt: serverTimestamp(),
        });

        txRecord = {
          id: txId,
          userId: uid,
          idempotencyKey: idemKey,
          type: 'BUY',
          symbol,
          companyName: stockInfo.companyName,
          quantity: qty,
          price: unitPrice,
          totalAmount: check.totalAmount,
          realizedPnL: null,
          balanceAfter: nextBalance,
          createdAt: new Date().toISOString(),
        };
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/holdings/${symbol}`);
    }

    const portfolio = await firebaseStore.getPortfolio();
    return {
      transaction: txRecord!,
      wallet: portfolio.wallet,
      duplicate,
      portfolio: {
        wallet: portfolio.wallet,
        holdings: portfolio.holdings,
        summary: portfolio.summary,
      },
    };
  },

  async sellStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const email = (fbUser.email ?? `${uid}@stocker.local`).trim().toLowerCase();
    const symbol = sanitizeSymbol(payload.symbol);
    const qty = Number(payload.quantity);
    const idemKey = sanitizeId(payload.idempotencyKey, 'sell');

    const stockInfo = (await firebaseStore.getStock(symbol)).stock;
    const walletRef = doc(db, 'wallets', uid);
    const holdingRef = doc(db, 'users', uid, 'holdings', symbol);
    const idemRef = doc(db, 'users', uid, 'idempotency', idemKey);

    let txRecord: TransactionRecord | null = null;
    let duplicate = false;

    try {
      await runTransaction(db, async (tx) => {
        const [idemSnap, walletSnap, holdingSnap] = await Promise.all([
          tx.get(idemRef),
          tx.get(walletRef),
          tx.get(holdingRef),
        ]);
        if (idemSnap.exists()) {
          duplicate = true;
          const prevTxId = String(idemSnap.data().txId);
          const prevTxSnap = await tx.get(doc(db, 'users', uid, 'transactions', prevTxId));
          if (prevTxSnap.exists()) {
            txRecord = mapTransactionDoc(prevTxSnap.data() as Record<string, unknown>);
          }
          return;
        }
        if (!walletSnap.exists()) throw new ApiError(404, 'Wallet not found.');

        const w = mapWalletDoc(walletSnap.data() as Record<string, unknown>);
        const existingHolding = holdingSnap.exists()
          ? mapHoldingDoc(holdingSnap.data() as Record<string, unknown>)
          : null;
        const unitPrice = stockInfo.currentPrice;
        const check = validateSellOrder(existingHolding?.quantity ?? 0, unitPrice, qty);
        if (!check.valid || !existingHolding) {
          throw new ApiError(400, check.error || 'Invalid sell order.');
        }

        const pnl = calculateRealizedPnL(existingHolding.averageBuyPrice, unitPrice, qty);
        const remainingQty = existingHolding.quantity - qty;
        const nextBalance = roundCurrency(w.balance + check.totalAmount);
        const nextRealized = roundCurrency(w.realizedPnL + pnl);
        const nextHoldingsCount = remainingQty === 0 ? Math.max(0, w.holdingsCount - 1) : w.holdingsCount;
        const txId = makeTxId();

        tx.update(walletRef, {
          balance: nextBalance,
          realizedPnL: nextRealized,
          holdingsCount: nextHoldingsCount,
          ordersCount: w.ordersCount + 1,
          updatedAt: serverTimestamp(),
        });

        if (remainingQty === 0) {
          tx.delete(holdingRef);
        } else {
          tx.update(holdingRef, {
            quantity: remainingQty,
            averageBuyPrice: existingHolding.averageBuyPrice,
            totalInvested: roundCurrency(remainingQty * existingHolding.averageBuyPrice),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, 'users', uid, 'transactions', txId), {
          id: txId,
          userId: uid,
          userEmail: email,
          idempotencyKey: idemKey,
          type: 'SELL',
          symbol,
          companyName: stockInfo.companyName.slice(0, 120),
          quantity: qty,
          price: unitPrice,
          totalAmount: check.totalAmount,
          realizedPnL: pnl,
          balanceAfter: nextBalance,
          createdAt: serverTimestamp(),
        });

        tx.set(idemRef, {
          userId: uid,
          idempotencyKey: idemKey,
          txId,
          createdAt: serverTimestamp(),
        });

        txRecord = {
          id: txId,
          userId: uid,
          idempotencyKey: idemKey,
          type: 'SELL',
          symbol,
          companyName: stockInfo.companyName,
          quantity: qty,
          price: unitPrice,
          totalAmount: check.totalAmount,
          realizedPnL: pnl,
          balanceAfter: nextBalance,
          createdAt: new Date().toISOString(),
        };
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/holdings/${symbol}`);
    }

    const portfolio = await firebaseStore.getPortfolio();
    return {
      transaction: txRecord!,
      wallet: portfolio.wallet,
      duplicate,
      portfolio: {
        wallet: portfolio.wallet,
        holdings: portfolio.holdings,
        summary: portfolio.summary,
      },
    };
  },

  async getTransactions(type?: string, symbol?: string) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'transactions'), orderBy('createdAt', 'desc'), limit(200))
      );
      let rows = snap.docs.map((d) => mapTransactionDoc(d.data() as Record<string, unknown>));
      if (type && type !== 'ALL') {
        rows = rows.filter((r) => r.type === type);
      }
      if (symbol) {
        const cleanSym = sanitizeSymbol(symbol);
        rows = rows.filter((r) => r.symbol === cleanSym);
      }
      return { transactions: rows };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `users/${uid}/transactions`);
    }
  },

  async getWatchlist() {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    try {
      const [watchSnap, stocksRes] = await Promise.all([
        getDocs(query(collection(db, 'users', uid, 'watchlist'), limit(100))),
        firebaseStore.getStocks(),
      ]);
      const stockMap = new Map(stocksRes.stocks.map((s) => [s.symbol, s]));
      const items: Array<WatchlistItem & { stock: StockInfo }> = [];
      for (const d of watchSnap.docs) {
        const data = d.data() as Record<string, unknown>;
        const sym = String(data.symbol ?? d.id);
        const stock = stockMap.get(sym);
        if (stock) {
          items.push({
            userId: uid,
            symbol: sym,
            addedAt: toIso(data.addedAt),
            stock,
          });
        }
      }
      items.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
      return { items };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `users/${uid}/watchlist`);
    }
  },

  async addWatchlist(symbol: string) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const clean = sanitizeSymbol(symbol);
    try {
      await setDoc(doc(db, 'users', uid, 'watchlist', clean), {
        userId: uid,
        symbol: clean,
        addedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/watchlist/${clean}`);
    }
    return firebaseStore.getWatchlist();
  },

  async removeWatchlist(symbol: string) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const clean = sanitizeSymbol(symbol);
    try {
      await deleteDoc(doc(db, 'users', uid, 'watchlist', clean));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/watchlist/${clean}`);
    }
    return firebaseStore.getWatchlist();
  },

  async updateProfile(patch: {
    fullName?: string;
    riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
    emailAlerts?: boolean;
    priceAlerts?: boolean;
  }) {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.fullName !== undefined) {
      const cleanName = patch.fullName.trim().slice(0, 80);
      if (cleanName.length < 2) {
        throw new ApiError(400, 'Full name must be at least 2 characters long.');
      }
      updatePayload.fullName = cleanName;
    }
    if (patch.riskProfile !== undefined) updatePayload.riskProfile = patch.riskProfile;
    if (patch.emailAlerts !== undefined) updatePayload.emailAlerts = Boolean(patch.emailAlerts);
    if (patch.priceAlerts !== undefined) updatePayload.priceAlerts = Boolean(patch.priceAlerts);

    try {
      await updateDoc(doc(db, 'users', uid), updatePayload);
      if (typeof updatePayload.fullName === 'string') {
        await updateFirebaseProfile(fbUser, { displayName: updatePayload.fullName }).catch(() => {});
      }
      const fresh = await getDoc(doc(db, 'users', uid));
      const isAdmin = await resolveIsAdmin(fbUser);
      return {
        user: mapUserDoc(
          fresh.data() as Record<string, unknown>,
          isAdmin || fresh.data()?.role === 'ADMIN' ? 'ADMIN' : 'USER'
        ),
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    const fbUser = requireSignedInUser();
    const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
    if (!hasPasswordProvider || !fbUser.email) {
      throw new ApiError(
        400,
        'Your account uses Google Sign-In. Manage your password directly in your Google Account security settings.'
      );
    }
    if (!payload.currentPassword) {
      throw new ApiError(400, 'Please enter your current password.');
    }
    if (payload.newPassword.length < 8) {
      throw new ApiError(400, 'New password must be at least 8 characters long.');
    }
    try {
      const credential = EmailAuthProvider.credential(fbUser.email, payload.currentPassword);
      await reauthenticateWithCredential(fbUser, credential);
      await updatePassword(fbUser, payload.newPassword);
      return { ok: true };
    } catch (err) {
      throw getAuthErrorMessage(err);
    }
  },

  async submitFeedback(payload: {
    name: string;
    email: string;
    subject: string;
    category: FeedbackTicket['category'];
    message: string;
  }) {
    const name = payload.name.trim().slice(0, 80);
    const email = payload.email.trim().toLowerCase().slice(0, 120);
    const subject = payload.subject.trim().slice(0, 120);
    const message = payload.message.trim().slice(0, 2000);
    if (name.length < 2) throw new ApiError(400, 'Please enter your name (at least 2 characters).');
    if (!email.includes('@')) throw new ApiError(400, 'Please enter a valid email address.');
    if (subject.length < 3) throw new ApiError(400, 'Please enter a brief subject.');
    if (message.length < 10) throw new ApiError(400, 'Please provide at least 10 characters in your message.');

    const id = makeTicketId();
    const userId = auth.currentUser?.uid ?? null;
    try {
      await setDoc(doc(db, 'tickets', id), {
        id,
        userId,
        name,
        email,
        subject,
        category: payload.category,
        message,
        status: 'Open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `tickets/${id}`);
    }

    return {
      ticket: {
        id,
        userId,
        name,
        email,
        subject,
        category: payload.category,
        message,
        status: 'Open' as const,
        createdAt: new Date().toISOString(),
      },
    };
  },

  async getMyTickets() {
    const fbUser = requireSignedInUser();
    const uid = fbUser.uid;
    try {
      const snap = await getDocs(
        query(collection(db, 'tickets'), where('userId', '==', uid), limit(50))
      );
      const tickets = snap.docs
        .map((d) => mapTicketDoc(d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { tickets };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'tickets');
    }
  },

  async getAdminOverview(): Promise<AdminOverview> {
    const fbUser = requireSignedInUser();
    const isAdmin = await resolveIsAdmin(fbUser);
    if (!isAdmin) {
      throw new ApiError(403, `Administrator access required (${BOOTSTRAP_ADMIN_EMAIL} verified account).`);
    }

    try {
      const [usersSnap, walletsSnap, ticketsSnap, stocksRes] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(200))),
        getDocs(query(collection(db, 'wallets'), limit(200))),
        getDocs(query(collection(db, 'tickets'), limit(200))),
        firebaseStore.getStocks(),
      ]);

      const walletMap = new Map<string, ReturnType<typeof mapWalletDoc>>();
      for (const d of walletsSnap.docs) {
        const w = mapWalletDoc(d.data() as Record<string, unknown>);
        walletMap.set(w.userId, w);
      }

      const users = usersSnap.docs
        .map((d) => {
          const u = mapUserDoc(d.data() as Record<string, unknown>);
          const w = walletMap.get(u.id);
          return {
            id: u.id,
            email: u.email,
            fullName: u.fullName,
            role: u.role,
            balance: w?.balance ?? INITIAL_VIRTUAL_BALANCE,
            realizedPnL: w?.realizedPnL ?? 0,
            holdingsCount: w?.holdingsCount ?? 0,
            ordersCount: w?.ordersCount ?? 0,
            createdAt: u.createdAt,
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const tickets = ticketsSnap.docs
        .map((d) => mapTicketDoc(d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      // Fetch recent transactions from up to 15 active users (avoids requiring collectionGroup composite index)
      const activeUsers = users.filter((u) => u.ordersCount > 0).slice(0, 15);
      const txSnapshots = await Promise.all(
        activeUsers.map((u) =>
          getDocs(
            query(collection(db, 'users', u.id, 'transactions'), orderBy('createdAt', 'desc'), limit(10))
          ).catch(() => null)
        )
      );

      const recentTransactions: Array<TransactionRecord & { userEmail: string }> = [];
      for (const snap of txSnapshots) {
        if (!snap) continue;
        for (const d of snap.docs) {
          recentTransactions.push(mapTransactionDoc(d.data() as Record<string, unknown>));
        }
      }
      recentTransactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const totalOrders = users.reduce((acc, u) => acc + u.ordersCount, 0);
      const totalTradeVolume = roundCurrency(
        recentTransactions
          .filter((tx) => tx.type === 'BUY' || tx.type === 'SELL')
          .reduce((acc, tx) => acc + tx.totalAmount, 0)
      );
      const openTickets = tickets.filter((t) => t.status === 'Open').length;

      return {
        totalUsers: users.length,
        totalOrders,
        totalTradeVolume,
        openTickets,
        totalStocks: stocksRes.stocks.length,
        marketMeta: stocksRes.meta,
        users,
        tickets,
        recentTransactions: recentTransactions.slice(0, 30),
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  },

  async adminSetPrice(symbol: string, price: number) {
    const fbUser = requireSignedInUser();
    const isAdmin = await resolveIsAdmin(fbUser);
    if (!isAdmin) throw new ApiError(403, 'Administrator access required.');

    const clean = sanitizeSymbol(symbol);
    const num = roundCurrency(Number(price));
    if (!Number.isFinite(num) || num <= 0) {
      throw new ApiError(400, 'Enter a valid positive INR price.');
    }

    const current = await firebaseStore.getStocks();
    const existing = current.stocks.find((s) => s.symbol === clean);
    if (!existing) throw new ApiError(404, `Stock "${clean}" not found.`);

    const today = new Date().toISOString().slice(0, 10);
    const nextHistory = [...existing.history];
    if (nextHistory.length > 0 && nextHistory[nextHistory.length - 1].date === today) {
      nextHistory[nextHistory.length - 1] = {
        ...nextHistory[nextHistory.length - 1],
        price: num,
      };
    } else {
      nextHistory.push({ date: today, price: num, volume: existing.volume });
    }

    const updated: StockInfo = {
      ...existing,
      currentPrice: num,
      dayHigh: roundCurrency(Math.max(existing.dayHigh, num)),
      dayLow: roundCurrency(Math.max(1, Math.min(existing.dayLow, num))),
      week52High: roundCurrency(Math.max(existing.week52High, num)),
      week52Low: roundCurrency(Math.max(1, Math.min(existing.week52Low, num))),
      history: nextHistory.slice(-365),
      updatedAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'stocks', clean), stockToFirestorePayload(updated));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `stocks/${clean}`);
    }

    cachedStocks = current.stocks.map((s) => (s.symbol === clean ? updated : s));
    return { stock: updated };
  },

  async adminUpdateTicket(id: string, status: FeedbackTicket['status']) {
    const fbUser = requireSignedInUser();
    const isAdmin = await resolveIsAdmin(fbUser);
    if (!isAdmin) throw new ApiError(403, 'Administrator access required.');

    const ticketRef = doc(db, 'tickets', id);
    try {
      await updateDoc(ticketRef, { status, updatedAt: serverTimestamp() });
      const fresh = await getDoc(ticketRef);
      return { ticket: mapTicketDoc(fresh.data() as Record<string, unknown>) };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tickets/${id}`);
    }
  },
};

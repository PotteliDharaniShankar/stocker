import { ApiError, firebaseStore } from './firebaseStore';

export { ApiError };

// Retained as a compatibility no-op: Firebase Auth manages ID tokens internally.
export function setAuthToken(_token: string | null): void {}

export const api = {
  authMe() {
    return firebaseStore.authMe();
  },

  register(payload: { fullName: string; email: string; password: string }) {
    return firebaseStore.register(payload);
  },

  login(payload: { email: string; password: string }) {
    return firebaseStore.login(payload);
  },

  loginWithGoogle() {
    return firebaseStore.loginWithGoogle();
  },

  resetPassword(email: string) {
    return firebaseStore.resetPassword(email);
  },

  claimFirstAdmin(_payload: { fullName: string; email: string; password: string }) {
    return firebaseStore.claimFirstAdmin();
  },

  logout() {
    return firebaseStore.logout();
  },

  getStocks(q?: string, sector?: string) {
    return firebaseStore.getStocks(q, sector);
  },

  getStock(symbol: string) {
    return firebaseStore.getStock(symbol);
  },

  tickMarket(volatility?: 'Low' | 'Normal' | 'High') {
    return firebaseStore.tickMarket(volatility);
  },

  adminSeedStocks() {
    return firebaseStore.adminSeedStocks();
  },

  getPortfolio() {
    return firebaseStore.getPortfolio();
  },

  resetWallet() {
    return firebaseStore.resetWallet();
  },

  depositFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    return firebaseStore.depositFunds(payload);
  },

  withdrawFunds(payload: { amount: number; note?: string; idempotencyKey: string }) {
    return firebaseStore.withdrawFunds(payload);
  },

  buyStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    return firebaseStore.buyStock(payload);
  },

  sellStock(payload: { symbol: string; quantity: number; idempotencyKey: string }) {
    return firebaseStore.sellStock(payload);
  },

  getTransactions(type?: string, symbol?: string) {
    return firebaseStore.getTransactions(type, symbol);
  },

  getWatchlist() {
    return firebaseStore.getWatchlist();
  },

  addWatchlist(symbol: string) {
    return firebaseStore.addWatchlist(symbol);
  },

  removeWatchlist(symbol: string) {
    return firebaseStore.removeWatchlist(symbol);
  },

  updateProfile(patch: {
    fullName?: string;
    riskProfile?: 'Conservative' | 'Balanced' | 'Growth';
    emailAlerts?: boolean;
    priceAlerts?: boolean;
  }) {
    return firebaseStore.updateProfile(patch);
  },

  changePassword(payload: { currentPassword: string; newPassword: string }) {
    return firebaseStore.changePassword(payload);
  },

  submitFeedback(payload: {
    name: string;
    email: string;
    subject: string;
    category: 'Support' | 'Bug Report' | 'Feature Request' | 'Academic Inquiry';
    message: string;
  }) {
    return firebaseStore.submitFeedback(payload);
  },

  getMyTickets() {
    return firebaseStore.getMyTickets();
  },

  getAdminOverview() {
    return firebaseStore.getAdminOverview();
  },

  adminSetPrice(symbol: string, price: number) {
    return firebaseStore.adminSetPrice(symbol, price);
  },

  adminUpdateTicket(id: string, status: 'Open' | 'In Review' | 'Resolved') {
    return firebaseStore.adminUpdateTicket(id, status);
  },
};

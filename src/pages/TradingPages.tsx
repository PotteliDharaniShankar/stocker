import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import type {
  AppPage,
  EnrichedHolding,
  StockInfo,
  TransactionRecord,
  WalletRecord,
} from '../lib/types';
import {
  calculateRealizedPnL,
  formatINR,
  formatSignedINR,
  validateBuyOrder,
  validateSellOrder,
} from '../lib/tradingMath';
import { api, ApiError } from '../lib/api';
import { ConfirmTradeModal } from '../components/ConfirmTradeModal';

interface BuyStocksPageProps {
  stocks: StockInfo[];
  initialSymbol?: string;
  wallet: WalletRecord | null;
  holdings: EnrichedHolding[];
  onTradeComplete: () => Promise<void>;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function BuyStocksPage({
  stocks,
  initialSymbol,
  wallet,
  holdings,
  onTradeComplete,
  onNavigate,
}: BuyStocksPageProps) {
  const [symbol, setSymbol] = useState(initialSymbol || stocks[0]?.symbol || 'TCS');
  const [quantityInput, setQuantityInput] = useState('1');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TransactionRecord | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (initialSymbol) setSymbol(initialSymbol);
  }, [initialSymbol]);

  const selectedStock = stocks.find((s) => s.symbol === symbol) ?? stocks[0];
  const existingHolding = holdings.find((h) => h.symbol === selectedStock?.symbol);
  const qty = Number(quantityInput);
  const available = wallet?.balance ?? 0;

  const validation = selectedStock
    ? validateBuyOrder(available, selectedStock.currentPrice, qty)
    : { valid: false, error: 'Select a stock.', totalAmount: 0 };

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setReceipt(null);
    if (!validation.valid) {
      setError(validation.error ?? 'Invalid order parameters.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmBuy = async () => {
    if (!selectedStock) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.buyStock({
        symbol: selectedStock.symbol,
        quantity: qty,
        idempotencyKey,
      });
      setReceipt(res.transaction);
      setIdempotencyKey(crypto.randomUUID());
      setQuantityInput('1');
      await onTradeComplete();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Order execution failed.');
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
    }
  };

  if (!selectedStock) {
    return (
      <div className="surface-panel rounded-xl p-10 text-center text-sm text-slate-400">
        Loading available stocks...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="surface-panel rounded-xl p-6 lg:col-span-7">
        <p className="text-xs font-medium text-blue-400">Virtual Purchase</p>
        <h2 className="mt-1 font-display text-2xl font-bold text-white">Buy Stocks</h2>
        <p className="mt-1 text-sm text-slate-400">
          Use your virtual wallet balance to purchase NSE equity shares at simulated market prices.
        </p>

        {error && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {receipt && (
          <div className="mt-5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200" role="status">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div className="flex-1">
                <p className="font-semibold text-white">Order executed: {receipt.id}</p>
                <p className="mt-1 text-xs text-emerald-200/90">
                  Bought {receipt.quantity} shares of {receipt.symbol} at {formatINR(receipt.price)} (
                  Total {formatINR(receipt.totalAmount)}). New balance: {formatINR(receipt.balanceAfter)}.
                </p>
                <div className="mt-3 flex gap-4 text-xs font-medium">
                  <button type="button" onClick={() => onNavigate('portfolio')} className="text-white underline hover:text-emerald-200">
                    View Portfolio
                  </button>
                  <button type="button" onClick={() => onNavigate('transactions')} className="text-white underline hover:text-emerald-200">
                    View History
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleOpenConfirm} className="mt-6 space-y-5" noValidate>
          <div>
            <label htmlFor="buy-stock-select" className="block text-xs font-medium text-slate-300">
              Select Stock
            </label>
            <select
              id="buy-stock-select"
              value={selectedStock.symbol}
              onChange={(e) => {
                setSymbol(e.target.value);
                setError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {stocks.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.symbol} — {s.companyName} ({formatINR(s.currentPrice)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="buy-quantity" className="block text-xs font-medium text-slate-300">
              Quantity (whole shares)
            </label>
            <input
              id="buy-quantity"
              type="number"
              min={1}
              step={1}
              required
              value={quantityInput}
              onChange={(e) => {
                setQuantityInput(e.target.value);
                setError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2.5 font-mono tabular-nums text-sm text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {[1, 5, 10, 25].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuantityInput(String(preset))}
                  className="rounded-md border border-slate-700 bg-[#0B1325] px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  {preset} shares
                </button>
              ))}
              {selectedStock.currentPrice > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const max = Math.floor(available / selectedStock.currentPrice);
                    setQuantityInput(String(Math.max(1, max)));
                  }}
                  className="rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-500/20"
                >
                  Max affordable
                </button>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={!validation.valid}
            className="electric-gradient w-full rounded-lg px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Review Buy Order
          </button>
        </form>
      </div>

      {/* Summary Panel */}
      <div className="surface-panel rounded-xl p-6 lg:col-span-5">
        <h3 className="text-base font-semibold text-white">Order Summary</h3>
        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-400">Stock</dt>
            <dd className="font-mono font-semibold text-white">{selectedStock.symbol}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Current Price</dt>
            <dd className="font-mono tabular-nums text-white">
              {formatINR(selectedStock.currentPrice)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Available Wallet Balance</dt>
            <dd className="font-mono tabular-nums text-slate-200">{formatINR(available)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Currently Owned</dt>
            <dd className="font-mono tabular-nums text-slate-200">
              {existingHolding?.quantity ?? 0} shares
            </dd>
          </div>
          <div className="flex justify-between border-t border-slate-700/60 pt-3">
            <dt className="font-medium text-slate-200">Estimated Cost</dt>
            <dd className="font-mono tabular-nums text-lg font-semibold text-white">
              {formatINR(Number.isInteger(qty) && qty > 0 ? qty * selectedStock.currentPrice : 0)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Remaining Balance</dt>
            <dd
              className={`font-mono tabular-nums font-medium ${
                validation.valid ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {formatINR(
                available - (Number.isInteger(qty) && qty > 0 ? qty * selectedStock.currentPrice : 0)
              )}
            </dd>
          </div>
        </dl>

        {!validation.valid && qty > 0 && (
          <p className="mt-4 text-xs text-red-400">{validation.error}</p>
        )}

        <p className="mt-6 border-t border-slate-800 pt-4 text-xs text-slate-500">
          Orders are validated exclusively on the server using the latest recorded simulated quote.
          An idempotency key prevents duplicate orders on double-click or network retry.
        </p>
      </div>

      <ConfirmTradeModal
        open={confirmOpen}
        side="BUY"
        symbol={selectedStock.symbol}
        companyName={selectedStock.companyName}
        quantity={qty}
        unitPrice={selectedStock.currentPrice}
        totalAmount={validation.totalAmount}
        walletBalance={available}
        submitting={submitting}
        onConfirm={handleConfirmBuy}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

interface SellStocksPageProps {
  initialSymbol?: string;
  wallet: WalletRecord | null;
  holdings: EnrichedHolding[];
  onTradeComplete: () => Promise<void>;
  onNavigate: (page: AppPage, symbol?: string) => void;
}

export function SellStocksPage({
  initialSymbol,
  wallet,
  holdings,
  onTradeComplete,
  onNavigate,
}: SellStocksPageProps) {
  const [symbol, setSymbol] = useState(initialSymbol || holdings[0]?.symbol || '');
  const [quantityInput, setQuantityInput] = useState('1');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TransactionRecord | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (initialSymbol && holdings.some((h) => h.symbol === initialSymbol)) {
      setSymbol(initialSymbol);
    } else if (!holdings.some((h) => h.symbol === symbol) && holdings[0]) {
      setSymbol(holdings[0].symbol);
    }
  }, [initialSymbol, holdings, symbol]);

  const selectedHolding = holdings.find((h) => h.symbol === symbol) ?? null;
  const qty = Number(quantityInput);
  const available = wallet?.balance ?? 0;

  const validation = selectedHolding
    ? validateSellOrder(selectedHolding.quantity, selectedHolding.currentPrice, qty)
    : { valid: false, error: 'You do not own any shares to sell.', totalAmount: 0 };

  const estimatedRealized =
    selectedHolding && Number.isInteger(qty) && qty > 0
      ? calculateRealizedPnL(selectedHolding.averageBuyPrice, selectedHolding.currentPrice, qty)
      : 0;

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setReceipt(null);
    if (!validation.valid) {
      setError(validation.error ?? 'Invalid sell order.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSell = async () => {
    if (!selectedHolding) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.sellStock({
        symbol: selectedHolding.symbol,
        quantity: qty,
        idempotencyKey,
      });
      setReceipt(res.transaction);
      setIdempotencyKey(crypto.randomUUID());
      setQuantityInput('1');
      await onTradeComplete();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sell order execution failed.');
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
    }
  };

  if (holdings.length === 0) {
    return (
      <div className="surface-panel rounded-xl p-12 text-center">
        <h2 className="font-display text-xl font-bold text-white">No stocks available to sell</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
          You can only sell stocks currently owned in your virtual portfolio. Buy your first equity
          position to start managing exits and realized profit/loss.
        </p>
        {receipt && (
          <div className="mx-auto mt-5 max-w-md rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            Last order {receipt.id}: Sold {receipt.quantity} {receipt.symbol} for{' '}
            {formatINR(receipt.totalAmount)} (Realized P&amp;L{' '}
            {formatSignedINR(receipt.realizedPnL ?? 0)}).
          </div>
        )}
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('buy')}
            className="electric-gradient rounded-lg px-5 py-2.5 text-sm font-semibold text-white"
          >
            Buy Stocks
          </button>
          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            View History
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="surface-panel rounded-xl p-6 lg:col-span-7">
        <p className="text-xs font-medium text-amber-400">Virtual Exit Order</p>
        <h2 className="mt-1 font-display text-2xl font-bold text-white">Sell Stocks</h2>
        <p className="mt-1 text-sm text-slate-400">
          Sell owned shares back into your virtual wallet. Realized P&amp;L updates automatically.
        </p>

        {error && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {receipt && (
          <div className="mt-5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200" role="status">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <p className="font-semibold text-white">Sell order executed: {receipt.id}</p>
                <p className="mt-1 text-xs">
                  Sold {receipt.quantity} shares of {receipt.symbol} at {formatINR(receipt.price)} (
                  Proceeds {formatINR(receipt.totalAmount)}, Realized P&amp;L{' '}
                  {formatSignedINR(receipt.realizedPnL ?? 0)}).
                </p>
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleOpenConfirm} className="mt-6 space-y-5" noValidate>
          <div>
            <label htmlFor="sell-stock-select" className="block text-xs font-medium text-slate-300">
              Owned Holding
            </label>
            <select
              id="sell-stock-select"
              value={selectedHolding?.symbol ?? ''}
              onChange={(e) => {
                setSymbol(e.target.value);
                setError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {holdings.map((h) => (
                <option key={h.symbol} value={h.symbol}>
                  {h.symbol} — {h.quantity} owned @ {formatINR(h.averageBuyPrice)} avg (LTP{' '}
                  {formatINR(h.currentPrice)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sell-quantity" className="block text-xs font-medium text-slate-300">
              Quantity to Sell (max {selectedHolding?.quantity ?? 0})
            </label>
            <input
              id="sell-quantity"
              type="number"
              min={1}
              max={selectedHolding?.quantity ?? 1}
              step={1}
              required
              value={quantityInput}
              onChange={(e) => {
                setQuantityInput(e.target.value);
                setError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2.5 font-mono tabular-nums text-sm text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {selectedHolding && (
              <div className="mt-2 flex flex-wrap gap-2">
                {[0.25, 0.5, 1].map((frac) => {
                  const count = Math.max(1, Math.floor(selectedHolding.quantity * frac));
                  return (
                    <button
                      key={frac}
                      type="button"
                      onClick={() => setQuantityInput(String(count))}
                      className="rounded-md border border-slate-700 bg-[#0B1325] px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      {frac === 1 ? `Sell all (${selectedHolding.quantity})` : `${frac * 100}% (${count})`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={!validation.valid}
            className="w-full rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Review Sell Order
          </button>
        </form>
      </div>

      {selectedHolding && (
        <div className="surface-panel rounded-xl p-6 lg:col-span-5">
          <h3 className="text-base font-semibold text-white">Exit Summary</h3>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-400">Holding</dt>
              <dd className="font-mono font-semibold text-white">{selectedHolding.symbol}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Average Buy Price</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {formatINR(selectedHolding.averageBuyPrice)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Current Market Price</dt>
              <dd className="font-mono tabular-nums text-white">
                {formatINR(selectedHolding.currentPrice)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Owned Quantity</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {selectedHolding.quantity} shares
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-700/60 pt-3">
              <dt className="font-medium text-slate-200">Estimated Proceeds</dt>
              <dd className="font-mono tabular-nums text-lg font-semibold text-white">
                {formatINR(
                  Number.isInteger(qty) && qty > 0 ? qty * selectedHolding.currentPrice : 0
                )}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Est. Realized P&amp;L</dt>
              <dd
                className={`font-mono tabular-nums font-medium ${
                  estimatedRealized >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedINR(estimatedRealized)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {selectedHolding && (
        <ConfirmTradeModal
          open={confirmOpen}
          side="SELL"
          symbol={selectedHolding.symbol}
          companyName={selectedHolding.companyName}
          quantity={qty}
          unitPrice={selectedHolding.currentPrice}
          totalAmount={validation.totalAmount}
          walletBalance={available}
          estimatedRealizedPnL={estimatedRealized}
          submitting={submitting}
          onConfirm={handleConfirmSell}
          onCancel={() => setConfirmOpen(false)}
        />
      )}
    </div>
  );
}

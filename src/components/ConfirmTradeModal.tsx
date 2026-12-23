import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { formatINR, formatSignedINR } from '../lib/tradingMath';

interface ConfirmTradeModalProps {
  open: boolean;
  side: 'BUY' | 'SELL';
  symbol: string;
  companyName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  walletBalance: number;
  estimatedRealizedPnL?: number;
  submitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmTradeModal({
  open,
  side,
  symbol,
  companyName,
  quantity,
  unitPrice,
  totalAmount,
  walletBalance,
  estimatedRealizedPnL,
  submitting,
  onConfirm,
  onCancel,
}: ConfirmTradeModalProps) {
  if (!open) return null;

  const isBuy = side === 'BUY';
  const balanceAfter = isBuy ? walletBalance - totalAmount : walletBalance + totalAmount;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#030712]/80 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-trade-title"
    >
      <div className="surface-elevated w-full max-w-md rounded-xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-700/60 pb-4">
          <div>
            <p className="text-xs font-medium text-blue-400">
              {isBuy ? 'Virtual Buy Order' : 'Virtual Sell Order'}
            </p>
            <h2 id="confirm-trade-title" className="mt-1 text-xl font-semibold text-white">
              Confirm {side} {symbol}
            </h2>
            <p className="mt-0.5 text-sm text-slate-400">{companyName}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Quantity</span>
            <span className="font-mono tabular-nums font-medium text-white">{quantity} shares</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Simulated Market Price</span>
            <span className="font-mono tabular-nums font-medium text-white">
              {formatINR(unitPrice)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-700/50 pt-3">
            <span className="text-slate-300 font-medium">
              {isBuy ? 'Estimated Debit' : 'Estimated Credit'}
            </span>
            <span className="font-mono tabular-nums text-lg font-semibold text-white">
              {formatINR(totalAmount)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Projected Wallet Balance</span>
            <span className="font-mono tabular-nums text-slate-200">
              {formatINR(balanceAfter)}
            </span>
          </div>
          {!isBuy && estimatedRealizedPnL !== undefined && (
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Est. Realized P&amp;L</span>
              <span
                className={`font-mono tabular-nums font-medium ${
                  estimatedRealizedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatSignedINR(estimatedRealizedPnL)}
              </span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-lg bg-navy-950/70 p-3 text-xs text-slate-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
          <p>
            Educational simulation only. The server re-checks price, holdings, and available virtual
            balance atomically before recording your order.
          </p>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirm}
            className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-60 ${
              isBuy
                ? 'bg-blue-600 hover:bg-blue-500'
                : 'bg-red-600 hover:bg-red-500'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {submitting ? 'Executing...' : `Confirm ${side}`}
          </button>
        </div>
      </div>
    </div>
  );
}

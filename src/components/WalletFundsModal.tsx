import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowDownLeft, ArrowUpRight, CheckCircle2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  formatINR,
  validateDepositAmount,
  validateWithdrawAmount,
} from '../lib/tradingMath';

interface WalletFundsModalProps {
  open: boolean;
  initialMode: 'DEPOSIT' | 'WITHDRAW';
  walletBalance: number;
  onClose: () => void;
  onComplete: (message: string) => Promise<void>;
}

const PRESET_AMOUNTS = [5000, 10000, 25000, 50000];

export function WalletFundsModal({
  open,
  initialMode,
  walletBalance,
  onClose,
  onComplete,
}: WalletFundsModalProps) {
  const [mode, setMode] = useState<'DEPOSIT' | 'WITHDRAW'>(initialMode);
  const [amountInput, setAmountInput] = useState('10000');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setAmountInput('10000');
      setNote('');
      setError(null);
      setIdempotencyKey(crypto.randomUUID());
    }
  }, [open, initialMode]);

  if (!open) return null;

  const isDeposit = mode === 'DEPOSIT';
  const amount = Number(amountInput);
  const validation = isDeposit
    ? validateDepositAmount(amount)
    : validateWithdrawAmount(walletBalance, amount);

  const projectedBalance =
    validation.valid
      ? isDeposit
        ? walletBalance + validation.totalAmount
        : walletBalance - validation.totalAmount
      : walletBalance;

  const handleModeSwitch = (nextMode: 'DEPOSIT' | 'WITHDRAW') => {
    setMode(nextMode);
    setError(null);
    setIdempotencyKey(crypto.randomUUID());
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validation.valid) {
      setError(validation.error ?? 'Enter a valid amount.');
      return;
    }

    setSubmitting(true);
    try {
      const res = isDeposit
        ? await api.depositFunds({
            amount: validation.totalAmount,
            note: note.trim() || undefined,
            idempotencyKey,
          })
        : await api.withdrawFunds({
            amount: validation.totalAmount,
            note: note.trim() || undefined,
            idempotencyKey,
          });
      setIdempotencyKey(crypto.randomUUID());
      await onComplete(
        isDeposit
          ? `Deposited ${formatINR(res.transaction.totalAmount)} into your virtual wallet.`
          : `Withdrew ${formatINR(res.transaction.totalAmount)} from your virtual wallet.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to process wallet transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#030712]/80 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-funds-title"
    >
      <div className="surface-elevated w-full max-w-md rounded-xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-700/60 pb-4">
          <div>
            <p className="text-xs font-medium text-blue-400">Virtual Cash Wallet</p>
            <h2 id="wallet-funds-title" className="mt-1 text-xl font-semibold text-white">
              Deposit &amp; Withdraw Funds
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallet transfer dialog"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Mode Control */}
        <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-[#080E1E] p-1">
          <button
            type="button"
            onClick={() => handleModeSwitch('DEPOSIT')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
              isDeposit ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <ArrowDownLeft className="h-3.5 w-3.5" />
            Deposit
          </button>
          <button
            type="button"
            onClick={() => handleModeSwitch('WITHDRAW')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
              !isDeposit ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            Withdraw
          </button>
        </div>

        {error && (
          <div
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
            role="alert"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="wallet-transfer-amount" className="font-medium text-slate-300">
                Amount (₹)
              </label>
              <span className="font-mono tabular-nums text-slate-400">
                Available: {formatINR(walletBalance)}
              </span>
            </div>
            <input
              id="wallet-transfer-amount"
              type="number"
              min={100}
              step="1"
              required
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2.5 font-mono tabular-nums text-base text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {PRESET_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmountInput(String(preset));
                    setError(null);
                  }}
                  className="rounded-md border border-slate-700 bg-[#0B1325] px-2.5 py-1 text-xs font-mono tabular-nums text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  ₹{preset.toLocaleString('en-IN')}
                </button>
              ))}
              {!isDeposit && walletBalance >= 100 && (
                <button
                  type="button"
                  onClick={() => {
                    setAmountInput(String(Math.floor(walletBalance)));
                    setError(null);
                  }}
                  className="rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-500/20"
                >
                  Max
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="wallet-transfer-note" className="block text-xs font-medium text-slate-300">
              Note (optional)
            </label>
            <input
              id="wallet-transfer-note"
              type="text"
              maxLength={80}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={isDeposit ? 'e.g. Monthly practice top-up' : 'e.g. Rebalance withdrawal'}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#080E1E]/80 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Projected Wallet Balance</span>
              <span
                className={`font-mono tabular-nums text-sm font-semibold ${
                  validation.valid ? 'text-white' : 'text-red-400'
                }`}
              >
                {formatINR(projectedBalance)}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Simulated educational funds only. Net deposits adjust your capital baseline so trading
              return % stays accurate.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !validation.valid}
              className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isDeposit ? 'bg-blue-600 hover:bg-blue-500' : 'bg-amber-600 hover:bg-amber-500'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting
                ? 'Processing...'
                : isDeposit
                ? 'Confirm Deposit'
                : 'Confirm Withdraw'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

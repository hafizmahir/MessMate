import React, { createContext, useCallback, useContext, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Inbox,
  Info,
  X,
  XCircle,
} from 'lucide-react';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  notify: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => {},
});

export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismiss = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none no-print"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border bg-white shadow-md text-xs ${
              toast.tone === 'error'
                ? 'border-[#FECACA] text-[#B91C1C]'
                : toast.tone === 'info'
                  ? 'border-[#E5E7EB] text-[#1A1F1D]'
                  : 'border-[#176B50]/25 text-[#176B50]'
            }`}
          >
            {toast.tone === 'error' ? (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : toast.tone === 'info' ? (
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#176B50]" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed font-medium text-[#1A1F1D]">
              {toast.message}
            </span>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="p-0.5 rounded hover:bg-[#F7F8FA] text-[#6B7280]"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'warning';
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full p-6">
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              tone === 'danger'
                ? 'bg-[#FEF2F2] text-[#DC2626]'
                : tone === 'warning'
                  ? 'bg-[#FFFBEB] text-[#D97706]'
                  : 'bg-[#E8F5EF] text-[#176B50]'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">{title}</h3>
            <p className="mt-1.5 text-xs text-[#4B5563] leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg text-[#4B5563] hover:bg-[#F7F8FA]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-medium rounded-lg text-white disabled:opacity-60 ${
              tone === 'danger'
                ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                : tone === 'warning'
                  ? 'bg-[#D97706] hover:bg-[#B45309]'
                  : 'bg-[#176B50] hover:bg-[#125540]'
            }`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-3 animate-pulse">
    <div className="h-4 bg-[#E5E7EB] rounded w-1/4" />
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-9 bg-[#F7F8FA] rounded-lg w-full" />
    ))}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="bg-white border border-dashed border-[#E5E7EB] rounded-xl p-10 text-center">
    <Inbox className="w-7 h-7 text-[#9CA3AF] mx-auto mb-2.5" />
    <h4 className="text-sm font-semibold text-[#1A1F1D]">{title}</h4>
    <p className="mt-1 text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const InfoTooltip: React.FC<{ text: string }> = ({ text }) => (
  <span className="inline-flex items-center group relative cursor-help ml-1 align-middle">
    <HelpCircle className="w-3.5 h-3.5 text-[#9CA3AF] hover:text-[#176B50]" />
    <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-52 p-2 rounded-lg bg-[#1A1F1D] text-white text-[11px] leading-snug z-30 shadow-md">
      {text}
    </span>
  </span>
);

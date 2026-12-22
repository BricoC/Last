import React, { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";

interface AutoOutlookDaysModalProps {
  open: boolean;
  onClose: () => void;
  onStart: (daysBack: number) => void;
}

export const AutoOutlookDaysModal: React.FC<AutoOutlookDaysModalProps> = ({
  open,
  onClose,
  onStart,
}) => {
  const [daysText, setDaysText] = useState("1");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEscClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    setDaysText("1");
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const submit = () => {
    const parsed = parseInt(daysText.trim(), 10);
    const safeDays = Number.isFinite(parsed) && parsed > 0 ? Math.min(365, parsed) : 1;
    onStart(safeDays);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm overflow-hidden rounded-xl border border-violet-500/40 bg-[var(--card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <h3 className="text-sm font-bold">Auto Outlook</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="px-4 py-4 space-y-3"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="auto-outlook-days-input"
              className="block text-xs font-medium text-[var(--foreground)]"
            >
              Quanti giorni indietro controllare in Outlook?
            </label>
            <input
              ref={inputRef}
              id="auto-outlook-days-input"
              type="number"
              min={1}
              max={365}
              value={daysText}
              onChange={(e) => setDaysText(e.target.value)}
              className="w-full rounded-lg border border-violet-500/50 bg-[var(--background)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] focus:border-violet-400 focus:outline-none"
            />
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Usa i soliti filtri (domini clienti, scan intelligente, ignora già presenti e categoria &quot;Last Import&quot;). Premi Invio per avviare.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--accent)] cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Avvia lettura
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

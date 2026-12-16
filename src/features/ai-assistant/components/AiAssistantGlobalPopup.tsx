import React, { Suspense, lazy } from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";

const AiAssistantPage = lazy(() =>
  import("../AiAssistantPage").then((m) => ({ default: m.AiAssistantPage }))
);

interface AiAssistantGlobalPopupProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AiAssistantGlobalPopup: React.FC<AiAssistantGlobalPopupProps> = ({
  isOpen,
  onClose,
}) => {
  useEscClose(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[96vw] h-[92vh] bg-[var(--background)] border border-violet-500/40 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2 bg-[var(--card)] border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--foreground)]">
            <Sparkles className="w-4 h-4 text-violet-400" />
            <span>Assistente AI (Popup rapido — F9)</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-[var(--muted-foreground)]">
              Premi{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--border)] font-mono text-[10px]">
                Esc
              </kbd>{" "}
              o{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--border)] font-mono text-[10px]">
                F9
              </kbd>{" "}
              per chiudere
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md hover:bg-red-500/15 text-[var(--muted-foreground)] hover:text-red-400 cursor-pointer transition-colors"
              title="Chiudi Assistente AI (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
                <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                <span>Apertura Assistente AI...</span>
              </div>
            }
          >
            <AiAssistantPage />
          </Suspense>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect } from "react";
import { X, FileDown, Copy, Files } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";

export type DdtPdfExportMode = "save" | "copy" | "both";

interface DdtPdfActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMode: (mode: DdtPdfExportMode) => void;
}

export const DdtPdfActionModal: React.FC<DdtPdfActionModalProps> = ({
  isOpen,
  onClose,
  onSelectMode,
}) => {
  useEscClose(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "1" || e.code === "Numpad1") {
        e.preventDefault();
        e.stopPropagation();
        onSelectMode("save");
      } else if (e.key === "2" || e.code === "Numpad2") {
        e.preventDefault();
        e.stopPropagation();
        onSelectMode("copy");
      } else if (e.key === "3" || e.code === "Numpad3") {
        e.preventDefault();
        e.stopPropagation();
        onSelectMode("both");
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onSelectMode]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold">Esporta PDF DDT</h2>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Premi 1, 2 o 3 sulla tastiera oppure clicca un&apos;opzione
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          <button
            type="button"
            onClick={() => onSelectMode("save")}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-left hover:border-violet-500/60 hover:bg-violet-500/10 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <FileDown className="h-5 w-5 text-violet-400 shrink-0" />
              <div>
                <div className="text-xs font-bold">Salva PDF sul Desktop</div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Salva il file PDF direttamente sul Desktop
                </div>
              </div>
            </div>
            <kbd className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 font-mono text-xs font-bold">
              1
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => onSelectMode("copy")}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-left hover:border-sky-500/60 hover:bg-sky-500/10 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <Copy className="h-5 w-5 text-sky-400 shrink-0" />
              <div>
                <div className="text-xs font-bold">Copia PDF (Ctrl + C)</div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Copia il PDF negli appunti per incollarlo dove vuoi
                </div>
              </div>
            </div>
            <kbd className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 font-mono text-xs font-bold">
              2
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => onSelectMode("both")}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-left hover:border-emerald-500/60 hover:bg-emerald-500/10 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <Files className="h-5 w-5 text-emerald-400 shrink-0" />
              <div>
                <div className="text-xs font-bold">Entrambi (Salva + Ctrl + C)</div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Salva sul Desktop e copia subito negli appunti
                </div>
              </div>
            </div>
            <kbd className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 font-mono text-xs font-bold">
              3
            </kbd>
          </button>
        </div>
      </div>
    </div>
  );
};

import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";

export type QuickLookupKey = "F6" | "F7" | "F8";

const ProductListPage = lazy(() =>
  import("@/features/price-lists/ProductListPage").then((m) => ({ default: m.ProductListPage }))
);
const DDTArchivePage = lazy(() =>
  import("@/features/ddt-archive/DDTArchivePage").then((m) => ({ default: m.DDTArchivePage }))
);
const CustomerPriceListPage = lazy(() =>
  import("@/features/price-lists/CustomerPriceListPage").then((m) => ({ default: m.CustomerPriceListPage }))
);

const MODAL_META: Record<QuickLookupKey, { title: string; badge: string }> = {
  F6: { title: "Listino Generale (Consultazione)", badge: "F6" },
  F7: { title: "Archivio DDT — Articoli (Consultazione)", badge: "F7" },
  F8: { title: "Listino Clienti (Consultazione)", badge: "F8" },
};

export interface QuickLookupModalHostProps {
  activeKey: QuickLookupKey | null;
  onClose: () => void;
  noticeMessage: string | null;
}

export function QuickLookupModalHost({
  activeKey,
  onClose,
  noticeMessage,
}: QuickLookupModalHostProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [mountedKeys, setMountedKeys] = useState<Set<QuickLookupKey>>(() => new Set());

  // Monta ciascun popup solo alla prima apertura e poi lo mantiene in memoria
  useEffect(() => {
    if (!activeKey) return;
    setMountedKeys((prev) => {
      if (prev.has(activeKey)) return prev;
      const next = new Set(prev);
      next.add(activeKey);
      return next;
    });
  }, [activeKey]);

  // Chiusura LIFO con Esc (eventuali sotto-modali interni si chiudono prima)
  useEscClose(activeKey !== null, onClose);

  // Isola le scorciatoie delle pagine sottostanti e mette subito il focus sulla ricerca
  useEffect(() => {
    if (!activeKey) return;

    const focusSearchInput = (): boolean => {
      const activePanel = modalRef.current?.querySelector<HTMLElement>(
        '[data-quick-lookup-active="true"]'
      );
      const searchInput = activePanel?.querySelector<HTMLInputElement>(
        'input[type="text"], input[type="search"], input:not([type])'
      );
      if (!searchInput) return false;
      searchInput.focus();
      searchInput.select();
      return document.activeElement === searchInput;
    };

    const rafId = requestAnimationFrame(() => {
      focusSearchInput();
    });
    const t1 = window.setTimeout(() => {
      focusSearchInput();
    }, 60);
    const t2 = window.setTimeout(() => {
      focusSearchInput();
    }, 220);

    const handleCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F1" || e.key === "F2" || e.key === "F3") {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key === "F4") {
        e.preventDefault();
        e.stopPropagation();
        focusSearchInput();
      }
    };

    window.addEventListener("keydown", handleCaptureKeyDown, true);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("keydown", handleCaptureKeyDown, true);
    };
  }, [activeKey]);

  const meta = activeKey ? MODAL_META[activeKey] : null;
  const isOpen = activeKey !== null;

  return (
    <>
      {noticeMessage && (
        <div
          role="status"
          className="pointer-events-none fixed top-14 left-1/2 z-[150] -translate-x-1/2 rounded-full border border-[var(--border)] bg-[var(--card)]/95 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] shadow-lg backdrop-blur-sm"
        >
          {noticeMessage}
        </div>
      )}

      {mountedKeys.size > 0 && (
        <div
          className={
            isOpen
              ? "fixed inset-0 z-[140] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm"
              : "hidden"
          }
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            ref={modalRef}
            className="flex h-[93vh] w-[96vw] max-w-[1680px] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] shadow-2xl"
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--card)] px-3 select-none">
              <div className="flex items-center gap-2">
                {meta && (
                  <>
                    <span className="rounded bg-[var(--primary)]/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--primary)] border border-[var(--primary)]/30">
                      {meta.badge}
                    </span>
                    <span className="text-xs font-semibold tracking-wide">{meta.title}</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3">
                <span className="hidden text-[11px] text-[var(--muted-foreground)] sm:inline">
                  Ctrl+C per copiare · F4 ricerca · Esc o X per chiudere
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  title="Chiudi (Esc)"
                  className="rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Caricamento...</span>
                  </div>
                }
              >
                {mountedKeys.has("F6") && (
                  <div
                    data-quick-lookup-active={activeKey === "F6" ? "true" : "false"}
                    className={activeKey === "F6" ? "h-full w-full" : "hidden"}
                  >
                    <ProductListPage readOnly modalOpen={activeKey === "F6"} />
                  </div>
                )}
                {mountedKeys.has("F7") && (
                  <div
                    data-quick-lookup-active={activeKey === "F7" ? "true" : "false"}
                    className={activeKey === "F7" ? "h-full w-full" : "hidden"}
                  >
                    <DDTArchivePage isModal modalOpen={activeKey === "F7"} />
                  </div>
                )}
                {mountedKeys.has("F8") && (
                  <div
                    data-quick-lookup-active={activeKey === "F8" ? "true" : "false"}
                    className={activeKey === "F8" ? "h-full w-full" : "hidden"}
                  >
                    <CustomerPriceListPage readOnly modalOpen={activeKey === "F8"} />
                  </div>
                )}
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

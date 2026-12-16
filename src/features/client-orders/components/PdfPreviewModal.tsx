import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, Loader2, FileText, ExternalLink, AlertCircle } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import type { ClientOrder } from "../types/clientOrder";
import {
  openClientOrderPdfCopy,
  readClientOrderPdfBlobUrl,
} from "../services/outlookOrdersService";

interface PdfPreviewModalProps {
  order: ClientOrder | null;
  onClose: () => void;
}

export const PdfPreviewModal: React.FC<PdfPreviewModalProps> = ({
  order,
  onClose,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEscClose(Boolean(order), onClose);

  // Edge PDFium dentro l'iframe cattura ESC quando ha il focus:
  // controlliamo VK_ESCAPE solo mentre questo popup è aperto e Last è in primo piano.
  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    let wasDown = false;

    const timer = window.setInterval(() => {
      void invoke<boolean>("is_escape_pressed_in_focused_window")
        .then((isDown) => {
          if (cancelled) return;
          if (isDown && !wasDown) {
            onClose();
          }
          wasDown = isDown;
        })
        .catch(() => {
          // ignore in browser/test environment
        });
    }, 80);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [order, onClose]);

  useEffect(() => {
    if (!order || !order.source_hash) {
      setBlobUrl(null);
      return;
    }

    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);
    setBlobUrl(null);

    readClientOrderPdfBlobUrl(order.source_hash)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [order]);

  if (!order) return null;

  return (
    <div
      className="fixed inset-0 z-[145] flex items-center justify-center bg-black/80 p-2 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-[96vh] w-[96vw] max-w-[96vw] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3"
          onMouseEnter={() => window.focus()}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="h-5 w-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                PDF Ordine {order.order_number} — {order.client_name}
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                {order.source_filename || "Documento PDF"} • Usa la barra interna per zoom e scroll, ESC per chiudere
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {order.source_hash && (
              <button
                type="button"
                onClick={() => {
                  void openClientOrderPdfCopy(order.source_hash).catch((err) =>
                    setError(err instanceof Error ? err.message : String(err))
                  );
                }}
                className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--accent)] cursor-pointer"
                title="Apri nel visualizzatore PDF esterno"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Apri esterno
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--accent)] cursor-pointer"
              title="Chiudi (ESC)"
            >
              <X className="h-3.5 w-3.5" />
              Chiudi (ESC)
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-950 relative">
          {loading && (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
              Caricamento PDF…
            </div>
          )}

          {error && (
            <div className="flex h-full items-center justify-center p-6">
              <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300 max-w-lg">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            </div>
          )}

          {!loading && !error && blobUrl && (
            <iframe
              ref={iframeRef}
              src={blobUrl}
              title={`PDF Ordine ${order.order_number}`}
              className="h-full w-full border-0"
              onLoad={() => {
                try {
                  const win = iframeRef.current?.contentWindow;
                  if (win) {
                    win.addEventListener(
                      "keydown",
                      (ev: KeyboardEvent) => {
                        if (ev.key === "Escape") {
                          ev.preventDefault();
                          onClose();
                        }
                      },
                      true
                    );
                  }
                } catch {
                  // ignore cross-origin PDF plugin restrictions
                }
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from "react";
import { X, FileText, Loader2, Calendar, User } from "lucide-react";
import { quoteRepository } from "@/features/quotes/services/quoteRepository";
import type { Quote } from "@/features/quotes/models/quote";
import { useEscClose } from "@/shared/hooks/useEscClose";

interface QuoteQuickViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  quoteId: string | null;
}

function formatDateIt(iso?: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export const QuoteQuickViewModal: React.FC<QuoteQuickViewModalProps> = ({
  isOpen,
  onClose,
  quoteId,
}) => {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscClose(isOpen, onClose);

  useEffect(() => {
    if (!isOpen || !quoteId) {
      setQuote(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);

    quoteRepository
      .getQuoteById(quoteId)
      .then((doc) => {
        if (!active) return;
        if (!doc) setError("Preventivo non trovato nel database locale.");
        else setQuote(doc);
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
    };
  }, [isOpen, quoteId]);

  if (!isOpen) return null;

  const quoteCode =
    quote && quote.quote_number
      ? `${quote.year}.${String(quote.quote_number).padStart(3, "0")}`
      : "Preventivo";

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="text-sm font-bold">Preventivo {quoteCode}</h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Anteprima rapida senza uscire dagli Ordini Clienti
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading && (
            <div className="flex items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Caricamento preventivo…
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              {error}
            </div>
          )}

          {!loading && !error && quote && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-lg border border-[var(--border)] bg-[var(--background)] p-3.5 text-xs">
                <div>
                  <div className="flex items-center gap-1 text-[10px] uppercase text-[var(--muted-foreground)]">
                    <User className="h-3 w-3" /> Cliente
                  </div>
                  <div className="mt-1 font-bold">{quote.client_name}</div>
                  {quote.client_address && (
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      {quote.client_address} {quote.client_city}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center gap-1 text-[10px] uppercase text-[var(--muted-foreground)]">
                    <Calendar className="h-3 w-3" /> Data &amp; Stato
                  </div>
                  <div className="mt-1 font-semibold">
                    {formatDateIt(quote.quote_date)}
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Stato: {quote.status}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase text-[var(--muted-foreground)]">
                    Oggetto / Totali
                  </div>
                  <div className="mt-1 font-semibold truncate">
                    {quote.subject || "—"}
                  </div>
                  <div className="text-[11px] text-emerald-300 font-semibold">
                    Imponibile: € {Number(quote.totals?.taxable || 0).toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border)] overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--background)] text-[10px] uppercase text-[var(--muted-foreground)]">
                    <tr>
                      <th className="px-3 py-2">Codice</th>
                      <th className="px-3 py-2">Descrizione</th>
                      <th className="px-3 py-2 text-right">Q.tà</th>
                      <th className="px-3 py-2">U.M.</th>
                      <th className="px-3 py-2 text-right">Prezzo</th>
                      <th className="px-3 py-2 text-right">Sconto</th>
                      <th className="px-3 py-2 text-right">Netto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]/40">
                    {(quote.items || [])
                      .filter((it) => (it.description || "").trim() !== "")
                      .map((item) => (
                        <tr key={item.id}>
                          <td className="px-3 py-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                            {item.code || "—"}
                          </td>
                          <td className="px-3 py-2">{item.description}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {item.quantity}
                          </td>
                          <td className="px-3 py-2 text-[var(--muted-foreground)]">
                            {item.unit || "PZ"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            € {Number(item.effective_unit_price || 0).toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {item.discount_pct || "0"}%
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            € {Number(item.net_amount || 0).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

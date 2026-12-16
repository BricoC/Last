import React, { useEffect, useMemo, useState } from "react";
import { X, FilePlus2, MapPin, Building2, CheckSquare, Search } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import type { ClientOrder } from "../types/clientOrder";
import {
  cleanOrderItemDescription,
  computeOrderItemDiscountPct,
} from "../services/clientOrdersRepository";
import { ClientRepository } from "@/features/clients/services/clientRepository";
import type { Client } from "@/features/clients/models/client";
import { rankClientsBySearch } from "@/features/clients/utils/clientSearchUtils";
import { requestCreateDdtFromOrder } from "@/features/ddt-studio/services/ddtNavigation";
import { useWindowStore } from "@/shared/stores/useWindowStore";

interface CreateDdtFromOrderModalProps {
  order: ClientOrder | null;
  onClose: () => void;
}

interface DestinationOption {
  key: string;
  label: string;
  destinationName: string;
  destinationAddress: string;
  destinationCity: string;
}

function formatDateIt(iso: string): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

const LEGAL_STOP_WORDS = new Set(["srl", "s.r.l", "spa", "s.p.a", "sas", "s.a.s", "snc", "italia"]);

export function findBestMatchingClient(all: Client[], orderClientName: string): Client | null {
  if (all.length === 0) return null;
  const rawTokens = orderClientName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !LEGAL_STOP_WORDS.has(t));

  if (rawTokens.length === 0) return all[0];

  const ranked = rankClientsBySearch(all, rawTokens.join(" "));
  if (ranked.length > 0) return ranked[0];

  // Fallback: punteggio basato sul numero di parole in comune
  let bestClient: Client | null = null;
  let bestScore = 0;
  for (const c of all) {
    const name = c.business_name.toLowerCase();
    let score = 0;
    for (const tok of rawTokens) {
      if (name.includes(tok)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestClient = c;
    }
  }
  return bestClient;
}

export const CreateDdtFromOrderModal: React.FC<CreateDdtFromOrderModalProps> = ({
  order,
  onClose,
}) => {
  const [clients, setClients] = useState<Client[]>([]);
  const [clientSearch, setClientSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const [selectedDestKey, setSelectedDestKey] = useState<string>("__pdf__");
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    () => new Set()
  );
  const [stripCdc, setStripCdc] = useState(true);

  useEscClose(Boolean(order), onClose);

  useEffect(() => {
    if (!order) return;
    let active = true;

    const repo = new ClientRepository();
    repo.getClients("").then((all) => {
      if (!active) return;
      setClients(all);
      const best = findBestMatchingClient(all, order.client_name);
      setSelectedClientId(best ? best.id : "");
      setClientSearch("");
      setSelectedDestKey(best ? "dest-0" : "__pdf__");
    });

    const pendingIds = new Set(
      order.items
        .filter((it) => {
          const qty = Number(it.quantity || 0);
          const del = Number(it.delivered_quantity || 0);
          return qty > 0 ? del < qty : del === 0;
        })
        .map((it) => it.id)
    );
    setSelectedItemIds(
      pendingIds.size > 0 ? pendingIds : new Set(order.items.map((i) => i.id))
    );

    return () => {
      active = false;
    };
  }, [order]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim();
    if (!q) return clients;
    return rankClientsBySearch(clients, q);
  }, [clients, clientSearch]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const destinationOptions = useMemo<DestinationOption[]>(() => {
    if (!order) return [];
    const opts: DestinationOption[] = [];

    if (selectedClient) {
      if (Array.isArray(selectedClient.destinations)) {
        selectedClient.destinations.forEach((d, idx) => {
          const luogo = (d.luogo || "").trim();
          const citta = (d.citta || "").trim();
          if (!luogo && !citta) return;
          opts.push({
            key: `dest-${idx}`,
            label: `${luogo || "Destinazione"}${citta ? ` — ${citta}` : ""}${d.note ? ` (${d.note})` : ""}`,
            destinationName: selectedClient.business_name,
            destinationAddress: luogo,
            destinationCity: citta,
          });
        });
      }

      if (selectedClient.destination_name || selectedClient.destination_address) {
        opts.push({
          key: "__primary_dest__",
          label: `Destinazione principale: ${selectedClient.destination_name || selectedClient.destination_address}`,
          destinationName: selectedClient.destination_name || selectedClient.business_name,
          destinationAddress: selectedClient.destination_address || "",
          destinationCity: selectedClient.destination_city || "",
        });
      }

      opts.push({
        key: "__legal__",
        label: `Sede legale: ${selectedClient.address || ""} ${selectedClient.city || ""}`.trim(),
        destinationName: selectedClient.business_name,
        destinationAddress: selectedClient.address || "",
        destinationCity: selectedClient.city || "",
      });
    }

    if (order.destination_name) {
      opts.push({
        key: "__pdf__",
        label: `Da PDF ordine: ${order.destination_name}`,
        destinationName: order.client_name,
        destinationAddress: order.destination_name,
        destinationCity: "",
      });
    }

    return opts;
  }, [selectedClient, order]);

  useEffect(() => {
    if (destinationOptions.length > 0 && !destinationOptions.some((o) => o.key === selectedDestKey)) {
      setSelectedDestKey(destinationOptions[0].key);
    }
  }, [destinationOptions, selectedDestKey]);

  if (!order) return null;

  const chosenDest =
    destinationOptions.find((o) => o.key === selectedDestKey) ||
    destinationOptions[0];

  const handleConfirm = () => {
    const itemsToInclude = order.items.filter((it) => selectedItemIds.has(it.id));
    const orderRef = order.order_date
      ? `${order.order_number} del ${formatDateIt(order.order_date)}`
      : order.order_number;

    requestCreateDdtFromOrder({
      clientId: selectedClient?.id,
      clientName: selectedClient?.business_name || order.client_name,
      clientAddress: selectedClient?.address || "",
      clientCity: [
        selectedClient?.postal_code,
        selectedClient?.city,
        selectedClient?.province ? `(${selectedClient.province})` : "",
      ]
        .filter(Boolean)
        .join(" "),
      clientVat: selectedClient?.vat_number || "",
      clientFiscalCode: selectedClient?.fiscal_code || "",
      clientSdi: selectedClient?.sdi_code || "",
      paymentMethod: selectedClient?.payment_method || order.payment_terms || "",
      destinationName: chosenDest?.destinationName || order.client_name,
      destinationAddress: chosenDest?.destinationAddress || order.destination_name,
      destinationCity: chosenDest?.destinationCity || "",
      orderReference: orderRef,
      items: itemsToInclude.map((it) => {
        const remaining = Math.max(
          0,
          Number(it.quantity || 0) - Number(it.delivered_quantity || 0)
        );
        const qty = remaining > 0 ? remaining : Number(it.quantity || 1);
        const desc = stripCdc
          ? cleanOrderItemDescription(it.description) || it.description
          : it.description;
        return {
          code: it.article_code || "",
          description: desc,
          unit: it.unit || "PZ",
          quantity: String(qty),
          unitPrice: Number(it.unit_price || 0),
          discountPct: computeOrderItemDiscountPct({
            discountPct: it.discount_pct,
            quantity: it.quantity,
            unitPrice: it.unit_price,
            totalAmount: it.total_amount,
          }),
        };
      }),
    });

    useWindowStore.getState().openWindow({
      id: "ddt-studio",
      title: "DDT Studio",
      componentId: "ddt-studio",
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FilePlus2 className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold">
                Crea DDT da Ordine {order.order_number}
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Scegli il cliente in anagrafica, la destinazione merce e gli articoli da inserire nel DDT.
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

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Cliente in anagrafica con ricerca multi-parola */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <Building2 className="h-3.5 w-3.5 text-violet-400" />
              Cliente (Anagrafica Last)
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]" />
              <input
                type="text"
                value={clientSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setClientSearch(val);
                  if (val.trim()) {
                    const hits = rankClientsBySearch(clients, val);
                    if (hits.length > 0) setSelectedClientId(hits[0].id);
                  }
                }}
                placeholder="Cerca cliente (es. cartiere carrara, wepa, ...)"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-violet-500"
              />
            </div>
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              style={{ colorScheme: "dark" }}
              className="w-full rounded-lg border border-[var(--border)] bg-slate-900 px-3 py-2 text-xs text-slate-100"
            >
              <option value="" className="bg-slate-900 text-slate-100">
                Usa nome da PDF ({order.client_name})
              </option>
              {filteredClients.map((c) => (
                <option key={c.id} value={c.id} className="bg-slate-900 text-slate-100">
                  {c.business_name} {c.city ? `(${c.city})` : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Destinazione merce */}
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5">
              <MapPin className="h-3.5 w-3.5 text-emerald-400" />
              Destinazione Merce (CV1, CV2, CV3, Salanetti, Sede Legale…)
            </label>
            <select
              value={selectedDestKey}
              onChange={(e) => setSelectedDestKey(e.target.value)}
              style={{ colorScheme: "dark" }}
              className="w-full rounded-lg border border-[var(--border)] bg-slate-900 px-3 py-2 text-xs text-slate-100"
            >
              {destinationOptions.map((opt) => (
                <option key={opt.key} value={opt.key} className="bg-slate-900 text-slate-100">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Articoli da includere */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold">
                <CheckSquare className="h-3.5 w-3.5 text-sky-400" />
                Articoli da inserire ({selectedItemIds.size}/{order.items.length})
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripCdc}
                  onChange={(e) => setStripCdc(e.target.checked)}
                  className="rounded accent-violet-500"
                />
                Rimuovi &ldquo;Centro di costo…&rdquo; dalle descrizioni
              </label>
            </div>

            <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--background)] divide-y divide-[var(--border)]/40">
              {[...order.items]
                .sort((a, b) => {
                  const delA = Number(a.quantity || 0) > 0 && Number(a.delivered_quantity || 0) >= Number(a.quantity || 0) ? 1 : 0;
                  const delB = Number(b.quantity || 0) > 0 && Number(b.delivered_quantity || 0) >= Number(b.quantity || 0) ? 1 : 0;
                  if (delA !== delB) return delA - delB;
                  return a.line_number - b.line_number;
                })
                .map((item) => {
                const isAlreadyDelivered =
                  Number(item.quantity || 0) > 0 &&
                  Number(item.delivered_quantity || 0) >= Number(item.quantity || 0);
                const checked = selectedItemIds.has(item.id);
                const cleanDesc = stripCdc
                  ? cleanOrderItemDescription(item.description) || item.description
                  : item.description;
                return (
                  <label
                    key={item.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-[var(--accent)]/40 cursor-pointer ${
                      isAlreadyDelivered ? "opacity-60" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedItemIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          });
                        }}
                        className="h-4 w-4 rounded accent-emerald-500 shrink-0"
                      />
                      <span className={`truncate ${isAlreadyDelivered ? "line-through" : ""}`}>
                        {cleanDesc}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-[var(--muted-foreground)]">
                      {item.quantity} {item.unit} — € {item.unit_price.toFixed(2)}
                      {(() => {
                        const sc = computeOrderItemDiscountPct({
                          discountPct: item.discount_pct,
                          quantity: item.quantity,
                          unitPrice: item.unit_price,
                          totalAmount: item.total_amount,
                        });
                        return sc !== "0" ? ` (-${sc}%)` : "";
                      })()}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--accent)] cursor-pointer"
          >
            Annulla
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={selectedItemIds.size === 0}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Apri in DDT Studio ({selectedItemIds.size})
          </button>
        </div>
      </div>
    </div>
  );
};

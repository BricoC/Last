import React, { useMemo, useState } from "react";
import {
  X,
  Mail,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  EyeOff,
  RotateCcw,
  Sparkles,
  Tag,
  SlidersHorizontal,
  Filter,
  ShieldCheck,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import {
  classifyOutlookPdfCandidate,
  computeBase64Hash,
  getIgnoredOutlookKeys,
  getSavedClientDomains,
  parseClientDomainsInput,
  saveClientDomains,
  scanOutlookOrderPdfs,
  setOutlookKeyIgnored,
  type OutlookPdfAttachment,
} from "../services/outlookOrdersService";
import { findDuplicateClientOrder } from "../services/clientOrdersRepository";
import { useClientOrderImportStore } from "../stores/useClientOrderImportStore";

interface OutlookImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (summaryText: string) => void;
}

type CandidateStatus = "new" | "filtered_out" | "already_imported" | "ignored";

interface ScannedCandidate extends OutlookPdfAttachment {
  itemKey: string;
  sourceHash: string;
  baseStatus: "new" | "already_imported" | "ignored";
  baseReason?: string;
  status: CandidateStatus;
  reason?: string;
  isStrongOrderMatch?: boolean;
  selected: boolean;
  importState?: "idle" | "importing" | "done" | "duplicate" | "error";
  importMessage?: string;
}

function formatDateTimeIt(iso: string): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  return iso;
}

export const OutlookImportModal: React.FC<OutlookImportModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const [daysBack, setDaysBack] = useState(1);
  const [daysDraft, setDaysDraft] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("Last Import");
  const [applyCategory, setApplyCategory] = useState(true);
  const [availableCategories, setAvailableCategories] = useState<string[]>([
    "Last Import",
  ]);
  const [accountUsed, setAccountUsed] = useState<string>("");

  const [useDomainFilter, setUseDomainFilter] = useState(true);
  const [useSmartScan, setUseSmartScan] = useState(true);
  const [domainsInput, setDomainsInput] = useState(() =>
    getSavedClientDomains().join(", ")
  );

  const [isScanning, setIsScanning] = useState(false);
  const isImporting = false;
  const [scanError, setScanError] = useState<string | null>(null);
  const [hasScanned, setHasScanned] = useState(false);
  const [candidates, setCandidates] = useState<ScannedCandidate[]>([]);
  const [filterTab, setFilterTab] = useState<"all" | CandidateStatus>("new");
  const [finalSummary, setFinalSummary] = useState<{
    imported: number;
    duplicates: number;
    errors: number;
    categorized: number;
  } | null>(null);

  useEscClose(isOpen && !isScanning && !isImporting, onClose);

  const applyClassificationToList = (
    list: ScannedCandidate[],
    domainFilterOn: boolean,
    smartScanOn: boolean,
    domainsRaw: string
  ): ScannedCandidate[] => {
    const allowedDomains = parseClientDomainsInput(domainsRaw);
    return list
      .map((c) => {
        if (c.baseStatus === "ignored") {
          return { ...c, status: "ignored" as const, reason: c.baseReason, selected: false };
        }
        if (c.baseStatus === "already_imported") {
          return {
            ...c,
            status: "already_imported" as const,
            reason: c.baseReason,
            selected: false,
          };
        }

        const res = classifyOutlookPdfCandidate({
          senderEmail: c.sender_email,
          senderName: c.sender_name,
          subject: c.subject,
          filename: c.filename,
          allowedDomains,
          useDomainFilter: domainFilterOn,
          useSmartScan: smartScanOn,
        });

        const nextStatus: CandidateStatus =
          res.classification === "filtered_out" ? "filtered_out" : "new";

        return {
          ...c,
          status: nextStatus,
          reason: res.reason,
          isStrongOrderMatch: res.isStrongOrderMatch,
          selected: nextStatus === "new",
        };
      })
      .sort((a, b) => {
        const scoreA = a.isStrongOrderMatch ? 0 : 1;
        const scoreB = b.isStrongOrderMatch ? 0 : 1;
        if (scoreA !== scoreB) return scoreA - scoreB;
        return (b.received_iso || "").localeCompare(a.received_iso || "");
      });
  };

  const handleScan = async () => {
    setIsScanning(true);
    setScanError(null);
    setFinalSummary(null);

    const parsedDomains = parseClientDomainsInput(domainsInput);
    saveClientDomains(parsedDomains);

    try {
      const res = await scanOutlookOrderPdfs(daysBack, "bricoclass@live.it");
      setAccountUsed(res.account_used || "Outlook Classic");

      const catSet = new Set<string>(["Last Import", ...res.categories]);
      setAvailableCategories(Array.from(catSet));

      const ignoredKeys = getIgnoredOutlookKeys();
      const rawBuilt: ScannedCandidate[] = [];

      for (const item of res.items) {
        const sourceHash = await computeBase64Hash(item.base64);
        const itemKey = `${item.entry_id}::${item.filename}`;
        const hasCat = item.categories.some(
          (c) => c.toLowerCase() === categoryName.trim().toLowerCase()
        );
        const dup = await findDuplicateClientOrder({
          sourceHash,
          orderNumber: "",
          clientName: "",
        });

        let baseStatus: ScannedCandidate["baseStatus"] = "new";
        let baseReason = "";
        if (ignoredKeys.has(itemKey) || ignoredKeys.has(sourceHash)) {
          baseStatus = "ignored";
          baseReason = "Ignorato dall'utente";
        } else if (hasCat || dup) {
          baseStatus = "already_imported";
          baseReason = dup ? dup.label : `Già categorizzato "${categoryName}"`;
        }

        rawBuilt.push({
          ...item,
          itemKey,
          sourceHash,
          baseStatus,
          baseReason,
          status: baseStatus,
          reason: baseReason,
          selected: baseStatus === "new",
          importState: "idle",
        });
      }

      const classified = applyClassificationToList(
        rawBuilt,
        useDomainFilter,
        useSmartScan,
        domainsInput
      );
      setCandidates(classified);
      setHasScanned(true);
      setFilterTab(classified.some((c) => c.status === "new") ? "new" : "all");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
    }
  };

  const reclassifyExisting = (
    nextDomainOn: boolean,
    nextSmartOn: boolean,
    nextDomainsRaw: string
  ) => {
    saveClientDomains(parseClientDomainsInput(nextDomainsRaw));
    if (!hasScanned) return;
    setCandidates((prev) =>
      applyClassificationToList(prev, nextDomainOn, nextSmartOn, nextDomainsRaw)
    );
  };

  const counts = useMemo(() => {
    let n = 0;
    let filtered = 0;
    let already = 0;
    let ignored = 0;
    for (const c of candidates) {
      if (c.status === "new") n++;
      else if (c.status === "filtered_out") filtered++;
      else if (c.status === "already_imported") already++;
      else ignored++;
    }
    return {
      newCount: n,
      filteredCount: filtered,
      alreadyCount: already,
      ignoredCount: ignored,
    };
  }, [candidates]);

  const visibleCandidates = useMemo(() => {
    if (filterTab === "all") return candidates;
    return candidates.filter((c) => c.status === filterTab);
  }, [candidates, filterTab]);

  const selectedCount = useMemo(
    () => candidates.filter((c) => c.selected).length,
    [candidates]
  );

  const toggleIgnore = (cand: ScannedCandidate) => {
    const nextIgnored = cand.baseStatus !== "ignored";
    setOutlookKeyIgnored(cand.itemKey, nextIgnored);
    setCandidates((prev) => {
      const updated = prev.map((c) => {
        if (c.itemKey !== cand.itemKey) return c;
        return {
          ...c,
          baseStatus: (nextIgnored ? "ignored" : "new") as ScannedCandidate["baseStatus"],
          baseReason: nextIgnored ? "Ignorato dall'utente" : undefined,
        };
      });
      return applyClassificationToList(
        updated,
        useDomainFilter,
        useSmartScan,
        domainsInput
      );
    });
  };

  const handleImportSelected = () => {
    const toImport = candidates.filter((c) => c.selected);
    if (toImport.length === 0) return;

    useClientOrderImportStore.getState().enqueueImports(
      toImport.map((c) => ({
        id: c.itemKey,
        filename: c.filename,
        base64: c.base64,
        sourceHash: c.sourceHash,
        outlookEntryId: c.entry_id,
      })),
      {
        applyCategory,
        categoryName: categoryName.trim() || "Last Import",
      }
    );

    onImported(
      `Avviata importazione in background di ${toImport.length} ordin${
        toImport.length === 1 ? "e" : "i"
      }. Puoi continuare a usare Last liberamente.`
    );
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Mail className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold">
                Controlla Outlook Classic (bricoclass@live.it)
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Filtra per domini clienti, scarta automaticamente preventivi/fatture/DDT/listini e applica la categoria &ldquo;{categoryName}&rdquo;.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isScanning || isImporting}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controlli Slider + Categoria + Domini + Scan Intelligente */}
        <div className="border-b border-[var(--border)] bg-[var(--background)]/60 px-5 py-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Slider periodo */}
            <div className="flex-1 min-w-[260px]">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="flex items-center gap-1.5 font-semibold">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                  Periodo email da controllare:
                </span>
                <span className="font-bold text-sky-300">
                  {daysBack === 1 ? "Ultimo 1 giorno" : `Ultimi ${daysBack} giorni`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={1}
                  max={150}
                  value={Math.min(150, Math.max(1, daysBack))}
                  onChange={(e) => setDaysBack(Number(e.target.value))}
                  disabled={isScanning || isImporting}
                  className="flex-1 accent-sky-500 cursor-pointer"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={daysDraft ?? String(daysBack)}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "");
                    setDaysDraft(digits);
                    if (digits) {
                      const parsed = parseInt(digits, 10);
                      if (!Number.isNaN(parsed)) {
                        setDaysBack(Math.min(365, Math.max(1, parsed)));
                      }
                    }
                  }}
                  onBlur={() => setDaysDraft(null)}
                  disabled={isScanning || isImporting}
                  aria-label="Numero di giorni da controllare"
                  title="Inserisci manualmente il numero di giorni (1-365)"
                  className="w-12 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-center text-xs font-semibold tabular-nums focus:outline-none focus:border-sky-500"
                />
                <div className="flex items-center gap-1 text-[10px]">
                  {[7, 14, 30, 90, 150].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDaysBack(d)}
                      className={`rounded border px-1.5 py-0.5 cursor-pointer ${
                        daysBack === d
                          ? "border-sky-500 bg-sky-500/20 text-sky-300 font-bold"
                          : "border-[var(--border)] text-[var(--muted-foreground)]"
                      }`}
                    >
                      {d}g
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Categoria Outlook */}
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyCategory}
                  onChange={(e) => setApplyCategory(e.target.checked)}
                  className="rounded accent-lime-500"
                />
                <Tag className="h-3.5 w-3.5 text-lime-400" />
                <span>Applica categoria:</span>
              </label>
              <select
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                disabled={!applyCategory || isScanning || isImporting}
                style={{ colorScheme: "dark" }}
                className="rounded-lg border border-[var(--border)] bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat} className="bg-slate-900 text-slate-100">
                    {cat}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void handleScan()}
                disabled={isScanning || isImporting}
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
              >
                {isScanning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Mail className="h-3.5 w-3.5" />
                )}
                {isScanning ? "Scansione Outlook…" : "Cerca in Outlook"}
              </button>
            </div>
          </div>

          {/* Riga Filtro Domini & Scan Intelligente */}
          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[var(--border)]/50">
            <label className="flex items-center gap-1.5 text-xs cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={useDomainFilter}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUseDomainFilter(next);
                  reclassifyExisting(next, useSmartScan, domainsInput);
                }}
                className="rounded accent-violet-500"
              />
              <Filter className="h-3.5 w-3.5 text-violet-400" />
              <span className="font-semibold">Solo domini clienti:</span>
            </label>

            <input
              type="text"
              value={domainsInput}
              onChange={(e) => {
                const val = e.target.value;
                setDomainsInput(val);
                reclassifyExisting(useDomainFilter, useSmartScan, val);
              }}
              disabled={!useDomainFilter}
              placeholder="es. cartierecarrara.com, wepa.eu, carraralab.com"
              className="flex-1 min-w-[220px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs disabled:opacity-40 focus:outline-none focus:border-violet-500"
            />

            <label className="flex items-center gap-1.5 text-xs cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={useSmartScan}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUseSmartScan(next);
                  reclassifyExisting(useDomainFilter, next, domainsInput);
                }}
                className="rounded accent-emerald-500"
              />
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-semibold">
                Scan intelligente (escludi preventivi, fatture, DDT, listini)
              </span>
            </label>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {scanError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}

          {finalSummary && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex flex-wrap items-center gap-4">
              <span className="font-bold">Riepilogo importazione:</span>
              <span>Importati: <strong>{finalSummary.imported}</strong></span>
              <span>Duplicati saltati: <strong>{finalSummary.duplicates}</strong></span>
              <span>Errori: <strong>{finalSummary.errors}</strong></span>
              <span>
                Categoria &ldquo;{categoryName}&rdquo; applicata a:{" "}
                <strong>{finalSummary.categorized} email</strong>
              </span>
            </div>
          )}

          {!hasScanned && !isScanning && (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] py-12 text-center">
              <Mail className="h-10 w-10 text-sky-400/50 mb-3" />
              <p className="text-sm font-semibold">
                Imposta il periodo e clicca &ldquo;Cerca in Outlook&rdquo;
              </p>
              <p className="mt-1 max-w-md text-xs text-[var(--muted-foreground)]">
                Outlook Classic deve essere aperto sul PC. I PDF verranno filtrati automaticamente per domini clienti e tipologia documento.
              </p>
            </div>
          )}

          {hasScanned && (
            <>
              {/* Barra riepilogo */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilterTab("new")}
                    className={`rounded-md border px-2.5 py-1 cursor-pointer ${
                      filterTab === "new"
                        ? "border-sky-500 bg-sky-500/20 text-sky-200 font-semibold"
                        : "border-[var(--border)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    Nuovi ordini ({counts.newCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("filtered_out")}
                    className={`rounded-md border px-2.5 py-1 cursor-pointer ${
                      filterTab === "filtered_out"
                        ? "border-amber-500 bg-amber-500/20 text-amber-200 font-semibold"
                        : "border-[var(--border)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    Filtrati / Non ordini ({counts.filteredCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("already_imported")}
                    className={`rounded-md border px-2.5 py-1 cursor-pointer ${
                      filterTab === "already_imported"
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-200 font-semibold"
                        : "border-[var(--border)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    Già importati ({counts.alreadyCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("ignored")}
                    className={`rounded-md border px-2.5 py-1 cursor-pointer ${
                      filterTab === "ignored"
                        ? "border-slate-500 bg-slate-500/20 text-slate-200 font-semibold"
                        : "border-[var(--border)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    Ignorati ({counts.ignoredCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("all")}
                    className={`rounded-md border px-2.5 py-1 cursor-pointer ${
                      filterTab === "all"
                        ? "border-violet-500 bg-violet-500/20 text-violet-200 font-semibold"
                        : "border-[var(--border)] text-[var(--muted-foreground)]"
                    }`}
                  >
                    Tutti ({candidates.length})
                  </button>
                </div>

                {accountUsed && (
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    Casella: {accountUsed}
                  </span>
                )}
              </div>

              {visibleCandidates.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                  Nessun allegato PDF in questa sezione per gli ultimi {daysBack} giorni.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border)]/50 rounded-lg border border-[var(--border)] bg-[var(--background)]">
                  {visibleCandidates.map((cand) => (
                    <div
                      key={cand.itemKey}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={cand.selected}
                          disabled={isImporting || cand.importState === "done"}
                          onChange={(e) =>
                            setCandidates((prev) =>
                              prev.map((c) =>
                                c.itemKey === cand.itemKey
                                  ? { ...c, selected: e.target.checked }
                                  : c
                              )
                            )
                          }
                          className="mt-0.5 h-4 w-4 rounded accent-sky-500 cursor-pointer"
                        />

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold truncate">
                              {cand.filename}
                            </span>
                            <span className="text-[11px] text-[var(--muted-foreground)]">
                              {formatDateTimeIt(cand.received_iso)}
                            </span>
                            {cand.isStrongOrderMatch && cand.status === "new" && (
                              <span className="rounded bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                Ordine riconosciuto
                              </span>
                            )}
                            {cand.status === "filtered_out" && cand.reason && (
                              <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                {cand.reason}
                              </span>
                            )}
                            {cand.categories.map((cat) => (
                              <span
                                key={cat}
                                className="rounded bg-lime-500/15 border border-lime-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-lime-300"
                              >
                                {cat}
                              </span>
                            ))}
                            {cand.status === "already_imported" && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                {cand.reason}
                              </span>
                            )}
                            {cand.status === "ignored" && (
                              <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-[10px] text-slate-300">
                                Ignorato
                              </span>
                            )}
                          </div>

                          <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)] truncate">
                            <strong>
                              {cand.sender_name || cand.sender_email}
                            </strong>
                            {cand.sender_email && cand.sender_name ? (
                              <span className="opacity-70"> ({cand.sender_email})</span>
                            ) : null}{" "}
                            — {cand.subject}
                          </div>

                          {cand.importState === "importing" && (
                            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-violet-300">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Analisi PDF con Gemini…
                            </div>
                          )}
                          {cand.importState === "done" && (
                            <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Importato: {cand.importMessage}
                            </div>
                          )}
                          {cand.importState === "duplicate" && (
                            <div className="mt-1 text-[11px] text-amber-300">
                              Saltato ({cand.importMessage})
                            </div>
                          )}
                          {cand.importState === "error" && (
                            <div className="mt-1 text-[11px] text-red-400">
                              Errore: {cand.importMessage}
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleIgnore(cand)}
                        disabled={isImporting}
                        className="flex items-center gap-1 rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--accent)] cursor-pointer shrink-0"
                        title={
                          cand.status === "ignored"
                            ? "Ripristina tra i nuovi"
                            : "Ignora questo allegato nelle prossime scansioni"
                        }
                      >
                        {cand.status === "ignored" ? (
                          <>
                            <RotateCcw className="h-3 w-3" /> Ripristina
                          </>
                        ) : (
                          <>
                            <EyeOff className="h-3 w-3" /> Ignora
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border)] px-5 py-3">
          <span className="text-xs text-[var(--muted-foreground)]">
            {isImporting
              ? "Importazione ordini con Gemini in corso…"
              : `${selectedCount} PDF selezionat${selectedCount === 1 ? "o" : "i"} da analizzare`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isScanning || isImporting}
              className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
            >
              Chiudi
            </button>
            <button
              type="button"
              onClick={() => void handleImportSelected()}
              disabled={isScanning || isImporting || selectedCount === 0}
              className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40 cursor-pointer"
            >
              {isImporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Analizza con AI e Importa {selectedCount > 0 ? `(${selectedCount})` : ""}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

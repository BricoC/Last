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
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import {
  applyOutlookCategory,
  computeBase64Hash,
  getIgnoredOutlookKeys,
  scanOutlookOrderPdfs,
  setOutlookKeyIgnored,
  type OutlookPdfAttachment,
} from "../services/outlookOrdersService";
import { extractClientOrderFromPdfBase64 } from "../services/clientOrderPdfParser";
import {
  findDuplicateClientOrder,
  saveClientOrderFromExtraction,
} from "../services/clientOrdersRepository";

interface OutlookImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (summaryText: string) => void;
}

type CandidateStatus = "new" | "already_imported" | "ignored";

interface ScannedCandidate extends OutlookPdfAttachment {
  itemKey: string;
  sourceHash: string;
  status: CandidateStatus;
  reason?: string;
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
  const [daysBack, setDaysBack] = useState(14);
  const [categoryName, setCategoryName] = useState("Last Import");
  const [applyCategory, setApplyCategory] = useState(true);
  const [availableCategories, setAvailableCategories] = useState<string[]>([
    "Last Import",
  ]);
  const [accountUsed, setAccountUsed] = useState<string>("");

  const [isScanning, setIsScanning] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [hasScanned, setHasScanned] = useState(false);
  const [candidates, setCandidates] = useState<ScannedCandidate[]>([]);
  const [filterTab, setFilterTab] = useState<"all" | CandidateStatus>("all");
  const [finalSummary, setFinalSummary] = useState<{
    imported: number;
    duplicates: number;
    errors: number;
    categorized: number;
  } | null>(null);

  useEscClose(isOpen && !isScanning && !isImporting, onClose);

  const handleScan = async () => {
    setIsScanning(true);
    setScanError(null);
    setFinalSummary(null);
    try {
      const res = await scanOutlookOrderPdfs(daysBack, "bricoclass@live.it");
      setAccountUsed(res.account_used || "Outlook Classic");

      const catSet = new Set<string>(["Last Import", ...res.categories]);
      setAvailableCategories(Array.from(catSet));

      const ignoredKeys = getIgnoredOutlookKeys();
      const built: ScannedCandidate[] = [];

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

        let status: CandidateStatus = "new";
        let reason = "";
        if (ignoredKeys.has(itemKey) || ignoredKeys.has(sourceHash)) {
          status = "ignored";
          reason = "Ignorato dall'utente";
        } else if (hasCat || dup) {
          status = "already_imported";
          reason = dup ? dup.label : `Già categorizzato "${categoryName}"`;
        }

        built.push({
          ...item,
          itemKey,
          sourceHash,
          status,
          reason,
          selected: status === "new",
          importState: "idle",
        });
      }

      setCandidates(built);
      setHasScanned(true);
      setFilterTab(built.some((c) => c.status === "new") ? "new" : "all");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
    }
  };

  const counts = useMemo(() => {
    let n = 0;
    let already = 0;
    let ignored = 0;
    for (const c of candidates) {
      if (c.status === "new") n++;
      else if (c.status === "already_imported") already++;
      else ignored++;
    }
    return { newCount: n, alreadyCount: already, ignoredCount: ignored };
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
    const nextIgnored = cand.status !== "ignored";
    setOutlookKeyIgnored(cand.itemKey, nextIgnored);
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.itemKey !== cand.itemKey) return c;
        const nextStatus: CandidateStatus = nextIgnored ? "ignored" : "new";
        return {
          ...c,
          status: nextStatus,
          reason: nextIgnored ? "Ignorato dall'utente" : undefined,
          selected: !nextIgnored,
        };
      })
    );
  };

  const handleImportSelected = async () => {
    const toImport = candidates.filter((c) => c.selected);
    if (toImport.length === 0) return;

    setIsImporting(true);
    setScanError(null);

    let imported = 0;
    let duplicates = 0;
    let errors = 0;
    const entryIdsToCategorize: string[] = [];

    for (const cand of toImport) {
      setCandidates((prev) =>
        prev.map((c) =>
          c.itemKey === cand.itemKey ? { ...c, importState: "importing" } : c
        )
      );

      try {
        const extracted = await extractClientOrderFromPdfBase64({
          base64: cand.base64,
          filename: cand.filename,
        });

        const dup = await findDuplicateClientOrder({
          sourceHash: cand.sourceHash,
          orderNumber: extracted.orderNumber,
          clientName: extracted.clientName,
        });

        if (dup) {
          duplicates++;
          entryIdsToCategorize.push(cand.entry_id);
          setCandidates((prev) =>
            prev.map((c) =>
              c.itemKey === cand.itemKey
                ? {
                    ...c,
                    importState: "duplicate",
                    importMessage: dup.label,
                    selected: false,
                  }
                : c
            )
          );
          continue;
        }

        await saveClientOrderFromExtraction({
          extracted,
          sourceFilename: cand.filename,
          sourceHash: cand.sourceHash,
        });

        imported++;
        entryIdsToCategorize.push(cand.entry_id);
        setCandidates((prev) =>
          prev.map((c) =>
            c.itemKey === cand.itemKey
              ? {
                  ...c,
                  importState: "done",
                  importMessage: `${extracted.clientName} — Ord. ${extracted.orderNumber}`,
                  status: "already_imported",
                  selected: false,
                }
              : c
          )
        );
      } catch (err) {
        errors++;
        const msg = err instanceof Error ? err.message : String(err);
        setCandidates((prev) =>
          prev.map((c) =>
            c.itemKey === cand.itemKey
              ? { ...c, importState: "error", importMessage: msg }
              : c
          )
        );
      }
    }

    let categorized = 0;
    if (applyCategory && entryIdsToCategorize.length > 0) {
      try {
        categorized = await applyOutlookCategory(
          Array.from(new Set(entryIdsToCategorize)),
          categoryName.trim() || "Last Import",
          4 // Verde lime
        );
      } catch (err) {
        console.warn("[OutlookImportModal] Errore applicazione categoria:", err);
      }
    }

    setFinalSummary({ imported, duplicates, errors, categorized });
    setIsImporting(false);

    if (imported > 0) {
      onImported(
        `Da Outlook: importat${imported === 1 ? "o" : "i"} ${imported} ordin${
          imported === 1 ? "e" : "i"
        }${categorized > 0 ? ` (categoria "${categoryName}" applicata a ${categorized} email)` : ""}.`
      );
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Mail className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold">
                Controlla Outlook Classic (bricoclass@live.it)
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Legge gli allegati PDF direttamente da Outlook senza salvare file sul PC e applica la categoria verde lime &ldquo;{categoryName}&rdquo;.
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

        {/* Controlli Slider + Categoria */}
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
                  Ultimi {daysBack} giorn{daysBack === 1 ? "o" : "i"}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={1}
                  max={60}
                  value={daysBack}
                  onChange={(e) => setDaysBack(Number(e.target.value))}
                  disabled={isScanning || isImporting}
                  className="flex-1 accent-sky-500 cursor-pointer"
                />
                <div className="flex items-center gap-1 text-[10px]">
                  {[7, 14, 30, 60].map((d) => (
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
                Outlook Classic deve essere aperto sul PC. Verranno mostrate tutte le email con allegati PDF divise tra nuove, già importate e ignorate.
              </p>
            </div>
          )}

          {hasScanned && (
            <>
              {/* Barra riepilogo trovati / già importati / ignorati */}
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
                    Nuovi ({counts.newCount})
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
                  Nessun allegato PDF in questa categoria per gli ultimi {daysBack} giorni.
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
                            <strong>{cand.sender_name || cand.sender_email}</strong> —{" "}
                            {cand.subject}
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

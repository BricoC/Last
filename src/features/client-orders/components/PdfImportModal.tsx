import React, { useRef, useState } from "react";
import {
  FileUp,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  X,
  Trash2,
  Sparkles,
} from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import type { ExtractedClientOrder, PdfImportDraft } from "../types/clientOrder";
import { extractClientOrderFromFile } from "../services/clientOrderPdfParser";
import {
  findDuplicateClientOrder,
  saveClientOrderFromExtraction,
} from "../services/clientOrdersRepository";

interface PdfImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (savedCount: number) => void;
}

export const PdfImportModal: React.FC<PdfImportModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<PdfImportDraft[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEscClose(isOpen && !isProcessing && !isSaving, onClose);

  if (!isOpen) return null;

  const processFiles = async (files: FileList | File[]) => {
    const pdfFiles = Array.from(files).filter((f) =>
      f.name.toLowerCase().endsWith(".pdf")
    );
    if (pdfFiles.length === 0) return;

    const initialDrafts: PdfImportDraft[] = pdfFiles.map((f, idx) => ({
      localId: `${Date.now()}-${idx}-${f.name}`,
      filename: f.name,
      sourceHash: "",
      state: "pending",
      selected: true,
    }));

    setDrafts((prev) => [...prev, ...initialDrafts]);
    setIsProcessing(true);

    for (let i = 0; i < pdfFiles.length; i++) {
      const file = pdfFiles[i];
      const localId = initialDrafts[i].localId;

      setDrafts((prev) =>
        prev.map((d) => (d.localId === localId ? { ...d, state: "parsing" } : d))
      );

      try {
        const { extracted, sourceHash } = await extractClientOrderFromFile(file);
        const dup = await findDuplicateClientOrder({
          sourceHash,
          orderNumber: extracted.orderNumber,
          clientName: extracted.clientName,
        });

        setDrafts((prev) =>
          prev.map((d) =>
            d.localId === localId
              ? {
                  ...d,
                  state: "ready",
                  sourceHash,
                  extracted,
                  duplicateOfOrderId: dup?.id,
                  duplicateLabel: dup?.label,
                  selected: !dup,
                }
              : d
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setDrafts((prev) =>
          prev.map((d) =>
            d.localId === localId
              ? { ...d, state: "error", error: msg, selected: false }
              : d
          )
        );
      }
    }

    setIsProcessing(false);
  };

  const updateDraftField = (
    localId: string,
    field: keyof ExtractedClientOrder,
    value: string
  ) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.localId === localId && d.extracted
          ? {
              ...d,
              extracted: {
                ...d.extracted,
                [field]: value,
              },
            }
          : d
      )
    );
  };

  const handleSaveSelected = async () => {
    const toSave = drafts.filter(
      (d) => d.state === "ready" && d.selected && d.extracted
    );
    if (toSave.length === 0) return;

    setIsSaving(true);
    let savedCount = 0;
    try {
      for (const draft of toSave) {
        if (!draft.extracted) continue;
        await saveClientOrderFromExtraction({
          extracted: draft.extracted,
          sourceFilename: draft.filename,
          sourceHash: draft.sourceHash,
        });
        savedCount++;
      }
      setDrafts([]);
      onImported(savedCount);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const readySelectedCount = drafts.filter(
    (d) => d.state === "ready" && d.selected
  ).length;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-violet-400" />
            <div>
              <h2 className="text-sm font-bold">
                Importa Ordini Clienti da PDF (Lettura AI)
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Seleziona uno o più PDF di qualsiasi cliente: l&apos;AI estrae cliente, numero ordine, consegna e articoli.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing || isSaving}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void processFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-7 transition-colors ${
              isDragging
                ? "border-violet-400 bg-violet-500/10"
                : "border-[var(--border)] bg-[var(--background)]/50 hover:border-violet-400/60"
            }`}
          >
            <FileUp className="h-8 w-8 text-violet-400 mb-2" />
            <p className="text-xs font-semibold">
              Trascina qui i PDF degli ordini oppure clicca per selezionarli
            </p>
            <p className="text-[11px] text-[var(--muted-foreground)] mt-1">
              Supporta selezione multipla (es. WEPA, Carrara Lab, Cartiere Carrara, ecc.)
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void processFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
          </div>

          {/* Lista file estratti */}
          {drafts.length > 0 && (
            <div className="space-y-3">
              {drafts.map((draft) => (
                <div
                  key={draft.localId}
                  className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {draft.state === "ready" && (
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.localId === draft.localId
                                  ? { ...d, selected: e.target.checked }
                                  : d
                              )
                            )
                          }
                          className="h-4 w-4 rounded accent-violet-500 cursor-pointer"
                        />
                      )}
                      {draft.state === "parsing" && (
                        <Loader2 className="h-4 w-4 animate-spin text-violet-400 shrink-0" />
                      )}
                      {draft.state === "ready" && !draft.duplicateLabel && (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      )}
                      {draft.state === "ready" && draft.duplicateLabel && (
                        <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                      )}
                      {draft.state === "error" && (
                        <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                      )}

                      <span className="truncate text-xs font-semibold">
                        {draft.filename}
                      </span>
                      {draft.duplicateLabel && (
                        <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          {draft.duplicateLabel}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.filter((d) => d.localId !== draft.localId)
                        )
                      }
                      className="text-[var(--muted-foreground)] hover:text-red-400 p-1 cursor-pointer"
                      title="Rimuovi dalla coda"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {draft.state === "error" && (
                    <p className="mt-2 text-xs text-red-400">{draft.error}</p>
                  )}

                  {draft.state === "ready" && draft.extracted && (
                    <div className="mt-3 space-y-2.5 border-t border-[var(--border)] pt-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                        <div>
                          <label className="block text-[10px] uppercase text-[var(--muted-foreground)]">
                            Cliente
                          </label>
                          <input
                            type="text"
                            value={draft.extracted.clientName}
                            onChange={(e) =>
                              updateDraftField(
                                draft.localId,
                                "clientName",
                                e.target.value
                              )
                            }
                            className="mt-0.5 w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase text-[var(--muted-foreground)]">
                            N° Ordine
                          </label>
                          <input
                            type="text"
                            value={draft.extracted.orderNumber}
                            onChange={(e) =>
                              updateDraftField(
                                draft.localId,
                                "orderNumber",
                                e.target.value
                              )
                            }
                            className="mt-0.5 w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase text-[var(--muted-foreground)]">
                            Data Ordine
                          </label>
                          <input
                            type="date"
                            value={draft.extracted.orderDate}
                            onChange={(e) =>
                              updateDraftField(
                                draft.localId,
                                "orderDate",
                                e.target.value
                              )
                            }
                            className="mt-0.5 w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase text-[var(--muted-foreground)]">
                            Destinazione
                          </label>
                          <input
                            type="text"
                            value={draft.extracted.destinationName}
                            onChange={(e) =>
                              updateDraftField(
                                draft.localId,
                                "destinationName",
                                e.target.value
                              )
                            }
                            className="mt-0.5 w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs"
                          />
                        </div>
                      </div>

                      <div className="rounded border border-[var(--border)]/70 bg-[var(--card)]/60 p-2">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--muted-foreground)] mb-1">
                          <span>
                            Articoli estratti ({draft.extracted.items.length})
                          </span>
                          {draft.extracted.mentionedDdt && (
                            <span className="text-emerald-400">
                              DDT citato nel PDF: {draft.extracted.mentionedDdt}
                            </span>
                          )}
                        </div>
                        <div className="max-h-36 overflow-y-auto space-y-1">
                          {draft.extracted.items.map((item, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between gap-2 text-[11px] border-b border-[var(--border)]/40 pb-1 last:border-b-0"
                            >
                              <span className="truncate">
                                {item.articleCode ? (
                                  <span className="font-mono text-[var(--muted-foreground)] mr-1.5">
                                    [{item.articleCode}]
                                  </span>
                                ) : null}
                                {item.description}
                              </span>
                              <span className="shrink-0 font-semibold">
                                {item.quantity} {item.unit}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border)] px-5 py-3">
          <span className="text-xs text-[var(--muted-foreground)]">
            {isProcessing
              ? "Analisi PDF con Gemini in corso…"
              : `${readySelectedCount} ordin${readySelectedCount === 1 ? "e" : "i"} selezionat${readySelectedCount === 1 ? "o" : "i"} per l'importazione`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isProcessing || isSaving}
              className="rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--accent)] disabled:opacity-40 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="button"
              onClick={() => void handleSaveSelected()}
              disabled={isProcessing || isSaving || readySelectedCount === 0}
              className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Salva {readySelectedCount > 0 ? `(${readySelectedCount})` : ""}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

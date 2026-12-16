import React, { useMemo, useRef, useState } from "react";
import { FileUp, Loader2, X, Sparkles, CheckSquare, Square, FileText, Trash2 } from "lucide-react";
import { useEscClose } from "@/shared/hooks/useEscClose";
import {
  arrayBufferToBase64,
  computeBufferHash,
} from "../services/clientOrderPdfParser";
import {
  useClientOrderImportStore,
  type BackgroundOrderImportJob,
} from "../stores/useClientOrderImportStore";

interface PdfImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (queuedCount: number) => void;
}

interface StagedPdfFile extends BackgroundOrderImportJob {
  sizeBytes: number;
  selected: boolean;
}

export const PdfImportModal: React.FC<PdfImportModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedPdfFile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    if (isPreparing) return;
    setStagedFiles([]);
    setError(null);
    onClose();
  };

  useEscClose(isOpen && !isPreparing, handleClose);

  const selectedCount = useMemo(
    () => stagedFiles.filter((f) => f.selected).length,
    [stagedFiles]
  );

  if (!isOpen) return null;

  const prepareFiles = async (files: FileList | File[]) => {
    const pdfFiles = Array.from(files).filter((f) =>
      f.name.toLowerCase().endsWith(".pdf")
    );
    if (pdfFiles.length === 0) return;

    setIsPreparing(true);
    setError(null);
    try {
      const prepared: StagedPdfFile[] = [];
      for (let i = 0; i < pdfFiles.length; i++) {
        const file = pdfFiles[i];
        const buffer = await file.arrayBuffer();
        const [base64, sourceHash] = await Promise.all([
          Promise.resolve(arrayBufferToBase64(buffer)),
          computeBufferHash(buffer),
        ]);
        prepared.push({
          id: `${Date.now()}-${i}-${file.name}`,
          filename: file.name,
          sizeBytes: file.size,
          base64,
          sourceHash,
          selected: true,
        });
      }

      setStagedFiles((prev) => {
        const existingHashes = new Set(prev.map((p) => p.sourceHash));
        const uniqueNew = prepared.filter((p) => !existingHashes.has(p.sourceHash));
        return [...prev, ...uniqueNew];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsPreparing(false);
    }
  };

  const toggleAll = () => {
    const allSelected = stagedFiles.length > 0 && selectedCount === stagedFiles.length;
    setStagedFiles((prev) => prev.map((f) => ({ ...f, selected: !allSelected })));
  };

  const handleStartImport = () => {
    const selectedJobs = stagedFiles
      .filter((f) => f.selected)
      .map(({ id, filename, base64, sourceHash }) => ({
        id,
        filename,
        base64,
        sourceHash,
      }));
    if (selectedJobs.length === 0) return;

    useClientOrderImportStore.getState().enqueueImports(selectedJobs);
    onImported(selectedJobs.length);
    setStagedFiles([]);
    setError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-violet-400" />
            <div>
              <h2 className="text-sm font-bold">
                Importa Ordini Clienti da PDF (Lettura AI)
              </h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Seleziona i PDF da importare, controlla l&apos;elenco e avvia l&apos;analisi in background.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isPreparing}
            className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3 overflow-y-auto max-h-[65vh]">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length && !isPreparing) {
                void prepareFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => {
              if (!isPreparing) fileInputRef.current?.click();
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 transition-colors ${
              stagedFiles.length > 0 ? "py-4" : "py-8"
            } ${
              isDragging
                ? "border-violet-400 bg-violet-500/10"
                : "border-[var(--border)] bg-[var(--background)]/50 hover:border-violet-400/60"
            }`}
          >
            {isPreparing ? (
              <Loader2 className="h-7 w-7 animate-spin text-violet-400 mb-1.5" />
            ) : (
              <FileUp className="h-7 w-7 text-violet-400 mb-1.5" />
            )}
            <p className="text-xs font-semibold">
              {isPreparing
                ? "Preparazione file..."
                : stagedFiles.length > 0
                ? "Aggiungi altri PDF (trascina o clicca)"
                : "Trascina qui i PDF degli ordini oppure clicca per selezionarli"}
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
                if (e.target.files?.length && !isPreparing) {
                  void prepareFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
          </div>

          {stagedFiles.length > 0 && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--background)]/50 overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2 bg-[var(--background)]">
                <button
                  type="button"
                  onClick={toggleAll}
                  className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--foreground)] hover:text-violet-300 cursor-pointer"
                >
                  {selectedCount === stagedFiles.length ? (
                    <CheckSquare className="h-3.5 w-3.5 text-violet-400" />
                  ) : (
                    <Square className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                  )}
                  <span>
                    {selectedCount} / {stagedFiles.length} PDF selezionati
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setStagedFiles([])}
                  className="text-[10px] text-[var(--muted-foreground)] hover:text-red-400 cursor-pointer"
                >
                  Svuota lista
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-[var(--border)]/60">
                {stagedFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[var(--accent)]/40"
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={file.selected}
                        onChange={() =>
                          setStagedFiles((prev) =>
                            prev.map((f) =>
                              f.id === file.id ? { ...f, selected: !f.selected } : f
                            )
                          )
                        }
                        className="accent-violet-500 cursor-pointer shrink-0"
                      />
                      <FileText className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                      <span className="truncate font-medium" title={file.filename}>
                        {file.filename}
                      </span>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-mono text-[var(--muted-foreground)]">
                        {Math.max(1, Math.round(file.sizeBytes / 1024))} KB
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStagedFiles((prev) => prev.filter((f) => f.id !== file.id))
                        }
                        className="p-1 rounded text-[var(--muted-foreground)] hover:text-red-400 cursor-pointer"
                        title="Rimuovi dalla lista"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3 bg-[var(--background)]/40">
          <button
            type="button"
            onClick={handleClose}
            disabled={isPreparing}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] cursor-pointer disabled:opacity-40"
          >
            Annulla
          </button>
          <button
            type="button"
            onClick={handleStartImport}
            disabled={isPreparing || selectedCount === 0}
            className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              Avvia importazione{selectedCount > 0 ? ` (${selectedCount})` : ""}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

import { create } from "zustand";
import { extractClientOrderFromPdfBase64 } from "../services/clientOrderPdfParser";
import {
  findDuplicateClientOrder,
  saveClientOrderFromExtraction,
} from "../services/clientOrdersRepository";
import {
  applyOutlookCategory,
  saveClientOrderPdfCopy,
} from "../services/outlookOrdersService";

export interface BackgroundOrderImportJob {
  id: string;
  filename: string;
  base64: string;
  sourceHash: string;
  outlookEntryId?: string;
}

export interface ImportJobResult {
  id: string;
  filename: string;
  status: "imported" | "duplicate" | "error";
  orderNumber?: string;
  clientName?: string;
  orderDate?: string;
  itemsCount?: number;
  error?: string;
}

interface ClientOrderImportState {
  isRunning: boolean;
  total: number;
  processed: number;
  imported: number;
  duplicates: number;
  errors: number;
  currentFilename: string;
  summaryText: string | null;
  lastError: string | null;
  results: ImportJobResult[];
  showCompletionModal: boolean;
  enqueueImports: (
    jobs: BackgroundOrderImportJob[],
    options?: { applyCategory?: boolean; categoryName?: string }
  ) => void;
  openCompletionModal: () => void;
  closeCompletionModal: () => void;
  clearBanner: () => void;
}

let activeRunToken = 0;

export const useClientOrderImportStore = create<ClientOrderImportState>((set) => ({
  isRunning: false,
  total: 0,
  processed: 0,
  imported: 0,
  duplicates: 0,
  errors: 0,
  currentFilename: "",
  summaryText: null,
  lastError: null,
  results: [],
  showCompletionModal: false,

  openCompletionModal: () => set({ showCompletionModal: true }),
  closeCompletionModal: () => set({ showCompletionModal: false }),

  clearBanner: () =>
    set({
      summaryText: null,
      lastError: null,
      results: [],
      showCompletionModal: false,
      total: 0,
      processed: 0,
      imported: 0,
      duplicates: 0,
      errors: 0,
      currentFilename: "",
    }),

  enqueueImports: (jobs, options) => {
    if (jobs.length === 0) return;

    const token = ++activeRunToken;
    const applyCategory = Boolean(options?.applyCategory);
    const categoryName = (options?.categoryName || "Last Import").trim() || "Last Import";

    set({
      isRunning: true,
      total: jobs.length,
      processed: 0,
      imported: 0,
      duplicates: 0,
      errors: 0,
      currentFilename: jobs[0].filename,
      summaryText: null,
      lastError: null,
      results: [],
      showCompletionModal: false,
    });

    void (async () => {
      let imported = 0;
      let duplicates = 0;
      let errors = 0;
      let lastError: string | null = null;
      const results: ImportJobResult[] = [];
      const entryIdsToCategorize: string[] = [];

      for (let i = 0; i < jobs.length; i++) {
        if (token !== activeRunToken) return;
        const job = jobs[i];

        set({ currentFilename: job.filename });

        // Pausa leggera sui lotti grandi (la rotazione flash-lite <-> flash raddoppia la capacità)
        if (i > 0 && jobs.length > 4) {
          await new Promise((r) => setTimeout(r, 1500));
        }

        try {
          const extracted = await extractClientOrderFromPdfBase64({
            base64: job.base64,
            filename: job.filename,
          });

          const dup = await findDuplicateClientOrder({
            sourceHash: job.sourceHash,
            orderNumber: extracted.orderNumber,
            clientName: extracted.clientName,
          });

          if (dup) {
            duplicates++;
            if (job.outlookEntryId) entryIdsToCategorize.push(job.outlookEntryId);
            results.push({
              id: job.id,
              filename: job.filename,
              status: "duplicate",
              orderNumber: extracted.orderNumber || undefined,
              clientName: extracted.clientName || undefined,
              orderDate: extracted.orderDate || undefined,
              itemsCount: extracted.items?.length ?? 0,
            });
          } else {
            await saveClientOrderFromExtraction({
              extracted,
              sourceFilename: job.filename,
              sourceHash: job.sourceHash,
            });
            await saveClientOrderPdfCopy(job.sourceHash, job.filename, job.base64);
            imported++;
            if (job.outlookEntryId) entryIdsToCategorize.push(job.outlookEntryId);
            results.push({
              id: job.id,
              filename: job.filename,
              status: "imported",
              orderNumber: extracted.orderNumber || undefined,
              clientName: extracted.clientName || undefined,
              orderDate: extracted.orderDate || undefined,
              itemsCount: extracted.items?.length ?? 0,
            });

            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("last:client-orders-updated"));
            }
          }
        } catch (err) {
          errors++;
          lastError = err instanceof Error ? err.message : String(err);
          results.push({
            id: job.id,
            filename: job.filename,
            status: "error",
            error: lastError,
          });
        }

        set({
          processed: i + 1,
          imported,
          duplicates,
          errors,
          lastError,
          results: [...results],
        });
      }

      let categorized = 0;
      if (applyCategory && entryIdsToCategorize.length > 0) {
        try {
          categorized = await applyOutlookCategory(
            Array.from(new Set(entryIdsToCategorize)),
            categoryName,
            4
          );
        } catch (err) {
          console.warn("[ClientOrderImportRunner] Errore categoria Outlook:", err);
        }
      }

      const parts = [
        `Importati: ${imported}`,
        duplicates > 0 ? `Duplicati: ${duplicates}` : null,
        errors > 0 ? `Errori: ${errors}` : null,
        categorized > 0 ? `Categoria "${categoryName}": ${categorized}` : null,
      ].filter(Boolean);

      set({
        isRunning: false,
        currentFilename: "",
        summaryText: parts.join(" • "),
        lastError,
        results: [...results],
        showCompletionModal: results.length > 0,
      });

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("last:client-orders-updated"));
      }
    })();
  },
}));

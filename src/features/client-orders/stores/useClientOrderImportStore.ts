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

interface QueuedImportItem {
  job: BackgroundOrderImportJob;
  applyCategory: boolean;
  categoryName: string;
}

const pendingQueue: QueuedImportItem[] = [];

export const useClientOrderImportStore = create<ClientOrderImportState>((set, get) => ({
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

    const applyCategory = Boolean(options?.applyCategory);
    const categoryName = (options?.categoryName || "Last Import").trim() || "Last Import";
    for (const job of jobs) {
      pendingQueue.push({ job, applyCategory, categoryName });
    }

    if (get().isRunning) {
      set((s) => ({ total: s.total + jobs.length }));
      return;
    }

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
      let processed = 0;
      let imported = 0;
      let duplicates = 0;
      let errors = 0;
      let lastError: string | null = null;
      const results: ImportJobResult[] = [];
      const entryIdsByCategory = new Map<string, Set<string>>();

      while (pendingQueue.length > 0) {
        const queued = pendingQueue.shift()!;
        const { job } = queued;

        set({ currentFilename: job.filename });

        // Pausa leggera sui lotti grandi (la rotazione flash-lite <-> flash raddoppia la capacità)
        if (processed > 0 && get().total > 4) {
          await new Promise((r) => setTimeout(r, 1500));
        }

        const trackCategory = () => {
          if (queued.applyCategory && job.outlookEntryId) {
            const setForCat = entryIdsByCategory.get(queued.categoryName) || new Set<string>();
            setForCat.add(job.outlookEntryId);
            entryIdsByCategory.set(queued.categoryName, setForCat);
          }
        };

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
            trackCategory();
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
            trackCategory();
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

        processed++;
        set({
          processed,
          imported,
          duplicates,
          errors,
          lastError,
          results: [...results],
        });
      }

      let categorized = 0;
      const usedCategories: string[] = [];
      for (const [catName, entrySet] of entryIdsByCategory.entries()) {
        if (entrySet.size === 0) continue;
        usedCategories.push(catName);
        try {
          categorized += await applyOutlookCategory(Array.from(entrySet), catName, 4);
        } catch (err) {
          console.warn("[ClientOrderImportRunner] Errore categoria Outlook:", err);
        }
      }

      const parts = [
        `Importati: ${imported}`,
        duplicates > 0 ? `Duplicati: ${duplicates}` : null,
        errors > 0 ? `Errori: ${errors}` : null,
        categorized > 0
          ? `Categoria "${usedCategories.join(", ")}": ${categorized}`
          : null,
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

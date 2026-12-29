import { create } from "zustand";
import type { ExtractedClientOrder } from "../types/clientOrder";
import { useAutoOutlookIndicatorStore } from "./useAutoOutlookIndicatorStore";
import { extractClientOrderFromPdfBase64 } from "../services/clientOrderPdfParser";
import {
  findDuplicateClientOrder,
  saveClientOrderFromExtraction,
} from "../services/clientOrdersRepository";
import {
  applyOutlookCategory,
  classifyOutlookPdfCandidate,
  computeBase64Hash,
  getIgnoredOutlookKeys,
  getSavedClientDomains,
  saveClientOrderPdfCopy,
  scanOutlookOrderPdfs,
} from "../services/outlookOrdersService";

export interface PendingAutoOrder {
  id: string;
  filename: string;
  base64: string;
  sourceHash: string;
  outlookEntryId: string;
  subject: string;
  senderEmail: string;
  receivedIso: string;
  categoryName: string;
  extracted: ExtractedClientOrder;
}

export interface AutoOutlookFailedItem {
  id: string;
  entryId: string;
  filename: string;
  base64: string;
  sourceHash: string;
  subject: string;
  senderEmail: string;
  receivedIso: string;
  categoryName: string;
  error: string;
  attempts: number;
}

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
  // Auto Outlook (staging + topbar green progress)
  autoIsRunning: boolean;
  autoPhase: "idle" | "scanning" | "extracting" | "done" | "error";
  autoProgress: number;
  autoProcessed: number;
  autoTotal: number;
  autoCurrentFilename: string;
  autoFinishedUnseen: boolean;
  autoLastSummary: string | null;
  autoLastError: string | null;
  autoConfirmingIds: string[];
  pendingAutoOrders: PendingAutoOrder[];
  autoFailedItems: AutoOutlookFailedItem[];
  autoFailuresModalOpen: boolean;
  enqueueImports: (
    jobs: BackgroundOrderImportJob[],
    options?: { applyCategory?: boolean; categoryName?: string }
  ) => void;
  startAutoOutlook: (daysBack: number) => void;
  retryAutoFailedItems: () => void;
  closeAutoFailuresModal: () => void;
  openAutoFailuresModal: () => void;
  dismissAutoFailedItem: (id: string) => void;
  cancelAutoOutlook: () => void;
  markAutoSeen: () => void;
  confirmPendingAutoOrder: (id: string) => Promise<{ ok: boolean; error?: string; duplicate?: boolean }>;
  confirmAllPendingAutoOrders: () => Promise<{ confirmed: number; duplicates: number; errors: number }>;
  discardPendingAutoOrder: (id: string) => void;
  discardAllPendingAutoOrders: () => void;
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
let autoAbortController: AbortController | null = null;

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

  autoIsRunning: false,
  autoPhase: "idle",
  autoProgress: 0,
  autoProcessed: 0,
  autoTotal: 0,
  autoCurrentFilename: "",
  autoFinishedUnseen: false,
  autoLastSummary: null,
  autoLastError: null,
  autoConfirmingIds: [],
  pendingAutoOrders: [],
  autoFailedItems: [],
  autoFailuresModalOpen: false,

  closeAutoFailuresModal: () => set({ autoFailuresModalOpen: false }),
  openAutoFailuresModal: () => set({ autoFailuresModalOpen: true }),
  dismissAutoFailedItem: (id) =>
    set((s) => {
      const next = s.autoFailedItems.filter((f) => f.id !== id);
      return {
        autoFailedItems: next,
        autoFailuresModalOpen: next.length > 0 ? s.autoFailuresModalOpen : false,
      };
    }),

  markAutoSeen: () => {
    useAutoOutlookIndicatorStore.getState().markSeen();
    set((s) =>
      s.autoFinishedUnseen || s.autoPhase === "done" || s.autoPhase === "error"
        ? {
            autoFinishedUnseen: false,
            autoProgress: s.autoIsRunning ? s.autoProgress : 0,
            autoPhase: s.autoIsRunning ? s.autoPhase : "idle",
          }
        : s
    );
  },

  discardPendingAutoOrder: (id) =>
    set((s) => {
      const next = s.pendingAutoOrders.filter((p) => p.id !== id);
      return {
        pendingAutoOrders: next,
        autoLastSummary:
          next.length === 0
            ? null
            : s.autoLastSummary
            ? s.autoLastSummary.replace(/Da confermare:\s*\d+/, `Da confermare: ${next.length}`)
            : null,
      };
    }),

  discardAllPendingAutoOrders: () =>
    set({
      pendingAutoOrders: [],
      autoLastSummary: null,
    }),

  confirmPendingAutoOrder: async (id) => {
    const item = get().pendingAutoOrders.find((p) => p.id === id);
    if (!item) return { ok: false, error: "Ordine in attesa non trovato." };

    set((s) => ({
      autoConfirmingIds: s.autoConfirmingIds.includes(id)
        ? s.autoConfirmingIds
        : [...s.autoConfirmingIds, id],
    }));

    try {
      const dup = await findDuplicateClientOrder({
        sourceHash: item.sourceHash,
        orderNumber: item.extracted.orderNumber,
        clientName: item.extracted.clientName,
      });

      if (dup) {
        if (item.outlookEntryId) {
          try {
            await applyOutlookCategory([item.outlookEntryId], item.categoryName, 4);
          } catch (err) {
            console.warn("[AutoOutlook] Errore categoria su duplicato:", err);
          }
        }
        set((s) => {
          const next = s.pendingAutoOrders.filter((p) => p.id !== id);
          return {
            pendingAutoOrders: next,
            autoConfirmingIds: s.autoConfirmingIds.filter((x) => x !== id),
            autoLastSummary:
              next.length === 0
                ? null
                : s.autoLastSummary
                ? s.autoLastSummary.replace(/Da confermare:\s*\d+/, `Da confermare: ${next.length}`)
                : null,
          };
        });
        return { ok: true, duplicate: true };
      }

      await saveClientOrderFromExtraction({
        extracted: item.extracted,
        sourceFilename: item.filename,
        sourceHash: item.sourceHash,
      });
      await saveClientOrderPdfCopy(item.sourceHash, item.filename, item.base64);

      if (item.outlookEntryId) {
        try {
          await applyOutlookCategory([item.outlookEntryId], item.categoryName, 4);
        } catch (err) {
          console.warn("[AutoOutlook] Errore applicazione categoria:", err);
        }
      }

      set((s) => {
        const next = s.pendingAutoOrders.filter((p) => p.id !== id);
        return {
          pendingAutoOrders: next,
          autoConfirmingIds: s.autoConfirmingIds.filter((x) => x !== id),
          autoLastError: next.length === 0 ? null : s.autoLastError,
          autoLastSummary:
            next.length === 0
              ? null
              : s.autoLastSummary
              ? s.autoLastSummary.replace(/Da confermare:\s*\d+/, `Da confermare: ${next.length}`)
              : null,
        };
      });

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("last:client-orders-updated"));
      }
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set((s) => ({
        autoConfirmingIds: s.autoConfirmingIds.filter((x) => x !== id),
      }));
      return { ok: false, error: message };
    }
  },

  confirmAllPendingAutoOrders: async () => {
    const snapshot = [...get().pendingAutoOrders];
    let confirmed = 0;
    let duplicates = 0;
    let errors = 0;
    for (const item of snapshot) {
      const res = await get().confirmPendingAutoOrder(item.id);
      if (res.ok && res.duplicate) duplicates++;
      else if (res.ok) confirmed++;
      else errors++;
    }
    return { confirmed, duplicates, errors };
  },

  retryAutoFailedItems: () => {
    const failed = [...get().autoFailedItems];
    if (get().autoIsRunning || failed.length === 0) return;

    autoAbortController?.abort();
    const controller = new AbortController();
    autoAbortController = controller;

    set({
      autoIsRunning: true,
      autoPhase: "extracting",
      autoProgress: 10,
      autoProcessed: 0,
      autoTotal: failed.length,
      autoCurrentFilename: failed[0].filename,
      autoFailuresModalOpen: false,
      autoLastError: null,
    });

    void (async () => {
      let processed = 0;
      let staged = 0;
      let duplicates = 0;
      const stillFailed: AutoOutlookFailedItem[] = [];

      for (const item of failed) {
        if (controller.signal.aborted) break;
        set({ autoCurrentFilename: item.filename });

        let extracted: ExtractedClientOrder | null = null;
        let itemError: string | null = null;
        const MAX_RETRY_ATTEMPTS = 3;

        for (let attemptIdx = 1; attemptIdx <= MAX_RETRY_ATTEMPTS; attemptIdx++) {
          if (controller.signal.aborted) break;
          try {
            extracted = await extractClientOrderFromPdfBase64({
              base64: item.base64,
              filename: item.filename,
              signal: controller.signal,
              onRetry: ({ attempt, maxRetries, waitSec, reason }) => {
                if (controller.signal.aborted) return;
                set({
                  autoCurrentFilename: `${item.filename} (${reason} — tentativo ${attempt}/${maxRetries} tra ${waitSec}s…)`,
                });
              },
            });
            itemError = null;
            break;
          } catch (err) {
            if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
              break;
            }
            itemError = err instanceof Error ? err.message : String(err);
            const isRetryable = /503|502|504|429|sovraccar|overload|high demand|timeout|network|fetch/i.test(itemError);
            if (isRetryable && attemptIdx < MAX_RETRY_ATTEMPTS) {
              const waitSec = attemptIdx * 2;
              set({
                autoCurrentFilename: `${item.filename} (nuovo tentativo ${attemptIdx + 1}/${MAX_RETRY_ATTEMPTS} tra ${waitSec}s…)`,
              });
              await new Promise((r) => setTimeout(r, waitSec * 1000));
              continue;
            }
            break;
          }
        }

        if (controller.signal.aborted) break;

        if (extracted) {
          const dup = await findDuplicateClientOrder({
            sourceHash: item.sourceHash,
            orderNumber: extracted.orderNumber,
            clientName: extracted.clientName,
          });
          if (dup) {
            duplicates++;
          } else {
            const newPending: PendingAutoOrder = {
              id: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              filename: item.filename,
              base64: item.base64,
              sourceHash: item.sourceHash,
              outlookEntryId: item.entryId,
              subject: item.subject,
              senderEmail: item.senderEmail,
              receivedIso: item.receivedIso,
              categoryName: item.categoryName,
              extracted,
            };
            set((s) => ({
              pendingAutoOrders: [newPending, ...s.pendingAutoOrders],
            }));
            staged++;
          }
        } else {
          stillFailed.push({
            ...item,
            error: itemError || "Errore sconosciuto durante la lettura del PDF.",
            attempts: item.attempts + MAX_RETRY_ATTEMPTS,
          });
        }

        processed++;
        set({
          autoProcessed: processed,
          autoProgress: Math.min(99, Math.round((processed / failed.length) * 100)),
        });
      }

      if (controller.signal.aborted) return;

      const totalPending = get().pendingAutoOrders.length;
      const parts = [
        totalPending > 0 ? `Da confermare: ${totalPending}` : null,
        staged > 0 ? `Recuperati: ${staged}` : null,
        duplicates > 0 ? `Già presenti: ${duplicates}` : null,
        stillFailed.length > 0 ? `Non letti: ${stillFailed.length}` : null,
      ].filter(Boolean);

      set({
        autoIsRunning: false,
        autoPhase: stillFailed.length > 0 && staged === 0 ? "error" : "done",
        autoProgress: 100,
        autoCurrentFilename: "",
        autoFinishedUnseen: true,
        autoLastSummary: parts.length > 0 ? parts.join(" • ") : null,
        autoLastError: null,
        autoFailedItems: stillFailed,
        autoFailuresModalOpen: stillFailed.length > 0,
      });
    })();
  },

  cancelAutoOutlook: () => {
    if (!get().autoIsRunning) return;
    autoAbortController?.abort();
    autoAbortController = null;
    set({
      autoIsRunning: false,
      autoPhase: "idle",
      autoProgress: 0,
      autoCurrentFilename: "",
      autoFinishedUnseen: false,
      autoLastSummary: "Auto Outlook annullato.",
      autoLastError: null,
    });
  },

  startAutoOutlook: (daysBack) => {
    if (get().autoIsRunning) return;
    const safeDays = Math.max(1, Math.min(365, Math.floor(daysBack) || 1));
    const categoryName = "Last Import";
    const controller = new AbortController();
    autoAbortController = controller;

    set({
      autoIsRunning: true,
      autoPhase: "scanning",
      autoProgress: 8,
      autoProcessed: 0,
      autoTotal: 0,
      autoCurrentFilename: "Scansione Outlook in corso…",
      autoFinishedUnseen: false,
      autoLastSummary: null,
      autoLastError: null,
    });

    void (async () => {
      try {
        const res = await scanOutlookOrderPdfs(safeDays, "bricoclass@live.it");
        const allowedDomains = getSavedClientDomains();
        const ignoredKeys = getIgnoredOutlookKeys();
        const existingPendingHashes = new Set(
          get().pendingAutoOrders.map((p) => p.sourceHash)
        );

        const eligible: Array<{
          entryId: string;
          filename: string;
          base64: string;
          sourceHash: string;
          subject: string;
          senderEmail: string;
          receivedIso: string;
        }> = [];

        set({ autoProgress: 18, autoCurrentFilename: "Filtro allegati PDF…" });

        for (const item of res.items) {
          const sourceHash = await computeBase64Hash(item.base64);
          const itemKey = `${item.entry_id}::${item.filename}`;
          const hasCat = item.categories.some(
            (c) => c.toLowerCase() === categoryName.toLowerCase()
          );
          if (hasCat) continue;
          if (ignoredKeys.has(itemKey) || ignoredKeys.has(sourceHash)) continue;
          if (existingPendingHashes.has(sourceHash)) continue;

          const dup = await findDuplicateClientOrder({
            sourceHash,
            orderNumber: "",
            clientName: "",
          });
          if (dup) continue;

          const classified = classifyOutlookPdfCandidate({
            senderEmail: item.sender_email,
            senderName: item.sender_name,
            subject: item.subject,
            filename: item.filename,
            allowedDomains,
            useDomainFilter: true,
            useSmartScan: true,
          });
          if (classified.classification === "filtered_out") continue;

          existingPendingHashes.add(sourceHash);
          eligible.push({
            entryId: item.entry_id,
            filename: item.filename,
            base64: item.base64,
            sourceHash,
            subject: item.subject,
            senderEmail: item.sender_email,
            receivedIso: item.received_iso,
          });
        }

        if (eligible.length === 0) {
          set({
            autoIsRunning: false,
            autoPhase: "done",
            autoProgress: 100,
            autoProcessed: 0,
            autoTotal: 0,
            autoCurrentFilename: "",
            autoFinishedUnseen: true,
            autoLastSummary: `Nessun nuovo ordine trovato in Outlook (ultimi ${safeDays}g).`,
            autoLastError: null,
          });
          return;
        }

        set({
          autoPhase: "extracting",
          autoTotal: eligible.length,
          autoProcessed: 0,
          autoProgress: 20,
        });

        let processed = 0;
        let staged = 0;
        let duplicates = 0;
        let errors = 0;
        let lastError: string | null = null;
        const failedItems: AutoOutlookFailedItem[] = [];

        for (const item of eligible) {
          if (controller.signal.aborted) break;
          set({ autoCurrentFilename: item.filename });

          if (processed > 0 && eligible.length > 4) {
            await new Promise((r) => setTimeout(r, 1500));
          }
          if (controller.signal.aborted) break;

          let extracted: ExtractedClientOrder | null = null;
          let itemError: string | null = null;
          const MAX_OUTER_ATTEMPTS = 3;

          for (let attemptIdx = 1; attemptIdx <= MAX_OUTER_ATTEMPTS; attemptIdx++) {
            if (controller.signal.aborted) break;
            try {
              extracted = await extractClientOrderFromPdfBase64({
                base64: item.base64,
                filename: item.filename,
                signal: controller.signal,
                onRetry: ({ attempt, maxRetries, waitSec, reason }) => {
                  if (controller.signal.aborted) return;
                  set({
                    autoCurrentFilename: `${item.filename} (${reason} — tentativo ${attempt}/${maxRetries} tra ${waitSec}s…)`,
                  });
                },
              });
              itemError = null;
              break;
            } catch (err) {
              if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
                break;
              }
              itemError = err instanceof Error ? err.message : String(err);
              const isRetryable = /503|502|504|429|sovraccar|overload|high demand|timeout|network|fetch/i.test(itemError);
              if (isRetryable && attemptIdx < MAX_OUTER_ATTEMPTS) {
                const waitSec = attemptIdx * 2;
                set({
                  autoCurrentFilename: `${item.filename} (nuovo tentativo ${attemptIdx + 1}/${MAX_OUTER_ATTEMPTS} tra ${waitSec}s…)`,
                });
                await new Promise((r) => setTimeout(r, waitSec * 1000));
                continue;
              }
              break;
            }
          }

          if (controller.signal.aborted) break;

          if (extracted) {
            try {
              const dup = await findDuplicateClientOrder({
                sourceHash: item.sourceHash,
                orderNumber: extracted.orderNumber,
                clientName: extracted.clientName,
              });

              if (dup) {
                duplicates++;
              } else {
                const newPending: PendingAutoOrder = {
                  id: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                  filename: item.filename,
                  base64: item.base64,
                  sourceHash: item.sourceHash,
                  outlookEntryId: item.entryId,
                  subject: item.subject,
                  senderEmail: item.senderEmail,
                  receivedIso: item.receivedIso,
                  categoryName,
                  extracted,
                };
                set((s) => ({
                  pendingAutoOrders: [newPending, ...s.pendingAutoOrders],
                }));
                staged++;
              }
            } catch (err) {
              errors++;
              lastError = err instanceof Error ? err.message : String(err);
              failedItems.push({
                id: `fail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                entryId: item.entryId,
                filename: item.filename,
                base64: item.base64,
                sourceHash: item.sourceHash,
                subject: item.subject,
                senderEmail: item.senderEmail,
                receivedIso: item.receivedIso,
                categoryName,
                error: lastError,
                attempts: MAX_OUTER_ATTEMPTS,
              });
            }
          } else {
            errors++;
            lastError = itemError || "Errore sconosciuto durante la lettura del PDF.";
            failedItems.push({
              id: `fail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              entryId: item.entryId,
              filename: item.filename,
              base64: item.base64,
              sourceHash: item.sourceHash,
              subject: item.subject,
              senderEmail: item.senderEmail,
              receivedIso: item.receivedIso,
              categoryName,
              error: lastError,
              attempts: MAX_OUTER_ATTEMPTS,
            });
          }

          processed++;
          const pct = Math.min(
            99,
            Math.round(20 + (processed / eligible.length) * 80)
          );
          set({
            autoProcessed: processed,
            autoProgress: pct,
            autoLastError: null,
          });
        }

        if (controller.signal.aborted) {
          return;
        }

        const parts = [
          staged > 0 ? `Da confermare: ${staged}` : "Nessun nuovo ordine da confermare",
          duplicates > 0 ? `Già presenti: ${duplicates}` : null,
          errors > 0 ? `Non letti: ${errors}` : null,
        ].filter(Boolean);

        set({
          autoIsRunning: false,
          autoPhase: errors > 0 && staged === 0 ? "error" : "done",
          autoProgress: 100,
          autoCurrentFilename: "",
          autoFinishedUnseen: true,
          autoLastSummary: parts.join(" • "),
          autoLastError: null,
          autoFailedItems: failedItems,
          autoFailuresModalOpen: failedItems.length > 0,
        });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        set({
          autoIsRunning: false,
          autoPhase: "error",
          autoProgress: 100,
          autoCurrentFilename: "",
          autoFinishedUnseen: true,
          autoLastSummary: null,
          autoLastError: message,
        });
      } finally {
        if (autoAbortController === controller) {
          autoAbortController = null;
        }
      }
    })();
  },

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

// Mantiene sincronizzato lo store leggero usato dalla TopNavBar senza appesantire il bundle iniziale.
useClientOrderImportStore.subscribe((state) => {
  useAutoOutlookIndicatorStore.getState().setIndicator({
    isRunning: state.autoIsRunning,
    progress: state.autoProgress,
    finishedUnseen: state.autoFinishedUnseen,
    pendingCount: state.pendingAutoOrders.length,
  });
});

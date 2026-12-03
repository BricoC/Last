import { create } from "zustand";
import { isTauri } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { hasAnyUnsavedChanges, runAllWindowCloseGuards } from "@/shared/stores/useWindowStore";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "up-to-date"
  | "error";

interface AppUpdaterState {
  status: UpdaterStatus;
  currentVersion: string;
  newVersion: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  downloadProgress: number; // 0 - 100
  errorMessage: string | null;
  isModalOpen: boolean;
  pendingUpdate: Update | null;

  init: () => Promise<void>;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  downloadAndInstall: () => Promise<void>;
  restartApp: () => Promise<void>;
  openModal: () => void;
  dismissModal: () => void;
}

export const useAppUpdaterStore = create<AppUpdaterState>((set, get) => ({
  status: "idle",
  currentVersion: "",
  newVersion: null,
  releaseDate: null,
  releaseNotes: null,
  downloadProgress: 0,
  errorMessage: null,
  isModalOpen: false,
  pendingUpdate: null,

  init: async () => {
    if (isTauri()) {
      try {
        const ver = await getVersion();
        set({ currentVersion: ver });
      } catch (e) {
        console.warn("[AppUpdater] Impossibile recuperare getVersion:", e);
      }
    }
  },

  checkForUpdates: async (silent = true) => {
    if (!isTauri()) {
      if (!silent) set({ status: "up-to-date", errorMessage: null });
      return;
    }

    const currentStatus = get().status;
    if (currentStatus === "checking" || currentStatus === "downloading") {
      return;
    }
    if (currentStatus === "ready" && silent) {
      return;
    }

    const hadReadyUpdate = currentStatus === "ready" && get().pendingUpdate !== null;
    set({ status: "checking", errorMessage: null });

    try {
      const prevUpdate = get().pendingUpdate;
      const update = await check();

      if (update && update.available) {
        if (hadReadyUpdate && prevUpdate && update.version === get().newVersion) {
          void update.close().catch(() => {});
          set({ status: "ready", errorMessage: null });
          return;
        }
        if (prevUpdate && prevUpdate !== update) {
          void prevUpdate.close().catch(() => {});
        }
        set({
          pendingUpdate: update,
          newVersion: update.version,
          releaseDate: update.date || null,
          releaseNotes: update.body || null,
          status: "available",
        });

        // Scarica e prepara silenziosamente in background in stile Windows Update
        await get().downloadAndInstall();
      } else {
        if (prevUpdate) {
          void prevUpdate.close().catch(() => {});
        }
        set({ status: "up-to-date", pendingUpdate: null });
      }
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn("[AppUpdater] Controllo aggiornamenti:", msg);
      if (hadReadyUpdate) {
        set({ status: "ready", errorMessage: silent ? null : msg });
      } else if (silent) {
        // In modalità automatica silenziosa non disturbare l'utente se non c'è connessione o mancano release
        set({ status: "idle", errorMessage: null });
      } else {
        set({ status: "error", errorMessage: msg });
      }
    }
  },

  downloadAndInstall: async () => {
    const { pendingUpdate } = get();
    if (!pendingUpdate) return;

    set({ status: "downloading", downloadProgress: 0, errorMessage: null });

    try {
      let downloaded = 0;
      let total = 0;

      // Scarica solamente il pacchetto in memoria/cache senza forzare l'installazione o il riavvio
      await pendingUpdate.download((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength || 0;
          set({ downloadProgress: 0 });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            const pct = Math.min(Math.round((downloaded / total) * 100), 99);
            set({ downloadProgress: pct });
          }
        } else if (event.event === "Finished") {
          set({ downloadProgress: 100 });
        }
      });

      // Download completato con successo: rimane in standby, pronto per quando l'utente decide di aggiornare
      set({
        status: "ready",
        downloadProgress: 100,
        isModalOpen: false, // Non forzare popup invasivi
      });
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[AppUpdater] Errore download aggiornamento:", msg);
      set({ status: "error", errorMessage: msg });
    }
  },

  restartApp: async () => {
    if (!isTauri()) return;
    try {
      if (hasAnyUnsavedChanges()) {
        const allowed = await runAllWindowCloseGuards();
        if (!allowed) return;
      }
      const { pendingUpdate } = get();
      if (pendingUpdate) {
        // Applica l'aggiornamento scaricato e riavvia l'app
        await pendingUpdate.install({ restartAfterInstall: true });
      } else {
        await relaunch();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[AppUpdater] Errore applicazione aggiornamento:", msg);
      set({ status: "error", errorMessage: msg });
    }
  },

  openModal: () => set({ isModalOpen: true }),
  dismissModal: () => set({ isModalOpen: false }),
}));


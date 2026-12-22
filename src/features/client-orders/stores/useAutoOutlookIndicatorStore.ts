import { create } from "zustand";

interface AutoOutlookIndicatorState {
  isRunning: boolean;
  progress: number;
  finishedUnseen: boolean;
  pendingCount: number;
  setIndicator: (partial: Partial<Omit<AutoOutlookIndicatorState, "setIndicator" | "markSeen">>) => void;
  markSeen: () => void;
}

export const useAutoOutlookIndicatorStore = create<AutoOutlookIndicatorState>((set) => ({
  isRunning: false,
  progress: 0,
  finishedUnseen: false,
  pendingCount: 0,
  setIndicator: (partial) => set(partial),
  markSeen: () =>
    set((s) =>
      s.finishedUnseen
        ? {
            finishedUnseen: false,
            progress: s.isRunning ? s.progress : 0,
          }
        : s
    ),
}));

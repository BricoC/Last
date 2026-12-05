// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetOutboxSummary,
  mockFlushAllPendingOutbox,
  mockLoadManagementConfig,
  mockFetchCloudMonitorSnapshot,
  mockLoadBackupConfig,
  mockGetCategoryRecordCounts,
  mockListBackups,
  mockPullBackupSettings,
} = vi.hoisted(() => ({
  mockGetOutboxSummary: vi.fn(),
  mockFlushAllPendingOutbox: vi.fn(),
  mockLoadManagementConfig: vi.fn(),
  mockFetchCloudMonitorSnapshot: vi.fn(),
  mockLoadBackupConfig: vi.fn(),
  mockGetCategoryRecordCounts: vi.fn(),
  mockListBackups: vi.fn(),
  mockPullBackupSettings: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async () => null),
}));

vi.mock("@/shared/stores/useUserStore", () => ({
  useUserStore: () => ({
    currentUser: { id: "u1", name: "Admin", is_admin: true, can_manage_backups: true },
  }),
}));

vi.mock("@/shared/data-layer/offlineOutbox", () => ({
  getOutboxSummary: () => mockGetOutboxSummary(),
}));

vi.mock("@/shared/data-layer/unifiedOutboxRunner", () => ({
  flushAllPendingOutbox: () => mockFlushAllPendingOutbox(),
}));

vi.mock("../cloudMonitorService", () => ({
  loadManagementConfig: () => mockLoadManagementConfig(),
  saveManagementConfig: vi.fn(async () => ({ hasToken: false, accessToken: "", expiresAt: "" })),
  fetchCloudMonitorSnapshot: (...args: unknown[]) => mockFetchCloudMonitorSnapshot(...args),
}));

vi.mock("../services/backupService", () => ({
  BACKUP_CATEGORIES: [
    { id: "ddt", label: "DDT", description: "Documenti", tables: ["ddt_documents"] },
    { id: "clients", label: "Clienti", description: "Anagrafica", tables: ["clients"] },
  ],
  DEFAULT_MAX_HISTORY: 10,
  loadBackupConfig: () => mockLoadBackupConfig(),
  saveBackupConfig: vi.fn(),
  getCategoryRecordCounts: () => mockGetCategoryRecordCounts(),
  selectBackupFolder: vi.fn(async () => null),
  selectBackupFile: vi.fn(async () => null),
  openFolderInExplorer: vi.fn(),
  listBackups: () => mockListBackups(),
  executeFullDatabaseBackup: vi.fn(async () => ({ success: true, filePath: "C:\\b.db" })),
  executeModularBackup: vi.fn(async () => ({ success: true, filePath: "C:\\b.lastbackup" })),
  inspectBackupFile: vi.fn(async () => ({ isDatabaseFile: false, package: null })),
  restoreDatabaseFile: vi.fn(async () => ({ success: true })),
  restorePartialDatabaseAreas: vi.fn(async () => ({ success: true, restoredRows: 0 })),
  restoreModularBackup: vi.fn(async () => ({ success: true, restoredCounts: {} })),
  getLocalBackupDate: () => "2026-12-05",
  pullBackupSettingsFromSupabase: () => mockPullBackupSettings(),
  cleanOldBackups: vi.fn(async () => 0),
  deleteBackupFile: vi.fn(async () => true),
  inspectBackupFullReport: vi.fn(async () => null),
  getDefaultDesktopFolder: vi.fn(async () => "C:\\Desktop"),
}));

vi.mock("../services/cloudForceRestoreService", () => ({
  forceRestoreCategoriesToCloud: vi.fn(async () => ({ ok: true, errors: [] })),
  markPendingCloudForceRestore: vi.fn(),
}));

import { CloudMonitorPanel } from "../CloudMonitorPanel";
import { BackupSettingsPanel } from "../BackupSettingsPanel";

describe("Settings UI: CloudMonitorPanel & BackupSettingsPanel", () => {
  beforeEach(() => {
    mockLoadManagementConfig.mockResolvedValue({ hasToken: false, accessToken: "", expiresAt: "" });
    mockFetchCloudMonitorSnapshot.mockResolvedValue({
      isOnline: true,
      checkedAt: new Date("2026-12-05T08:00:00Z"),
      projectUrl: "https://example.supabase.co",
      projectRef: "example",
      hasManagementToken: false,
      cloudMetrics: null,
      tables: [],
      realtimeConnected: true,
    });
    mockGetOutboxSummary.mockResolvedValue({
      totalPending: 2,
      totalConflicts: 1,
      byEntity: [{ entity: "ddt", pending: 2, conflicts: 1 }],
    });
    mockFlushAllPendingOutbox.mockResolvedValue({
      summaryBefore: { totalPending: 2, totalConflicts: 1, byEntity: [] },
      summaryAfter: { totalPending: 1, totalConflicts: 1, byEntity: [] },
      results: { ddt: "ok", quote: "error" },
    });

    mockLoadBackupConfig.mockReturnValue({
      folderPath: "C:\\Backups",
      autoDailyEnabled: true,
      autoBackupType: "modular",
      autoCategories: ["ddt", "clients"],
      maxHistory: 10,
      lastRunDate: "2026-12-05",
      lastRunTimestamp: null,
      lastRunBy: "Admin",
    });
    mockGetCategoryRecordCounts.mockResolvedValue({ ddt: 42, clients: 15 });
    mockListBackups.mockResolvedValue([]);
    mockPullBackupSettings.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("CloudMonitorPanel displays outbox counters and shows error banner when manual flush fails partially", async () => {
    const user = userEvent.setup();
    render(<CloudMonitorPanel />);

    expect(await screen.findByText(/2 in attesa · 1 conflitti/i)).toBeTruthy();
    const flushBtn = screen.getByRole("button", { name: /Svuota Coda Ora/i });
    expect((flushBtn as HTMLButtonElement).disabled).toBe(false);

    await user.click(flushBtn);

    await waitFor(() => {
      expect(mockFlushAllPendingOutbox).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/Invio parziale o non riuscito per: quote/i)).toBeTruthy();
  });

  it("BackupSettingsPanel renders configured folder, category counts, and backup action", async () => {
    render(<BackupSettingsPanel />);

    expect(await screen.findByDisplayValue("C:\\Backups")).toBeTruthy();
    expect(await screen.findByText("42 record")).toBeTruthy();
    expect(await screen.findByText("15 record")).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetRecentDdts, mockSaveDraft, mockEmitDefinitiveDdt } = vi.hoisted(() => ({
  mockGetRecentDdts: vi.fn(),
  mockSaveDraft: vi.fn(),
  mockEmitDefinitiveDdt: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
}));

vi.mock("../services/ddtRepository", () => ({
  ddtRepository: {
    getAvailableYears: vi.fn(async () => [2026]),
    getRecentDdts: (...args: unknown[]) => mockGetRecentDdts(...args),
    getTrashCount: vi.fn(async () => 0),
    getNextAvailableNumber: vi.fn(async () => 42),
    getNextDocNumberWithCloud: vi.fn(async () => 42),
    getMissingDocNumbers: vi.fn(async () => []),
    getDdtById: vi.fn(async () => null),
    saveDraft: (...args: unknown[]) => mockSaveDraft(...args),
    emitDefinitiveDdt: (...args: unknown[]) => mockEmitDefinitiveDdt(...args),
    getRemoteMaxNumber: vi.fn(async () => 41),
  },
}));

vi.mock("../services/ddtCloudPushService", () => ({
  ddtCloudPushService: {
    checkNumberAvailabilityOnCloud: vi.fn(async () => "available"),
    getRemoteMaxDocNumber: vi.fn(async () => 41),
    pushPendingDdts: vi.fn(async () => ({ pushed: 0, deleted: 0, errors: 0 })),
  },
}));

vi.mock("../services/ddtIncrementalSyncService", () => ({
  ddtIncrementalSyncService: {
    syncNow: vi.fn(async () => ({ newHeadersCount: 0, newLinesCount: 0, backupPath: null })),
    syncNewDdtsFromSupabase: vi.fn(async () => ({ newHeadersCount: 0, newLinesCount: 0, backupPath: null })),
  },
}));

vi.mock("../services/ddtNavigation", () => ({
  subscribeToOpenDdt: () => () => {},
  subscribeToCreateDdtFromOrder: () => () => {},
}));

vi.mock("../services/ddtSnapshotService", () => ({
  ensureDdtBaseSnapshotFromLocal: vi.fn(async () => {}),
}));

vi.mock("@/features/clients/services/clientRepository", () => ({
  clientRepository: { getClients: vi.fn(async () => []), upsertFromDdt: vi.fn(async () => {}) },
}));

vi.mock("@/shared/stores/useWindowStore", () => ({
  registerWindowCloseGuard: () => () => {},
  registerDirtyCheck: () => () => {},
  useWindowStore: Object.assign(() => ({ openWindow: vi.fn() }), {
    getState: () => ({ setWindowToast: vi.fn() }),
  }),
}));

vi.mock("../components/DDTStudioHeader", () => ({
  DDTStudioHeader: (props: { onSaveDraft: () => void; onEmitDefinitive: () => void }) => (
    <div data-testid="ddt-header">
      <button type="button" onClick={props.onSaveDraft}>
        Salva Bozza
      </button>
      <button type="button" onClick={props.onEmitDefinitive}>
        Emetti Definitivo
      </button>
    </div>
  ),
}));

vi.mock("../components/DDTStudioSidebar", () => ({
  DDTStudioSidebar: (props: { ddtList?: Array<{ id: string; client_name: string }> }) => (
    <div data-testid="ddt-sidebar">
      {(props.ddtList ?? []).map((d) => (
        <span key={d.id}>{d.client_name}</span>
      ))}
    </div>
  ),
}));

import React from "react";
vi.mock("../components/DDTClienteCard", () => ({ DDTClienteCard: () => <div data-testid="ddt-cliente" /> }));
vi.mock("../components/DDTArticoliTable", () => ({
  DDTArticoliTable: React.forwardRef(() => <div data-testid="ddt-articoli" />),
}));
vi.mock("../components/DDTFinancialBar", () => ({ DDTFinancialBar: () => <div data-testid="ddt-financial" /> }));
vi.mock("../components/DDTLogisticaCard", () => ({ DDTLogisticaCard: () => <div data-testid="ddt-logistica" /> }));
vi.mock("../document/DDTA4Document", () => ({ DDTA4Document: () => null }));
vi.mock("../components/DDTArticoliSearchModal", () => ({ DDTArticoliSearchModal: () => null }));
vi.mock("../components/DdtStudioModals", () => ({ DdtStudioModals: () => null }));

import { DDTStudioPage } from "../DDTStudioPage";

describe("DDTStudioPage UI", () => {
  beforeEach(() => {
    mockGetRecentDdts.mockResolvedValue([
      {
        id: "ddt-100",
        doc_number: 41,
        year: 2026,
        doc_date: "2026-12-05",
        client_name: "CLIENTE ARCHIVIO SRL",
        status: "emesso",
        total_document_subunits: 12200,
        sync_status: "synced",
      },
    ]);
    mockSaveDraft.mockResolvedValue({
      doc: { id: "draft-1", doc_number: null, year: 2026, doc_date: "2026-12-05", client_name: "", status: "bozza", updated_at: "2026-12-05T08:00:00Z" },
      items: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("mounts DDT Studio, loads recent DDTs in sidebar, and triggers saveDraft", async () => {
    const user = userEvent.setup();
    render(<DDTStudioPage windowId="ddt-studio" />);

    expect(await screen.findByText("CLIENTE ARCHIVIO SRL")).toBeTruthy();
    expect(screen.getByTestId("ddt-header")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Salva Bozza/i }));
    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    });
  });
});

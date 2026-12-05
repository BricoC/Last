// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetGeneralItems, mockGetClientItems, mockGetDistinctClients } = vi.hoisted(() => ({
  mockGetGeneralItems: vi.fn(),
  mockGetClientItems: vi.fn(),
  mockGetDistinctClients: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
}));

vi.mock("@/shared/stores/useUserStore", () => ({
  useUserStore: () => ({
    currentUser: { id: "u1", name: "Admin", is_admin: true, can_edit_price_lists: true },
  }),
}));

vi.mock("@/shared/stores/useWindowStore", () => ({
  registerWindowCloseGuard: () => () => {},
  registerDirtyCheck: () => () => {},
  useWindowStore: Object.assign(() => ({ openWindow: vi.fn(), updateWindowTitle: vi.fn() }), {
    getState: () => ({ updateWindowTitle: vi.fn() }),
  }),
}));

vi.mock("@/shared/easter-eggs/useEasterEggStore", () => ({
  useEasterEggStore: () => ({ openMgsCodec: vi.fn(), triggerNier: vi.fn() }),
}));

vi.mock("../services/priceListRepository", () => ({
  priceListRepository: {
    searchGeneral: (...args: unknown[]) => mockGetGeneralItems(...args),
    getGeneralItems: (...args: unknown[]) => mockGetGeneralItems(...args),
    getGeneralCount: vi.fn(async () => 2),
    getDistinctGeneralSuppliers: vi.fn(async () => ["BOSCH", "FACAL"]),
    getLatestGeneralUpdatedAt: vi.fn(async () => "2026-12-05T08:00:00Z"),
    getLastModificationTime: vi.fn(async () => "2026-12-05T08:00:00Z"),
    getTrashCount: vi.fn(async () => 0),
    getGeneralTrashCount: vi.fn(async () => 0),
    searchClientPrices: (...args: unknown[]) => mockGetClientItems(...args),
    getClientPriceItems: (...args: unknown[]) => mockGetClientItems(...args),
    getClientPriceCount: vi.fn(async () => 1),
    getDistinctClients: () => mockGetDistinctClients(),
    getClientTrashCount: vi.fn(async () => 0),
    saveGeneralBatch: vi.fn(async () => {}),
    saveClientBatch: vi.fn(async () => {}),
  },
}));

vi.mock("../services/priceListSyncService", () => ({
  priceListSyncService: {
    syncAll: vi.fn(async () => {}),
    syncIncrementalGeneralFromSupabase: vi.fn(async () => 0),
    syncIncrementalClientiFromSupabase: vi.fn(async () => 0),
    syncIncrementalClientsFromSupabase: vi.fn(async () => 0),
    downloadIncrementalGeneral: vi.fn(async () => 0),
    downloadIncrementalClients: vi.fn(async () => 0),
    retryPendingChanges: vi.fn(async () => {}),
  },
}));

vi.mock("@/features/orders/services/orderRepository", () => ({
  orderRepository: {
    getSuppliers: vi.fn(async () => ["BOSCH"]),
    getAllSuppliers: vi.fn(async () => ["BOSCH"]),
  },
}));

vi.mock("@/features/invoices/ElectronicInvoicesPage", () => ({
  ElectronicInvoicesPage: () => null,
}));

vi.mock("../components/ItemPriceHistoryModal", () => ({ ItemPriceHistoryModal: () => null }));
vi.mock("../components/PriceListTrashModal", () => ({ PriceListTrashModal: () => null }));
vi.mock("../components/CustomerPriceListTrashModal", () => ({ CustomerPriceListTrashModal: () => null }));

import { ProductListPage } from "../ProductListPage";
import { CustomerPriceListPage } from "../CustomerPriceListPage";

describe("PriceLists UI: ProductListPage & CustomerPriceListPage", () => {
  beforeEach(() => {
    mockGetGeneralItems.mockResolvedValue([
      {
        id: "gen_1",
        codice: "ART-001",
        descrizione: "TRAPANO AVVITATORE 18V",
        fornitore: "BOSCH",
        prezzo_acquisto: 80,
        prezzo_vendita: 120,
        ricarico: 50,
        sconto: 0,
        iva: 22,
        um: "PZ",
        sync_status: "synced",
      },
      {
        id: "gen_2",
        codice: "ART-002",
        descrizione: "SCALA ALLUMINIO 5 GRADINI",
        fornitore: "FACAL",
        prezzo_acquisto: 50,
        prezzo_vendita: 75,
        ricarico: 50,
        sconto: 0,
        iva: 22,
        um: "PZ",
        sync_status: "synced",
      },
    ]);
    mockGetDistinctClients.mockResolvedValue(["CLIENTE BETA SRL"]);
    mockGetClientItems.mockResolvedValue([
      {
        id: "cli_1",
        cliente: "CLIENTE BETA SRL",
        codice: "C-10",
        descrizione: "GUANTI DA LAVORO SPECIALI",
        fornitore: "BETA",
        prezzo_acquisto: 3,
        prezzo_vendita: 5,
        ricarico: 66.67,
        sconto: 0,
        iva: 22,
        um: "PA",
        sync_status: "synced",
      },
    ]);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("ProductListPage loads general price list items and filters them by search query", async () => {
    const user = userEvent.setup();
    render(<ProductListPage windowId="price-list" />);

    expect(await screen.findByText("TRAPANO AVVITATORE 18V")).toBeTruthy();
    expect(screen.getByText("SCALA ALLUMINIO 5 GRADINI")).toBeTruthy();

    const searchInput = screen.getByPlaceholderText(/Cerca/i);
    await user.type(searchInput, "TRAPANO");

    expect(screen.getByText("TRAPANO AVVITATORE 18V")).toBeTruthy();
    expect(screen.queryByText("SCALA ALLUMINIO 5 GRADINI")).toBeNull();
  });

  it("CustomerPriceListPage loads client price list items and displays customer row", async () => {
    render(<CustomerPriceListPage windowId="customer-price-list" />);

    expect(await screen.findByText("GUANTI DA LAVORO SPECIALI")).toBeTruthy();
    expect(screen.getAllByText("CLIENTE BETA SRL").length).toBeGreaterThan(0);
  });
});

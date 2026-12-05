// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSaveQuote, mockListQuotes } = vi.hoisted(() => ({
  mockSaveQuote: vi.fn(),
  mockListQuotes: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
}));

vi.mock("@/shared/stores/useWindowStore", () => ({
  registerWindowCloseGuard: () => () => {},
  registerDirtyCheck: () => () => {},
  useWindowStore: () => ({ openWindow: vi.fn() }),
}));

vi.mock("../services/quoteRepository", () => ({
  quoteRepository: {
    getQuotes: () => mockListQuotes(),
    listQuotes: () => mockListQuotes(),
    getTrashCount: vi.fn(async () => 0),
    countTrash: vi.fn(async () => 0),
    saveDraft: (...args: unknown[]) => mockSaveQuote(...args),
    saveQuote: (...args: unknown[]) => mockSaveQuote(...args),
    deleteQuote: vi.fn(),
    convertToDdt: vi.fn(),
  },
}));

vi.mock("../services/quoteSyncService", () => ({
  QuoteSyncService: {
    syncAll: vi.fn(async () => {}),
    pullTrashQuotes: vi.fn(async () => 0),
    retryPendingChanges: vi.fn(async () => {}),
    getLastRetryError: () => null,
  },
}));

vi.mock("@/features/orders/services/orderRepository", () => ({
  orderRepository: {
    getSuppliers: vi.fn(async () => []),
    getAllSuppliers: vi.fn(async () => []),
  },
}));

vi.mock("../utils/quoteExportManager", () => ({
  exportQuotePdf: vi.fn(async () => {}),
  copyQuotePdfToClipboard: vi.fn(async () => {}),
}));

vi.mock("../components/QuoteStudioHeader", () => ({
  QuoteStudioHeader: (props: { onSave: () => void; message?: string }) => (
    <div data-testid="quote-header">
      <button type="button" onClick={props.onSave}>
        Salva Preventivo
      </button>
      {props.message ? <span>{props.message}</span> : null}
    </div>
  ),
}));

vi.mock("../components/QuoteKpiBanner", () => ({ QuoteKpiBanner: () => <div data-testid="quote-kpi" /> }));
vi.mock("../components/QuoteClientFields", () => ({ QuoteClientFields: () => <div data-testid="quote-client" /> }));
vi.mock("../components/QuoteItemsGrid", () => ({ QuoteItemsGrid: () => <div data-testid="quote-items" /> }));
vi.mock("../components/QuoteArchiveSidebar", () => ({ QuoteArchiveSidebar: () => null }));
vi.mock("../components/QuoteItemSearchPanel", () => ({ QuoteItemSearchPanel: () => null }));
vi.mock("../components/QuoteTrashModal", () => ({ QuoteTrashModal: () => null }));
vi.mock("../document/QuoteA4Preview", () => ({ QuoteA4Preview: () => null }));

import { QuoteStudioPage } from "../QuoteStudioPage";

describe("QuoteStudioPage UI", () => {
  beforeEach(() => {
    mockListQuotes.mockResolvedValue([]);
    mockSaveQuote.mockResolvedValue({
      id: "q-new",
      quote_number: null,
      year: 2026,
      quote_date: "2026-12-05",
      status: "bozza",
      client_name: "CLIENTE TEST",
      client_phones: [],
      subject: "",
      global_discount_pct: "0",
      validity_days: 30,
      total_taxable_subunits: 0,
      total_vat_subunits: 0,
      total_document_subunits: 0,
      total_cost_subunits: 0,
      total_profit_subunits: 0,
      items: [],
      created_at: "2026-12-05T08:00:00Z",
      updated_at: "2026-12-05T08:00:00Z",
      updated_by: "tester",
      sync_status: "pending",
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("mounts QuoteStudioPage and saves draft via QuoteStudioHeader", async () => {
    const user = userEvent.setup();
    render(<QuoteStudioPage windowId="quote-studio" />);

    expect(await screen.findByTestId("quote-header")).toBeTruthy();
    expect(screen.getByTestId("quote-kpi")).toBeTruthy();
    expect(screen.getByTestId("quote-items")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Salva Preventivo/i }));
    await waitFor(() => {
      expect(mockSaveQuote).toHaveBeenCalledTimes(1);
    });
  });
});

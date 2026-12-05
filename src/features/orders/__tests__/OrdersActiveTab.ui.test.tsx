// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderItem } from "../types/order";

const { mockFetchOrders, mockEditingCells } = vi.hoisted(() => ({
  mockFetchOrders: vi.fn(),
  mockEditingCells: { current: [] as Array<{ rowIndex: number }> },
}));

vi.mock("ag-grid-react", () => ({
  AgGridReact: React.forwardRef((props: { rowData?: OrderItem[] }, ref: React.Ref<any>) => {
    React.useImperativeHandle(ref, () => ({
      api: {
        getEditingCells: () => mockEditingCells.current,
        forEachNode: () => {},
        applyTransaction: () => {},
        onSortChanged: () => {},
        setFilterModel: () => {},
        setQuickFilter: () => {},
        applyColumnState: () => {},
        ensureNodeVisible: () => {},
      },
    }));
    return (
      <div data-testid="ag-grid-mock">
        {(props.rowData || [])
          .filter((r) => !r.isNew && r.description)
          .map((r) => (
            <div key={r._rowKey || r.id} data-testid="order-row">
              {r.supplier_name} — {r.description}
            </div>
          ))}
      </div>
    );
  }),
}));

vi.mock("ag-grid-community/styles/ag-grid.css", () => ({}));
vi.mock("ag-grid-community/styles/ag-theme-alpine.css", () => ({}));

vi.mock("../services/orderSupabaseService", () => ({
  orderSupabaseService: {
    fetchOrders: (...args: unknown[]) => mockFetchOrders(...args),
    cleanId: (id: unknown) => String(id ?? ""),
    recentlyPushedRemoteIds: new Set<string>(),
    saveOrder: vi.fn(),
    moveToTrash: vi.fn(),
    archiveOrders: vi.fn(),
    updateCellHighlight: vi.fn(),
    reorderArticles: vi.fn(),
  },
}));

vi.mock("../services/orderEmailService", () => ({
  orderEmailService: { sendOrderEmail: vi.fn() },
}));

import { OrdersActiveTab } from "../components/OrdersActiveTab";

const makeOrder = (id: string, supplier: string, desc: string): OrderItem => ({
  _rowKey: id,
  id,
  supabase_id: id,
  order_date: "2026-12-05",
  supplier_name: supplier,
  article_code: "A1",
  description: desc,
  quantity: "2",
  price: "10.00",
  ordered_date: null,
  notes: "",
  user_name: "Operatore",
  is_archived: false,
  is_deleted: false,
  highlights: {},
  created_at: "2026-12-05T08:00:00Z",
  updated_at: "2026-12-05T08:00:00Z",
  sync_status: "synced",
});

describe("OrdersActiveTab UI", () => {
  beforeEach(() => {
    mockEditingCells.current = [];
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("loads orders and reloads on orders-data-updated unless a cell is being edited", async () => {
    let phase = 0;
    mockFetchOrders.mockImplementation(async () =>
      phase === 0
        ? [makeOrder("o1", "Fornitore Uno", "VITE M6")]
        : [makeOrder("o1", "Fornitore Uno", "VITE M6"), makeOrder("o2", "Fornitore Due", "BULLONE M8")]
    );

    render(<OrdersActiveTab suppliers={[]} currentUser="Operatore" />);

    expect(await screen.findByText(/Fornitore Uno — VITE M6/i)).toBeTruthy();
    expect(screen.queryByText(/Fornitore Due — BULLONE M8/i)).toBeNull();

    // While editing a cell, orders-data-updated must NOT interrupt editing
    phase = 1;
    mockEditingCells.current = [{ rowIndex: 0 }];
    await act(async () => {
      window.dispatchEvent(new CustomEvent("orders-data-updated"));
    });
    expect(mockFetchOrders).toHaveBeenCalledTimes(1);

    // Once editing finishes, orders-data-updated reloads the grid
    mockEditingCells.current = [];
    await act(async () => {
      window.dispatchEvent(new CustomEvent("orders-data-updated"));
    });

    await waitFor(() => {
      expect(mockFetchOrders).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText(/Fornitore Due — BULLONE M8/i)).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../models/client";

const { mockGetClients, mockSyncAllFromSupabase } = vi.hoisted(() => ({
  mockGetClients: vi.fn(),
  mockSyncAllFromSupabase: vi.fn(),
}));

vi.mock("../services/clientRepository", () => ({
  clientRepository: {
    getClients: (search?: string) => mockGetClients(search),
    getAllAvailablePriceLists: vi.fn(async () => []),
    createClient: vi.fn(),
    updateClient: vi.fn(),
    deleteClient: vi.fn(),
    mergeClients: vi.fn(),
  },
}));

vi.mock("../services/clientSyncService", () => ({
  clientSyncService: {
    syncAllFromSupabase: () => mockSyncAllFromSupabase(),
    importMissingClientsFromDdts: vi.fn(async () => ({ added: 0 })),
    syncMergedClientToSupabase: vi.fn(async () => true),
  },
}));

vi.mock("@/shared/easter-eggs/useEasterEggStore", () => ({
  useEasterEggStore: () => ({ triggerNier: vi.fn() }),
}));

vi.mock("../components/ClientFormPanel", () => ({
  ClientFormPanel: () => null,
}));

vi.mock("../components/ClientMergeModal", () => ({
  ClientMergeModal: () => null,
}));

vi.mock("@/features/ddt-studio/components/DDTClientArticleHistoryModal", () => ({
  DDTClientArticleHistoryModal: () => null,
}));

import { ClientListPage } from "../ClientListPage";

const sampleClient = (id: string, name: string): Client => ({
  id,
  business_name: name,
  address: "Via Roma 1",
  city: "Milano",
  province: "MI",
  vat_number: "01234567890",
  is_active: true,
  destinations: [],
  phones: [],
  price_lists: [],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  updated_by: "tester",
  deleted_at: null,
  sync_status: "synced",
});

describe("ClientListPage UI", () => {
  beforeEach(() => {
    mockSyncAllFromSupabase.mockResolvedValue({ totalFetched: 0, imported: 0, matchedPriceLists: 0 });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders clients and automatically refreshes when clients-data-updated event fires", async () => {
    const initial = [sampleClient("c1", "ROSSI FERRAMENTA SRL")];
    const updated = [
      sampleClient("c1", "ROSSI FERRAMENTA SRL"),
      sampleClient("c2", "NUOVO CLIENTE CLOUD SPA"),
    ];

    let phase = 0;
    mockGetClients.mockImplementation(async (search?: string) => {
      const list = phase === 0 ? initial : updated;
      if (!search) return list;
      return list.filter((c) => c.business_name.toLowerCase().includes(search.toLowerCase()));
    });

    const user = userEvent.setup();
    render(<ClientListPage />);

    expect(await screen.findByText("ROSSI FERRAMENTA SRL")).toBeTruthy();
    expect(screen.queryByText("NUOVO CLIENTE CLOUD SPA")).toBeNull();

    // Simulate background sync updating SQLite and dispatching clients-data-updated
    phase = 1;
    await act(async () => {
      window.dispatchEvent(new CustomEvent("clients-data-updated"));
    });

    expect(await screen.findByText("NUOVO CLIENTE CLOUD SPA")).toBeTruthy();

    // Filter search box narrows down visible clients
    const searchBox = screen.getByPlaceholderText(/Cerca cliente/i);
    await user.type(searchBox, "ROSSI");
    await waitFor(() => {
      expect(screen.queryByText("NUOVO CLIENTE CLOUD SPA")).toBeNull();
      expect(screen.getByText("ROSSI FERRAMENTA SRL")).toBeTruthy();
    });
  });
});

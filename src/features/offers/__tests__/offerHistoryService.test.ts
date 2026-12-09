import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, supabaseFetchMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  supabaseFetchMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@/shared/services/supabaseSession", () => ({
  supabaseFetch: supabaseFetchMock,
}));

import {
  fetchGlobalOfferHistory,
  fetchOfferHistory,
} from "../services/offerHistoryService";

describe("offerHistoryService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invokeMock.mockResolvedValue({
      config: {
        projectUrl: "https://example.supabase.co/",
        anonKey: "anon-key",
      },
      isValid: true,
    });
  });

  it("interroga offerte_log per offer_id e local_id e normalizza i risultati", async () => {
    supabaseFetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 42,
          offer_id: 10,
          local_id: "loc-1",
          requester: "Rossi Srl",
          action: "UPDATE",
          changed_by: "Mario",
          changed_at: "2026-12-09T08:00:00Z",
          changes: {
            status: { old: "Da preparare", new: "Inviata" },
          },
        },
      ],
    });

    const result = await fetchOfferHistory({ offerId: 10, localId: "loc-1" });

    expect(result.error).toBeUndefined();
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      id: 42,
      offer_id: 10,
      local_id: "loc-1",
      requester: "Rossi Srl",
      action: "UPDATE",
      changed_by: "Mario",
      changes: {
        status: { old: "Da preparare", new: "Inviata" },
      },
    });

    const [calledUrl] = supabaseFetchMock.mock.calls[0] as [URL];
    expect(calledUrl.pathname).toBe("/rest/v1/offerte_log");
    expect(calledUrl.searchParams.get("or")).toBe('(offer_id.eq.10,local_id.eq."loc-1")');
  });

  it("segnala tableMissing se offerte_log non esiste su Supabase", async () => {
    supabaseFetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      text: async () => JSON.stringify({ code: "PGRST205", message: "Could not find the table 'public.offerte_log'" }),
    });

    const result = await fetchGlobalOfferHistory(50);

    expect(result.tableMissing).toBe(true);
    expect(result.entries).toEqual([]);
    expect(result.error).toContain("offerte_log");
  });

  it("ritorna lista vuota senza chiamare Supabase se mancano sia offerId che localId", async () => {
    const result = await fetchOfferHistory({});
    expect(result.entries).toEqual([]);
    expect(supabaseFetchMock).not.toHaveBeenCalled();
  });
});

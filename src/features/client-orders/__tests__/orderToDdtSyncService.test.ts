import { describe, expect, it } from "vitest";
import { MonetaryValue } from "@/shared/domain/monetaryValue";
import type { DdtItem } from "@/features/ddt-studio/models/ddt";
import type { ClientOrder, MatchedDdtInfo } from "../types/clientOrder";
import {
  buildDiscountProposalsForDdt,
  buildMergedOrderReference,
  findOrderDdtSyncCandidates,
} from "../services/orderToDdtSyncService";

function makeOrder(overrides: Partial<ClientOrder> = {}): ClientOrder {
  return {
    id: "ord-1",
    client_name: "CARTIERE CARRARA",
    destination_name: "Tassignano",
    order_number: "4500136268",
    customer_ref: "RDA_0011897028",
    order_date: "2026-12-16",
    requested_delivery_date: "",
    total_net: 42,
    total_gross: 51.24,
    currency: "EUR",
    payment_terms: "",
    notes: "",
    source_filename: "ord.pdf",
    source_hash: "hash",
    status: "consegnato",
    linked_ddt_numbers: "3213",
    created_at: "2026-12-16T10:00:00Z",
    updated_at: "2026-12-16T10:00:00Z",
    items: [
      {
        id: "oi-1",
        order_id: "ord-1",
        line_number: 1,
        article_code: "001UGG",
        description: "CATENA LUMINOSA DDT 3213",
        quantity: 1,
        delivered_quantity: 1,
        unit: "NR",
        unit_price: 42,
        discount_pct: "0",
        total_amount: 42,
        requested_delivery_date: "",
        notes: "",
      },
    ],
    ...overrides,
  };
}

function makeDdtItem(overrides: Partial<DdtItem> = {}): DdtItem {
  return {
    id: "di-1",
    ddt_id: "ddt-1",
    row_index: 1,
    code: "",
    description: "CATENA LUMINOSA MULTI 300LED",
    row_kind: "item",
    unit: "NR",
    quantity: "1",
    unit_price: MonetaryValue.fromSubunits(4_200_000),
    discount_pct: "0",
    net_amount: MonetaryValue.fromSubunits(4_200_000),
    vat_rate: 22,
    vat_amount: MonetaryValue.fromSubunits(924_000),
    purchase_price: MonetaryValue.fromSubunits(1_400_000),
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    updated_by: "system",
    deleted_at: null,
    sync_status: "synced",
    ...overrides,
  };
}

describe("orderToDdtSyncService", () => {
  it("individua i DDT collegati che non hanno ancora il numero d'ordine", () => {
    const ordMissing = makeOrder({ id: "o1", order_number: "4500136268" });
    const ordAlready = makeOrder({ id: "o2", order_number: "4500136298" });
    const ordCancelled = makeOrder({
      id: "o3",
      order_number: "4500136999",
      status: "annullato",
    });
    const ordWithoutPdf = makeOrder({
      id: "o4",
      order_number: "22479444",
      source_hash: "",
    });
    const ordSameAsDdt = makeOrder({
      id: "o5",
      order_number: "3239",
    });

    const matches = new Map<string, MatchedDdtInfo[]>([
      [
        "o1",
        [
          {
            id: "ddt-1",
            doc_number: "3213",
            doc_date: "2026-12-07",
            client_name: "CARTIERE CARRARA",
            order_reference: "",
          },
        ],
      ],
      [
        "o2",
        [
          {
            id: "ddt-2",
            doc_number: "3268",
            doc_date: "2026-12-14",
            client_name: "CARTIERE CARRARA",
            order_reference: "Ord. 4500136298 del 17/12/2026",
          },
        ],
      ],
      [
        "o3",
        [
          {
            id: "ddt-3",
            doc_number: "3300",
            doc_date: "2026-12-15",
            client_name: "CARTIERE CARRARA",
            order_reference: "",
          },
        ],
      ],
      [
        "o4",
        [
          {
            id: "ddt-4",
            doc_number: "3212",
            doc_date: "2026-12-07",
            client_name: "WEPA ITALIA SRL",
            order_reference: "",
          },
        ],
      ],
      [
        "o5",
        [
          {
            id: "ddt-5",
            doc_number: "3239",
            doc_date: "2026-12-10",
            client_name: "WEPA ITALIA",
            order_reference: "",
          },
        ],
      ],
    ]);

    const candidates = findOrderDdtSyncCandidates(
      [ordMissing, ordAlready, ordCancelled, ordWithoutPdf, ordSameAsDdt],
      matches
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].order.id).toBe("o1");
    expect(candidates[0].ddt.doc_number).toBe("3213");
  });

  it("esclude le coppie per cui l'utente ha scelto di mantenere il riferimento attuale", () => {
    const order = makeOrder({ id: "o1", order_number: "4500136910" });
    const matches = new Map<string, MatchedDdtInfo[]>([
      [
        "o1",
        [
          {
            id: "ddt-1",
            doc_number: "3302",
            doc_date: "2026-12-16",
            client_name: "CARTIERE CARRARA",
            order_reference: "4500123985 del 25.09.2026",
          },
        ],
      ],
    ]);
    const kept = new Map<string, string>([
      ["o1::ddt-1", "4500123985 del 25.09.2026"],
    ]);

    expect(findOrderDdtSyncCandidates([order], matches, kept)).toHaveLength(0);

    // Se il riferimento sul DDT cambia in seguito, torna visibile
    const changed = new Map<string, MatchedDdtInfo[]>([
      [
        "o1",
        [
          {
            id: "ddt-1",
            doc_number: "3302",
            doc_date: "2026-12-16",
            client_name: "CARTIERE CARRARA",
            order_reference: "999999 del 01.01.2027",
          },
        ],
      ],
    ]);
    expect(findOrderDdtSyncCandidates([order], changed, kept)).toHaveLength(1);
  });

  it("mantiene un solo riferimento ordine invece di concatenarne due", () => {
    expect(buildMergedOrderReference("", "4500136268 del 16.12.2026")).toBe(
      "4500136268 del 16.12.2026"
    );
    expect(
      buildMergedOrderReference(
        "4500136000 del 10.12.2026",
        "4500136268 del 16.12.2026"
      )
    ).toBe("4500136268 del 16.12.2026");
  });

  it("propone lo sconto su abbinamento 1:1 e calcola il nuovo netto", () => {
    const order = makeOrder({
      items: [
        {
          id: "oi-1",
          order_id: "ord-1",
          line_number: 1,
          article_code: "001UGG",
          description: "ARTICOLO SCONTATO",
          quantity: 2,
          delivered_quantity: 2,
          unit: "NR",
          unit_price: 50,
          discount_pct: "10",
          total_amount: 90,
          requested_delivery_date: "",
          notes: "",
        },
      ],
    });
    const ddtItems = [
      makeDdtItem({
        id: "di-1",
        quantity: "2",
        unit_price: MonetaryValue.fromSubunits(5_000_000),
        discount_pct: "0",
        net_amount: MonetaryValue.fromSubunits(10_000_000),
      }),
    ];

    const res = buildDiscountProposalsForDdt(order, ddtItems);
    expect(res.ambiguousDiscountNotes).toHaveLength(0);
    expect(res.discountProposals).toHaveLength(1);
    expect(res.discountProposals[0].proposedDiscountPct).toBe("10");
    expect(res.discountProposals[0].currentNetAmount).toBe(100);
    expect(res.discountProposals[0].proposedNetAmount).toBe(90);
  });

  it("segnala le righe ambigue invece di applicare sconti alla cieca", () => {
    const order = makeOrder({
      items: [
        {
          id: "oi-1",
          order_id: "ord-1",
          line_number: 1,
          article_code: "",
          description: "ARTICOLO GENERICO A",
          quantity: 1,
          delivered_quantity: 1,
          unit: "NR",
          unit_price: 50,
          discount_pct: "10",
          total_amount: 45,
          requested_delivery_date: "",
          notes: "",
        },
      ],
    });
    const ddtItems = [
      makeDdtItem({
        id: "di-1",
        description: "PRODOTTO X",
        quantity: "1",
        unit_price: MonetaryValue.fromSubunits(5_000_000),
      }),
      makeDdtItem({
        id: "di-2",
        row_index: 2,
        description: "PRODOTTO Y",
        quantity: "1",
        unit_price: MonetaryValue.fromSubunits(5_000_000),
      }),
    ];

    const res = buildDiscountProposalsForDdt(order, ddtItems);
    expect(res.discountProposals).toHaveLength(0);
    expect(res.ambiguousDiscountNotes).toHaveLength(1);
  });
});

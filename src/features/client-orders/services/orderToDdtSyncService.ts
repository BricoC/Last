import type { DdtDocument, DdtItem } from "@/features/ddt-studio/models/ddt";
import { ddtRepository } from "@/features/ddt-studio/services/ddtRepository";
import { ensureDdtBaseSnapshotFromLocal } from "@/features/ddt-studio/services/ddtSnapshotService";
import {
  calculateDdtTotals,
  calculateRowAmounts,
  normalizeDiscountString,
} from "@/features/ddt-studio/utils/ddtCalculations";
import type {
  ClientOrder,
  ClientOrderItem,
  MatchedDdtInfo,
} from "../types/clientOrder";
import {
  computeOrderItemDiscountPct,
  doesOrderReferenceMatch,
} from "./clientOrdersRepository";

export interface OrderDdtSyncCandidate {
  order: ClientOrder;
  ddt: MatchedDdtInfo;
}

export interface OrderDdtDiscountRowProposal {
  ddtItemId: string;
  ddtRowIndex: number;
  ddtDescription: string;
  orderItemId: string;
  orderDescription: string;
  quantity: string;
  unitPrice: number;
  currentDiscountPct: string;
  proposedDiscountPct: string;
  currentNetAmount: number;
  proposedNetAmount: number;
  matchReason: string;
}

export interface OrderDdtSyncProposal {
  key: string;
  order: ClientOrder;
  orderId: string;
  orderNumber: string;
  orderDate: string;
  clientName: string;
  orderHasDiscounts: boolean;
  orderDiscountSummary: string[];
  orderTotalNet: number;
  linkedDdtsCount: number;
  linkedDdtsTotalTaxable: number;
  ddtId: string;
  ddtDocNumber: string;
  ddtDocDate: string;
  ddtStatus: string;
  currentOrderReference: string;
  proposedOrderReference: string;
  appendOrderPart: string;
  currentTaxable: number;
  proposedTaxable: number;
  discountProposals: OrderDdtDiscountRowProposal[];
  ambiguousDiscountNotes: string[];
  selected: boolean;
  applyOrderReference: boolean;
  applyDiscounts: boolean;
}

export interface OrderDdtSyncApplyResult {
  updatedDdts: Array<{
    ddtId: string;
    ddtDocNumber: string;
    orderNumbers: string[];
    appliedOrderRef: boolean;
    appliedDiscountsCount: number;
  }>;
  errors: Array<{
    ddtId: string;
    ddtDocNumber: string;
    message: string;
  }>;
}

function formatDateIt(iso: string): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export function formatOrderReferencePart(
  order: Pick<ClientOrder, "order_number" | "order_date">
): string {
  const num = String(order.order_number || "").trim();
  if (!num) return "";
  return order.order_date
    ? `${num} del ${formatDateIt(order.order_date)}`
    : num;
}

export function buildMergedOrderReference(
  currentRef: string,
  newPart: string
): string {
  const current = String(currentRef || "").trim();
  const addition = String(newPart || "").trim();
  if (!addition) return current;
  return addition;
}

const KEPT_DDT_ORDER_REFS_STORAGE_KEY = "last:kept-ddt-order-refs";

export function loadKeptOrderDdtRefs(): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof window === "undefined" || !window.localStorage) return map;
  try {
    const raw = window.localStorage.getItem(KEPT_DDT_ORDER_REFS_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim()) {
          map.set(k, v.trim());
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

export function saveKeptOrderDdtRefs(
  entries: Array<{ key: string; currentRef: string }>
): void {
  if (entries.length === 0) return;
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const map = loadKeptOrderDdtRefs();
    for (const { key, currentRef } of entries) {
      const trimmed = String(currentRef || "").trim();
      if (key && trimmed) {
        map.set(key, trimmed);
      }
    }
    const obj: Record<string, string> = {};
    for (const [k, v] of map.entries()) {
      obj[k] = v;
    }
    window.localStorage.setItem(
      KEPT_DDT_ORDER_REFS_STORAGE_KEY,
      JSON.stringify(obj)
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Individua in memoria (senza scritture) tutte le coppie Ordine -> DDT collegata
 * in cui il numero d'ordine non risulta ancora presente nel riferimento ordine del DDT
 * (escludendo quelle per cui l'utente ha già scelto di mantenere il numero attuale).
 */
export function findOrderDdtSyncCandidates(
  orders: ClientOrder[],
  ddtMatches: Map<string, MatchedDdtInfo[]>,
  keptRefs?: Map<string, string>
): OrderDdtSyncCandidate[] {
  const candidates: OrderDdtSyncCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const order of orders) {
    if (order.status === "annullato") continue;
    if (!String(order.source_hash || "").trim()) continue;
    const ordNum = String(order.order_number || "").trim();
    if (!ordNum) continue;

    const matchedDdts = ddtMatches.get(order.id) || [];
    for (const ddt of matchedDdts) {
      const ddtNum = String(ddt.doc_number || "").trim();
      if (ddtNum && ordNum.toUpperCase() === ddtNum.toUpperCase()) {
        continue;
      }
      if (doesOrderReferenceMatch(ddt.order_reference, ordNum)) {
        continue;
      }
      const key = `${order.id}::${String(ddt.id)}`;
      if (keptRefs && keptRefs.get(key) === String(ddt.order_reference || "").trim()) {
        continue;
      }
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      candidates.push({ order, ddt });
    }
  }

  return candidates;
}

function normalizeTokenText(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/\bddt[.\s]*(?:n\.?|nr\.?|n°)?\s*\d+\b/gi, " ")
    .replace(/[^a-z0-9àèéìòù]+/gi, " ")
    .trim();
}

function tokenizeWords(text: string): string[] {
  return normalizeTokenText(text)
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function computeDescriptionOverlap(a: string, b: string): number {
  const tokensA = new Set(tokenizeWords(a));
  const tokensB = new Set(tokenizeWords(b));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  return shared / Math.max(tokensA.size, tokensB.size);
}

function findUniqueDdtItemForOrderItem(
  orderItem: ClientOrderItem,
  orderItemsCount: number,
  ddtProductItems: DdtItem[]
): { item: DdtItem; reason: string } | { ambiguous: string } | null {
  if (ddtProductItems.length === 0) return null;

  if (orderItemsCount === 1 && ddtProductItems.length === 1) {
    return { item: ddtProductItems[0], reason: "Riga unica (1:1)" };
  }

  const ordCode = String(orderItem.article_code || "").trim().toUpperCase();
  if (ordCode) {
    const codeMatches = ddtProductItems.filter(
      (it) => String(it.code || "").trim().toUpperCase() === ordCode
    );
    if (codeMatches.length === 1) {
      return { item: codeMatches[0], reason: `Codice ${ordCode}` };
    }
  }

  const ordQty = Number(orderItem.quantity || 0);
  const ordPrice = Number(orderItem.unit_price || 0);
  const candidates = ddtProductItems.filter((it) => {
    const ddtQty = parseFloat(String(it.quantity || "").replace(",", ".")) || 0;
    const ddtPrice = it.unit_price.toNumber();
    const qtyOk = ordQty > 0 ? Math.abs(ddtQty - ordQty) <= 0.01 : true;
    const priceOk = ordPrice > 0 ? Math.abs(ddtPrice - ordPrice) <= 0.05 : true;
    return qtyOk && priceOk;
  });

  if (candidates.length === 1) {
    return { item: candidates[0], reason: "Quantità e prezzo listino" };
  }

  if (candidates.length > 1) {
    const scored = candidates
      .map((it) => ({
        it,
        score: computeDescriptionOverlap(orderItem.description, it.description),
      }))
      .sort((a, b) => b.score - a.score);

    if (scored[0].score >= 0.4 && scored[0].score - scored[1].score >= 0.2) {
      return { item: scored[0].it, reason: "Quantità, prezzo e descrizione" };
    }
    return {
      ambiguous: `Riga ordine "${orderItem.description}" ha ${candidates.length} possibili righe DDT compatibili.`,
    };
  }

  return null;
}

export function buildDiscountProposalsForDdt(
  order: ClientOrder,
  ddtItems: DdtItem[]
): {
  discountProposals: OrderDdtDiscountRowProposal[];
  ambiguousDiscountNotes: string[];
  updatedPreviewItems: DdtItem[];
} {
  const productItems = ddtItems.filter((it) => it.row_kind !== "note");
  const discountProposals: OrderDdtDiscountRowProposal[] = [];
  const ambiguousDiscountNotes: string[] = [];
  const usedDdtItemIds = new Set<string>();
  const discountOverrideByDdtItemId = new Map<string, string>();

  for (const orderItem of order.items) {
    const effectiveDiscount = computeOrderItemDiscountPct({
      discountPct: orderItem.discount_pct,
      quantity: orderItem.quantity,
      unitPrice: orderItem.unit_price,
      totalAmount: orderItem.total_amount,
    });
    const numericDiscount = parseFloat(effectiveDiscount);
    if (!Number.isFinite(numericDiscount) || numericDiscount <= 0) {
      continue;
    }

    const availableDdtItems = productItems.filter(
      (it) => !usedDdtItemIds.has(it.id)
    );
    const match = findUniqueDdtItemForOrderItem(
      orderItem,
      order.items.length,
      availableDdtItems
    );

    if (!match) {
      ambiguousDiscountNotes.push(
        `Sconto ${effectiveDiscount}% su "${orderItem.description}" non abbinato automaticamente a nessuna riga DDT.`
      );
      continue;
    }
    if ("ambiguous" in match) {
      ambiguousDiscountNotes.push(match.ambiguous);
      continue;
    }

    const ddtItem = match.item;
    usedDdtItemIds.add(ddtItem.id);

    const currentDiscNorm = normalizeDiscountString(ddtItem.discount_pct || "0");
    const proposedDiscNorm = normalizeDiscountString(effectiveDiscount);
    if (currentDiscNorm === proposedDiscNorm) {
      continue;
    }

    const currentCalc = calculateRowAmounts(
      ddtItem.quantity,
      ddtItem.unit_price,
      currentDiscNorm,
      ddtItem.vat_rate
    );
    const proposedCalc = calculateRowAmounts(
      ddtItem.quantity,
      ddtItem.unit_price,
      proposedDiscNorm,
      ddtItem.vat_rate
    );

    discountOverrideByDdtItemId.set(ddtItem.id, proposedDiscNorm);
    discountProposals.push({
      ddtItemId: ddtItem.id,
      ddtRowIndex: ddtItem.row_index,
      ddtDescription: ddtItem.description,
      orderItemId: orderItem.id,
      orderDescription: orderItem.description,
      quantity: ddtItem.quantity,
      unitPrice: ddtItem.unit_price.toNumber(),
      currentDiscountPct: currentDiscNorm,
      proposedDiscountPct: proposedDiscNorm,
      currentNetAmount: currentCalc.netAmount.toNumber(),
      proposedNetAmount: proposedCalc.netAmount.toNumber(),
      matchReason: match.reason,
    });
  }

  const updatedPreviewItems = ddtItems.map((it) => {
    const newDisc = discountOverrideByDdtItemId.get(it.id);
    if (newDisc === undefined) return it;
    return { ...it, discount_pct: newDisc };
  });

  return {
    discountProposals,
    ambiguousDiscountNotes,
    updatedPreviewItems,
  };
}

/**
 * Carica i DDT completi per ogni candidato e costruisce le proposte dettagliate
 * da mostrare nel popup di conferma (senza effettuare alcuna scrittura).
 */
export async function buildOrderDdtSyncProposals(
  candidates: OrderDdtSyncCandidate[],
  ddtMatches?: Map<string, MatchedDdtInfo[]>
): Promise<OrderDdtSyncProposal[]> {
  const proposals: OrderDdtSyncProposal[] = [];

  for (const { order, ddt } of candidates) {
    const ddtId = String(ddt.id);
    const fullDdt = await ddtRepository.getDdtById(ddtId);
    if (!fullDdt || fullDdt.status === "annullato") continue;

    if (doesOrderReferenceMatch(fullDdt.order_reference || "", order.order_number)) {
      continue;
    }

    const appendOrderPart = formatOrderReferencePart(order);
    const currentOrderReference = String(fullDdt.order_reference || "").trim();
    const proposedOrderReference = buildMergedOrderReference(
      currentOrderReference,
      appendOrderPart
    );

    const { discountProposals, ambiguousDiscountNotes, updatedPreviewItems } =
      buildDiscountProposalsForDdt(order, fullDdt.items);

    const orderDiscountSet = new Set<string>();
    for (const item of order.items) {
      const eff = computeOrderItemDiscountPct({
        discountPct: item.discount_pct,
        quantity: item.quantity,
        unitPrice: item.unit_price,
        totalAmount: item.total_amount,
      });
      const num = parseFloat(eff);
      if (Number.isFinite(num) && num > 0) {
        orderDiscountSet.add(`${eff}%`);
      }
    }
    const orderDiscountSummary = Array.from(orderDiscountSet);
    const orderHasDiscounts = orderDiscountSummary.length > 0;

    const currentTaxable = calculateDdtTotals(fullDdt.items).totale_imponibile.toNumber();
    const proposedTaxable =
      discountProposals.length > 0
        ? calculateDdtTotals(updatedPreviewItems).totale_imponibile.toNumber()
        : currentTaxable;

    const orderItemsSum = order.items.reduce(
      (acc, it) => acc + Number(it.total_amount || 0),
      0
    );
    const orderTotalNet = Number(order.total_net || 0) || orderItemsSum;
    const matchedForOrder = ddtMatches?.get(order.id) || [];
    const linkedDdtsCount = matchedForOrder.length > 0 ? matchedForOrder.length : 1;
    const linkedDdtsTotalTaxable =
      matchedForOrder.length > 0
        ? matchedForOrder.reduce((acc, d) => acc + Number(d.total_taxable || 0), 0)
        : currentTaxable;

    proposals.push({
      key: `${order.id}::${ddtId}`,
      order,
      orderId: order.id,
      orderNumber: order.order_number,
      orderDate: order.order_date,
      clientName: order.client_name,
      orderHasDiscounts,
      orderDiscountSummary,
      orderTotalNet,
      linkedDdtsCount,
      linkedDdtsTotalTaxable,
      ddtId,
      ddtDocNumber: String(fullDdt.doc_number ?? ddt.doc_number ?? ""),
      ddtDocDate: fullDdt.doc_date || ddt.doc_date,
      ddtStatus: fullDdt.status,
      currentOrderReference,
      proposedOrderReference,
      appendOrderPart,
      currentTaxable,
      proposedTaxable,
      discountProposals,
      ambiguousDiscountNotes,
      selected: true,
      applyOrderReference: true,
      applyDiscounts: discountProposals.length > 0,
    });
  }

  return proposals;
}

/**
 * Applica le proposte confermate dall'utente, raggruppando per DDT per gestire
 * correttamente anche eventuali DDT cumulativi collegati a più ordini.
 */
export async function applyOrderDdtSyncProposals(
  proposals: OrderDdtSyncProposal[]
): Promise<OrderDdtSyncApplyResult> {
  const active = proposals.filter(
    (p) => p.selected && (p.applyOrderReference || (p.applyDiscounts && p.discountProposals.length > 0))
  );
  const byDdtId = new Map<string, OrderDdtSyncProposal[]>();
  for (const p of active) {
    const list = byDdtId.get(p.ddtId) || [];
    list.push(p);
    byDdtId.set(p.ddtId, list);
  }

  const result: OrderDdtSyncApplyResult = {
    updatedDdts: [],
    errors: [],
  };

  for (const [ddtId, group] of byDdtId.entries()) {
    const docNumberLabel = group[0]?.ddtDocNumber || ddtId;
    try {
      await ensureDdtBaseSnapshotFromLocal(ddtId);
      const fullDdt: DdtDocument | null = await ddtRepository.getDdtById(ddtId);
      if (!fullDdt) {
        result.errors.push({
          ddtId,
          ddtDocNumber: docNumberLabel,
          message: "DDT non trovato nel database locale.",
        });
        continue;
      }

      let nextOrderRef = String(fullDdt.order_reference || "").trim();
      let appliedOrderRef = false;
      const orderNumbers: string[] = [];

      if (group.length === 1 && group[0].applyOrderReference) {
        const edited = group[0].proposedOrderReference.trim();
        if (edited && edited !== nextOrderRef) {
          nextOrderRef = edited;
          appliedOrderRef = true;
          orderNumbers.push(group[0].orderNumber);
        }
      } else {
        for (const p of group) {
          if (!p.applyOrderReference) continue;
          if (!doesOrderReferenceMatch(nextOrderRef, p.orderNumber)) {
            nextOrderRef = buildMergedOrderReference(nextOrderRef, p.appendOrderPart);
            appliedOrderRef = true;
          }
          orderNumbers.push(p.orderNumber);
        }
      }

      const discountMap = new Map<string, string>();
      for (const p of group) {
        if (!p.applyDiscounts) continue;
        for (const d of p.discountProposals) {
          discountMap.set(d.ddtItemId, d.proposedDiscountPct);
        }
      }

      if (!appliedOrderRef && discountMap.size === 0) {
        continue;
      }

      const updatedItems: DdtItem[] = fullDdt.items.map((it) => {
        const newDisc = discountMap.get(it.id);
        if (newDisc === undefined) return it;
        return { ...it, discount_pct: newDisc };
      });

      const updatedDoc: DdtDocument = {
        ...fullDdt,
        order_reference: nextOrderRef || undefined,
      };

      if (fullDdt.status === "bozza") {
        await ddtRepository.saveDraft(updatedDoc, updatedItems);
      } else {
        await ddtRepository.emitDdt(updatedDoc, updatedItems);
      }

      result.updatedDdts.push({
        ddtId,
        ddtDocNumber: String(fullDdt.doc_number ?? docNumberLabel),
        orderNumbers,
        appliedOrderRef,
        appliedDiscountsCount: discountMap.size,
      });
    } catch (err) {
      result.errors.push({
        ddtId,
        ddtDocNumber: docNumberLabel,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}

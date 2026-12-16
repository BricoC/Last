import { getDatabase, withSqliteBusyRetry } from "@/shared/data-layer/database";
import type {
  ClientOrder,
  ClientOrderItem,
  ClientOrderStatus,
  ExtractedClientOrder,
  MatchedDdtInfo,
  MatchedQuoteInfo,
} from "../types/clientOrder";

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `co-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function ensureClientOrdersTables(): Promise<void> {
  const db = await getDatabase();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS client_orders (
      id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      destination_name TEXT,
      order_number TEXT NOT NULL,
      customer_ref TEXT,
      order_date TEXT,
      requested_delivery_date TEXT,
      total_net REAL DEFAULT 0,
      total_gross REAL DEFAULT 0,
      currency TEXT DEFAULT 'EUR',
      payment_terms TEXT,
      notes TEXT,
      source_filename TEXT,
      source_hash TEXT,
      status TEXT NOT NULL DEFAULT 'da_consegnare',
      linked_ddt_numbers TEXT,
      raw_extracted_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS client_order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      line_number INTEGER NOT NULL DEFAULT 1,
      article_code TEXT,
      description TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      delivered_quantity REAL NOT NULL DEFAULT 0,
      unit TEXT,
      unit_price REAL DEFAULT 0,
      total_amount REAL DEFAULT 0,
      requested_delivery_date TEXT,
      notes TEXT,
      FOREIGN KEY (order_id) REFERENCES client_orders(id) ON DELETE CASCADE
    )
  `);
}

export async function listClientOrders(): Promise<ClientOrder[]> {
  await ensureClientOrdersTables();
  const db = await getDatabase();

  const orders = await db.select<any[]>(
    `SELECT * FROM client_orders
     WHERE deleted_at IS NULL
     ORDER BY
       CASE status
         WHEN 'da_consegnare' THEN 1
         WHEN 'parziale' THEN 2
         WHEN 'consegnato' THEN 3
         ELSE 4
       END,
       CASE WHEN order_date IS NULL OR TRIM(order_date) = '' THEN 1 ELSE 0 END,
       order_date DESC,
       order_number DESC`
  );

  if (orders.length === 0) return [];

  const items = await db.select<any[]>(
    `SELECT i.*
     FROM client_order_items i
     INNER JOIN client_orders o ON o.id = i.order_id
     WHERE o.deleted_at IS NULL
     ORDER BY i.line_number ASC`
  );

  const itemsByOrder = new Map<string, ClientOrderItem[]>();
  for (const row of items) {
    const list = itemsByOrder.get(row.order_id) || [];
    list.push({
      id: String(row.id),
      order_id: String(row.order_id),
      line_number: Number(row.line_number || 1),
      article_code: String(row.article_code || ""),
      description: String(row.description || ""),
      quantity: Number(row.quantity || 0),
      delivered_quantity: Number(row.delivered_quantity || 0),
      unit: String(row.unit || "PZ"),
      unit_price: Number(row.unit_price || 0),
      total_amount: Number(row.total_amount || 0),
      requested_delivery_date: String(row.requested_delivery_date || ""),
      notes: String(row.notes || ""),
    });
    itemsByOrder.set(row.order_id, list);
  }

  return orders.map((o) => ({
    id: String(o.id),
    client_name: String(o.client_name || ""),
    destination_name: String(o.destination_name || ""),
    order_number: String(o.order_number || ""),
    customer_ref: String(o.customer_ref || ""),
    order_date: String(o.order_date || ""),
    requested_delivery_date: String(o.requested_delivery_date || ""),
    total_net: Number(o.total_net || 0),
    total_gross: Number(o.total_gross || 0),
    currency: String(o.currency || "EUR"),
    payment_terms: String(o.payment_terms || ""),
    notes: String(o.notes || ""),
    source_filename: String(o.source_filename || ""),
    source_hash: String(o.source_hash || ""),
    status: (o.status || "da_consegnare") as ClientOrderStatus,
    linked_ddt_numbers: String(o.linked_ddt_numbers || ""),
    raw_extracted_json: o.raw_extracted_json ? String(o.raw_extracted_json) : undefined,
    created_at: String(o.created_at || ""),
    updated_at: String(o.updated_at || ""),
    deleted_at: o.deleted_at ?? null,
    items: itemsByOrder.get(String(o.id)) || [],
  }));
}

export async function findDuplicateClientOrder(params: {
  sourceHash: string;
  orderNumber: string;
  clientName: string;
}): Promise<{ id: string; label: string } | null> {
  await ensureClientOrdersTables();
  const db = await getDatabase();

  if (params.sourceHash) {
    const byHash = await db.select<any[]>(
      `SELECT id, order_number, client_name FROM client_orders
       WHERE deleted_at IS NULL AND source_hash = ? LIMIT 1`,
      [params.sourceHash]
    );
    if (byHash.length > 0) {
      return {
        id: String(byHash[0].id),
        label: `File già importato (${byHash[0].client_name} - Ordine ${byHash[0].order_number})`,
      };
    }
  }

  const orderNum = params.orderNumber.trim();
  if (orderNum && orderNum !== "SENZA-NUMERO") {
    const byNum = await db.select<any[]>(
      `SELECT id, order_number, client_name FROM client_orders
       WHERE deleted_at IS NULL AND UPPER(TRIM(order_number)) = UPPER(?)
       LIMIT 1`,
      [orderNum]
    );
    if (byNum.length > 0) {
      return {
        id: String(byNum[0].id),
        label: `Ordine ${byNum[0].order_number} (${byNum[0].client_name}) già presente`,
      };
    }
  }

  return null;
}

export async function saveClientOrderFromExtraction(params: {
  extracted: ExtractedClientOrder;
  sourceFilename: string;
  sourceHash: string;
}): Promise<ClientOrder> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();
  const orderId = makeUuid();
  const { extracted } = params;

  const initialStatus: ClientOrderStatus = "da_consegnare";
  const linkedDdts = extracted.mentionedDdt ? extracted.mentionedDdt : "";

  await withSqliteBusyRetry(async () => {
    await db.execute(
      `INSERT INTO client_orders (
        id, client_name, destination_name, order_number, customer_ref,
        order_date, requested_delivery_date, total_net, total_gross, currency,
        payment_terms, notes, source_filename, source_hash, status,
        linked_ddt_numbers, raw_extracted_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        extracted.clientName,
        extracted.destinationName,
        extracted.orderNumber,
        extracted.customerRef,
        extracted.orderDate,
        extracted.requestedDeliveryDate,
        extracted.totalNet,
        extracted.totalGross,
        extracted.currency || "EUR",
        extracted.paymentTerms,
        extracted.notes,
        params.sourceFilename,
        params.sourceHash,
        initialStatus,
        linkedDdts,
        JSON.stringify(extracted),
        now,
        now,
      ]
    );

    for (const item of extracted.items) {
      await db.execute(
        `INSERT INTO client_order_items (
          id, order_id, line_number, article_code, description,
          quantity, delivered_quantity, unit, unit_price, total_amount,
          requested_delivery_date, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          makeUuid(),
          orderId,
          item.lineNumber,
          item.articleCode,
          item.description,
          item.quantity,
          0,
          item.unit,
          item.unitPrice,
          item.totalAmount,
          item.requestedDeliveryDate,
          item.notes,
        ]
      );
    }
  });

  const all = await listClientOrders();
  const created = all.find((o) => o.id === orderId);
  if (!created) {
    throw new Error("Ordine salvato ma non trovato in rilettura.");
  }
  return created;
}

export function computeDynamicOrderStatus(
  items: Pick<ClientOrderItem, "quantity" | "delivered_quantity">[],
  currentStatus: ClientOrderStatus = "da_consegnare"
): ClientOrderStatus {
  if (currentStatus === "annullato") return "annullato";
  if (items.length === 0) return currentStatus;

  let fullyDeliveredCount = 0;
  let anyDelivered = false;

  for (const item of items) {
    const qty = Number(item.quantity || 0);
    const del = Number(item.delivered_quantity || 0);
    if (del > 0) anyDelivered = true;
    if (qty > 0 ? del >= qty : del > 0) {
      fullyDeliveredCount++;
    }
  }

  if (fullyDeliveredCount === items.length) return "consegnato";
  if (anyDelivered || fullyDeliveredCount > 0) return "parziale";
  return "da_consegnare";
}

export async function updateClientOrderItemDelivery(
  orderId: string,
  itemId: string,
  deliveredQuantity: number
): Promise<ClientOrderStatus> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();
  const safeQty = Math.max(0, Number(deliveredQuantity) || 0);

  let nextStatus: ClientOrderStatus = "da_consegnare";

  await withSqliteBusyRetry(async () => {
    await db.execute(
      `UPDATE client_order_items SET delivered_quantity = ? WHERE id = ? AND order_id = ?`,
      [safeQty, itemId, orderId]
    );

    const rows = await db.select<any[]>(
      `SELECT quantity, delivered_quantity FROM client_order_items WHERE order_id = ?`,
      [orderId]
    );
    const orderRows = await db.select<any[]>(
      `SELECT status FROM client_orders WHERE id = ? LIMIT 1`,
      [orderId]
    );
    const currentStatus = (orderRows[0]?.status || "da_consegnare") as ClientOrderStatus;
    const baseStatus = currentStatus === "annullato" ? "da_consegnare" : currentStatus;
    nextStatus = computeDynamicOrderStatus(rows, baseStatus);

    await db.execute(
      `UPDATE client_orders SET status = ?, updated_at = ? WHERE id = ?`,
      [nextStatus, now, orderId]
    );
  });

  return nextStatus;
}

export async function updateClientOrderStatus(
  orderId: string,
  status: ClientOrderStatus
): Promise<void> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();

  await withSqliteBusyRetry(async () => {
    await db.execute(
      `UPDATE client_orders SET status = ?, updated_at = ? WHERE id = ?`,
      [status, now, orderId]
    );
    if (status === "consegnato") {
      await db.execute(
        `UPDATE client_order_items SET delivered_quantity = quantity WHERE order_id = ?`,
        [orderId]
      );
    } else if (status === "da_consegnare") {
      await db.execute(
        `UPDATE client_order_items SET delivered_quantity = 0 WHERE order_id = ?`,
        [orderId]
      );
    }
  });
}

export async function updateClientOrderFields(
  orderId: string,
  patch: Partial<
    Pick<
      ClientOrder,
      | "client_name"
      | "destination_name"
      | "order_number"
      | "customer_ref"
      | "requested_delivery_date"
      | "notes"
      | "linked_ddt_numbers"
    >
  >
): Promise<void> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();

  const sets: string[] = ["updated_at = ?"];
  const values: unknown[] = [now];

  const allowedKeys = [
    "client_name",
    "destination_name",
    "order_number",
    "customer_ref",
    "requested_delivery_date",
    "notes",
    "linked_ddt_numbers",
  ] as const;

  for (const key of allowedKeys) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      values.push(patch[key]);
    }
  }
  values.push(orderId);

  await withSqliteBusyRetry(async () => {
    await db.execute(`UPDATE client_orders SET ${sets.join(", ")} WHERE id = ?`, values);
  });
}

export async function softDeleteClientOrder(orderId: string): Promise<void> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();
  await withSqliteBusyRetry(async () => {
    await db.execute(
      `UPDATE client_orders SET deleted_at = ?, updated_at = ? WHERE id = ?`,
      [now, now, orderId]
    );
  });
}

export function cleanOrderItemDescription(raw: string): string {
  let text = String(raw ?? "").trim();
  if (!text) return "";

  // Rimuove tutto da "Centro di costo" / "C.d.C." / "CdC:" in poi
  text = text.replace(/\bcentro\s+di\s+costo\b[\s\S]*$/i, "");
  text = text.replace(/\bc\.?\s*d\.?\s*c\.?\s*[:\-]?[\s\S]*$/i, "");
  // Rimuove eventuali riferimenti finali a DDT già citati (es. "ddt 3212 del 7/12")
  text = text.replace(/\bddt\s*(?:n\.?|nr\.?|n°)?\s*\d+[\s\S]*$/i, "");

  return text
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function doItemDescriptionsMatch(orderDesc: string, ddtDesc: string): boolean {
  const a = cleanOrderItemDescription(orderDesc);
  const b = cleanOrderItemDescription(ddtDesc);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  const tokensA = a.split(" ").filter((t) => t.length >= 2);
  const tokensB = b.split(" ").filter((t) => t.length >= 2);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setB = new Set(tokensB);
  const common = tokensA.filter((t) => setB.has(t)).length;
  const minLen = Math.min(tokensA.length, tokensB.length);
  return common / minLen >= 0.8;
}

export function parseFlexibleDateMs(raw: string): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    return Date.UTC(year, Number(dmy[2]) - 1, Number(dmy[1]));
  }
  return null;
}

/**
 * Verifica che la data del DDT rientri in una finestra mobile coerente rispetto all'ordine:
 * da -45 giorni (DDT emesso prima dell'ordine formale) a +365 giorni (inclusi ordini a cavallo d'anno).
 */
export function isDdtDateCompatibleWithOrder(
  ddtDateRaw: string,
  orderDateRaw: string,
  nowMs = Date.now()
): boolean {
  const ddtMs = parseFlexibleDateMs(ddtDateRaw);
  if (ddtMs === null) return true;

  const orderMs = parseFlexibleDateMs(orderDateRaw) ?? nowMs;
  const diffDays = (ddtMs - orderMs) / 86_400_000;
  return diffDays >= -45 && diffDays <= 365;
}

export function extractQuoteCodesFromOrder(
  order: Pick<ClientOrder, "linked_ddt_numbers" | "notes" | "items">
): string[] {
  const sources = [
    order.linked_ddt_numbers || "",
    order.notes || "",
    ...(order.items || []).map((i) => i.description || ""),
  ];
  const found = new Set<string>();
  const regex = /\b(20\d{2})[./](\d{1,4})\b/g;

  for (const src of sources) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(src)) !== null) {
      const year = m[1];
      const num = m[2].padStart(3, "0");
      found.add(`${year}.${num}`);
    }
  }
  return Array.from(found);
}

export function extractPureDdtCitations(linkedDdtNumbers: string): string[] {
  return String(linkedDdtNumbers || "")
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && !/^20\d{2}[./]\d{1,4}$/.test(s));
}

export async function findMatchingQuotesForOrders(
  orders: ClientOrder[]
): Promise<Map<string, MatchedQuoteInfo[]>> {
  const result = new Map<string, MatchedQuoteInfo[]>();
  if (orders.length === 0) return result;

  const db = await getDatabase();
  let quotes: any[] = [];
  try {
    quotes = await db.select<any[]>(
      `SELECT id, year, quote_number, quote_date, client_name, subject
       FROM quotes
       WHERE deleted_at IS NULL AND quote_number IS NOT NULL
       ORDER BY year DESC, quote_number DESC
       LIMIT 2000`
    );
  } catch {
    return result;
  }

  const quoteByCode = new Map<string, MatchedQuoteInfo>();
  for (const q of quotes) {
    const code = `${q.year}.${String(q.quote_number).padStart(3, "0")}`;
    quoteByCode.set(code, {
      id: String(q.id),
      quote_code: code,
      doc_date: String(q.quote_date || ""),
      client_name: String(q.client_name || ""),
      subject: String(q.subject || ""),
    });
  }

  for (const order of orders) {
    const codes = extractQuoteCodesFromOrder(order);
    const matches: MatchedQuoteInfo[] = [];
    for (const code of codes) {
      const hit = quoteByCode.get(code);
      if (hit) matches.push(hit);
    }
    if (matches.length > 0) {
      result.set(order.id, matches);
    }
  }

  return result;
}

export async function findMatchingDdtsForOrders(
  orders: ClientOrder[]
): Promise<Map<string, MatchedDdtInfo[]>> {
  const result = new Map<string, MatchedDdtInfo[]>();
  if (orders.length === 0) return result;

  const db = await getDatabase();
  let ddts: any[] = [];
  try {
    ddts = await db.select<any[]>(
      `SELECT id, doc_number, doc_date, client_name, order_reference
       FROM ddt_documents
       WHERE deleted_at IS NULL
         AND (
           (order_reference IS NOT NULL AND TRIM(order_reference) != '')
           OR doc_number IS NOT NULL
         )
       ORDER BY doc_date DESC, id DESC
       LIMIT 3000`
    );
  } catch {
    return result;
  }

  for (const order of orders) {
    const matches: MatchedDdtInfo[] = [];
    const ordNum = order.order_number.trim().toUpperCase();
    const custRef = order.customer_ref.trim().toUpperCase();
    const linkedNums = extractPureDdtCitations(order.linked_ddt_numbers).map((s) =>
      s.toUpperCase()
    );

    for (const ddt of ddts) {
      const ddtDate = String(ddt.doc_date || "");
      if (!isDdtDateCompatibleWithOrder(ddtDate, order.order_date)) {
        continue;
      }

      const ref = String(ddt.order_reference || "").toUpperCase();
      const docNum = String(ddt.doc_number || "").toUpperCase();

      const matchedByOrderNum = Boolean(ordNum && ordNum.length >= 4 && ref.includes(ordNum));
      const matchedByRef = Boolean(custRef && custRef.length >= 4 && ref.includes(custRef));
      const matchedByDdtNum = Boolean(docNum && linkedNums.includes(docNum));

      if (matchedByOrderNum || matchedByRef || matchedByDdtNum) {
        matches.push({
          id: ddt.id,
          doc_number: String(ddt.doc_number || ""),
          doc_date: ddtDate,
          client_name: String(ddt.client_name || ""),
          order_reference: String(ddt.order_reference || ""),
        });
      }
    }
    if (matches.length > 0) {
      result.set(order.id, matches);
    }
  }

  return result;
}

export async function syncClientOrdersWithDdts(orders: ClientOrder[]): Promise<{
  orders: ClientOrder[];
  ddtMatches: Map<string, MatchedDdtInfo[]>;
  quoteMatches: Map<string, MatchedQuoteInfo[]>;
}> {
  const [ddtMatches, quoteMatches] = await Promise.all([
    findMatchingDdtsForOrders(orders),
    findMatchingQuotesForOrders(orders),
  ]);
  if (orders.length === 0 || ddtMatches.size === 0) {
    return { orders, ddtMatches, quoteMatches };
  }

  const allMatchedDdtIds = Array.from(
    new Set(
      Array.from(ddtMatches.values())
        .flat()
        .map((d) => String(d.id))
    )
  );
  if (allMatchedDdtIds.length === 0) {
    return { orders, ddtMatches, quoteMatches };
  }

  const db = await getDatabase();
  const placeholders = allMatchedDdtIds.map(() => "?").join(", ");
  let ddtItemsRows: any[] = [];
  try {
    ddtItemsRows = await db.select<any[]>(
      `SELECT ddt_id, description, quantity
       FROM ddt_items
       WHERE deleted_at IS NULL AND ddt_id IN (${placeholders})`,
      allMatchedDdtIds
    );
  } catch {
    return { orders, ddtMatches, quoteMatches };
  }

  const itemsByDdtId = new Map<string, { description: string; quantity: number }[]>();
  for (const row of ddtItemsRows) {
    const ddtId = String(row.ddt_id);
    const list = itemsByDdtId.get(ddtId) || [];
    const qty = Number(String(row.quantity ?? "0").replace(",", ".")) || 0;
    list.push({ description: String(row.description || ""), quantity: qty });
    itemsByDdtId.set(ddtId, list);
  }

  const now = new Date().toISOString();
  const updatedOrders: ClientOrder[] = [];

  for (const order of orders) {
    const matched = ddtMatches.get(order.id);
    if (!matched || matched.length === 0 || order.status === "annullato" || order.items.length === 0) {
      updatedOrders.push(order);
      continue;
    }

    const candidateDdtItems = matched.flatMap((m) => itemsByDdtId.get(String(m.id)) || []);
    if (candidateDdtItems.length === 0) {
      updatedOrders.push(order);
      continue;
    }

    let anyItemChanged = false;
    const nextItems = order.items.map((item) => {
      let matchedQty = 0;
      for (const ddtItem of candidateDdtItems) {
        if (doItemDescriptionsMatch(item.description, ddtItem.description)) {
          matchedQty += ddtItem.quantity > 0 ? ddtItem.quantity : item.quantity;
        }
      }
      if (matchedQty > 0) {
        const clamped = item.quantity > 0 ? Math.min(item.quantity, matchedQty) : matchedQty;
        if (clamped > item.delivered_quantity) {
          anyItemChanged = true;
          return { ...item, delivered_quantity: clamped };
        }
      }
      return item;
    });

    const nextStatus = computeDynamicOrderStatus(nextItems, order.status);
    if (anyItemChanged || nextStatus !== order.status) {
      await withSqliteBusyRetry(async () => {
        for (let i = 0; i < nextItems.length; i++) {
          if (nextItems[i].delivered_quantity !== order.items[i].delivered_quantity) {
            await db.execute(
              `UPDATE client_order_items SET delivered_quantity = ? WHERE id = ?`,
              [nextItems[i].delivered_quantity, nextItems[i].id]
            );
          }
        }
        if (nextStatus !== order.status) {
          await db.execute(
            `UPDATE client_orders SET status = ?, updated_at = ? WHERE id = ?`,
            [nextStatus, now, order.id]
          );
        }
      });
    }

    updatedOrders.push({
      ...order,
      status: nextStatus,
      items: nextItems,
    });
  }

  return { orders: updatedOrders, ddtMatches, quoteMatches };
}

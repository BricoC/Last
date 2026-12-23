import { getDatabase, withSqliteBusyRetry } from "@/shared/data-layer/database";
import { MonetaryValue } from "@/shared/domain/monetaryValue";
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
  try {
    const orderCols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_orders)`);
    if (!orderCols.some((c) => c.name === "internal_notes")) {
      await db.execute(`ALTER TABLE client_orders ADD COLUMN internal_notes TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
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
      internal_notes TEXT DEFAULT '',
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
  try {
    const orderCols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_orders)`);
    if (!orderCols.some((c) => c.name === "internal_notes")) {
      await db.execute(`ALTER TABLE client_orders ADD COLUMN internal_notes TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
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
      discount_pct TEXT DEFAULT '',
      total_amount REAL DEFAULT 0,
      requested_delivery_date TEXT,
      notes TEXT,
      delivery_source TEXT DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES client_orders(id) ON DELETE CASCADE
    )
  `);
  try {
    const cols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_order_items)`);
    if (!cols.some((c) => c.name === "delivery_source")) {
      try {
    const orderCols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_orders)`);
    if (!orderCols.some((c) => c.name === "internal_notes")) {
      await db.execute(`ALTER TABLE client_orders ADD COLUMN internal_notes TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
  await db.execute(`ALTER TABLE client_order_items ADD COLUMN delivery_source TEXT DEFAULT ''`);
    }
    if (!cols.some((c) => c.name === "discount_pct")) {
      try {
    const orderCols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_orders)`);
    if (!orderCols.some((c) => c.name === "internal_notes")) {
      await db.execute(`ALTER TABLE client_orders ADD COLUMN internal_notes TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
  await db.execute(`ALTER TABLE client_order_items ADD COLUMN discount_pct TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
}

export function computeOrderItemDiscountPct(params: {
  discountPct?: string | null;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
}): string {
  const explicit = String(params.discountPct ?? "")
    .trim()
    .replace(/%/g, "")
    .replace(/,/g, ".");
  if (explicit && explicit !== "0" && explicit !== "0.00") {
    return explicit;
  }
  const qty = Number(params.quantity || 0);
  const price = Number(params.unitPrice || 0);
  const total = Number(params.totalAmount || 0);
  if (qty <= 0 || price <= 0 || total <= 0) return "0";

  const gross = qty * price;
  if (total >= gross - 0.005) return "0";

  const rawPct = ((gross - total) / gross) * 100;
  if (rawPct <= 0.01 || rawPct >= 100) return "0";

  // Arrotonda a multipli di 0.5% se riproduce esattamente il totale al centesimo (es. 48.38 / 50.40 -> 4%)
  const nearestHalf = Math.round(rawPct * 2) / 2;
  const snappedTotal = Number((gross * (1 - nearestHalf / 100)).toFixed(2));
  if (Math.abs(snappedTotal - Number(total.toFixed(2))) <= 0.01) {
    return String(nearestHalf);
  }
  return String(Number(rawPct.toFixed(2)));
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
    `SELECT i.id, i.order_id, i.line_number, i.article_code, i.description,
            i.quantity, i.delivered_quantity, i.unit, i.unit_price,
            COALESCE(i.discount_pct, '') AS discount_pct,
            i.total_amount,
            i.requested_delivery_date, i.notes, COALESCE(i.delivery_source, '') AS delivery_source
     FROM client_order_items i
     INNER JOIN client_orders o ON o.id = i.order_id
     WHERE o.deleted_at IS NULL
     ORDER BY i.line_number ASC`
  );

  const itemsByOrder = new Map<string, ClientOrderItem[]>();
  for (const row of items) {
    const orderKey = String(row.order_id || "");
    const list = itemsByOrder.get(orderKey) || [];
    const quantity = Number(row.quantity || 0);
    const unitPrice = Number(row.unit_price || 0);
    const totalAmount = Number(row.total_amount || 0);
    list.push({
      id: String(row.id),
      order_id: orderKey,
      line_number: Number(row.line_number || 1),
      article_code: String(row.article_code || ""),
      description: String(row.description || ""),
      quantity,
      delivered_quantity: Number(row.delivered_quantity || 0),
      unit: String(row.unit || "PZ"),
      unit_price: unitPrice,
      discount_pct: computeOrderItemDiscountPct({
        discountPct: row.discount_pct,
        quantity,
        unitPrice,
        totalAmount,
      }),
      total_amount: totalAmount,
      requested_delivery_date: String(row.requested_delivery_date || ""),
      notes: String(row.notes || ""),
      delivery_source: (row.delivery_source || "") as "ddt" | "manual" | "",
    });
    itemsByOrder.set(orderKey, list);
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
    internal_notes: String(o.internal_notes || ""),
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
      const effectiveDiscount = computeOrderItemDiscountPct({
        discountPct: item.discountPct,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalAmount: item.totalAmount,
      });
      await db.execute(
        `INSERT INTO client_order_items (
          id, order_id, line_number, article_code, description,
          quantity, delivered_quantity, unit, unit_price, discount_pct, total_amount,
          requested_delivery_date, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          effectiveDiscount,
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
  deliveredQuantity: number,
  source: "manual" | "ddt" = "manual"
): Promise<ClientOrderStatus> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();
  const safeQty = Math.max(0, Number(deliveredQuantity) || 0);
  const nextSource = safeQty > 0 ? source : "";

  let nextStatus: ClientOrderStatus = "da_consegnare";

  await withSqliteBusyRetry(async () => {
    await db.execute(
      `UPDATE client_order_items SET delivered_quantity = ?, delivery_source = ? WHERE id = ? AND order_id = ?`,
      [safeQty, nextSource, itemId, orderId]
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
        `UPDATE client_order_items SET delivered_quantity = quantity, delivery_source = CASE WHEN COALESCE(delivery_source, '') = '' THEN 'manual' ELSE delivery_source END WHERE order_id = ?`,
        [orderId]
      );
    } else if (status === "da_consegnare") {
      await db.execute(
        `UPDATE client_order_items SET delivered_quantity = 0, delivery_source = '' WHERE order_id = ?`,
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
    try {
    const orderCols = await db.select<{ name: string }[]>(`PRAGMA table_info(client_orders)`);
    if (!orderCols.some((c) => c.name === "internal_notes")) {
      await db.execute(`ALTER TABLE client_orders ADD COLUMN internal_notes TEXT DEFAULT ''`);
    }
  } catch {
    // colonna già presente
  }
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

export async function updateClientOrderInternalNotes(
  orderId: string,
  internalNotes: string
): Promise<void> {
  await ensureClientOrdersTables();
  const db = await getDatabase();
  const now = new Date().toISOString();
  await withSqliteBusyRetry(async () => {
    await db.execute(
      `UPDATE client_orders SET internal_notes = ?, updated_at = ? WHERE id = ?`,
      [internalNotes, now, orderId]
    );
  });
}

export function cleanOrderItemDescription(raw: string): string {
  let text = String(raw ?? "").trim();
  if (!text) return "";

  // Rimuove tutto da "Centro di costo" / "C.d.C." / "CdC:" in poi
  text = text.replace(/\bcentro\s+di\s+costo\b[\s\S]*$/i, "");
  text = text.replace(/\bc\.?\s*d\.?\s*c\.?\s*[:\-]?[\s\S]*$/i, "");
  // Rimuove annotazioni di consegna residua (es. "da consegnare rimanenti 4 pezzi")
  text = text.replace(
    /\bda\s+consegnare(?:\s+rimanenti)?\s+\d+\s*(?:pezzi|pz|nr|cf|cfz|mt|kg|lt)?\b/gi,
    " "
  );
  // Rimuove eventuali riferimenti a DDT (es. "ddt 3212 del 7/12" o "ddt.3239 10/12/26" o "DDT 3197") senza cancellare l'articolo dopo
  text = text.replace(
    /\bddt[.\s]*(?:n\.?|nr\.?|n°)?\s*\d+(?:\s*(?:del\s*)?\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?)?/gi,
    " "
  );

  // Rimuove eventuali numeri di serie / matricola da DDT (es. "S.N.R5964", "S.N.: A0052H-2026", "S/N: ABC123")
  text = text.replace(
    /\b(?:s\.?\s*n\.?|s\/n)\s*[:\-]?\s*[a-z0-9]*\d[a-z0-9\-./]*/gi,
    " "
  );

  return text
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const UNIT_TOKENS = new Set([
  "MM",
  "CM",
  "MT",
  "M",
  "ML",
  "LT",
  "L",
  "KG",
  "GR",
  "G",
  "NR",
  "PZ",
  "CF",
  "CFZ",
  "EA",
  "X",
]);

function extractNumbersAndWords(cleanedUpper: string): {
  numbers: string[];
  words: string[];
} {
  // Estrae tutte le sequenze numeriche (es. "50" da "MM50X50MT" -> ["50", "50"])
  const numbers = cleanedUpper.match(/\d+(?:[.,]\d+)?/g) || [];
  // Sostituisce i numeri e i separatori "X" tra numeri con spazi per isolare le parole descrittive
  const withoutNums = cleanedUpper
    .replace(/\d+(?:[.,]\d+)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const words = withoutNums
    .split(" ")
    .filter((w) => w.length >= 2 && !UNIT_TOKENS.has(w));

  return { numbers, words };
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function wordsAreSimilar(w1: string, w2: string): boolean {
  if (w1 === w2) return true;
  // Plurale/genere italiano su parole di 4 lettere (es. LAMA <-> LAME, VITE <-> VITI)
  if (w1.length === 4 && w2.length === 4 && w1.slice(0, 3) === w2.slice(0, 3)) {
    return true;
  }
  const minLen = Math.min(w1.length, w2.length);
  const maxLen = Math.max(w1.length, w2.length);
  // Abbreviazioni per prefisso (es. UNIV <-> UNIVERSALE, PNEUM <-> PNEUMATICHE, CIL <-> CILINDR)
  if (
    (minLen >= 4 || (minLen === 3 && maxLen >= 5)) &&
    (w1.startsWith(w2) || w2.startsWith(w1))
  ) {
    return true;
  }
  if (maxLen < 5) return false;
  const dist = levenshteinDistance(w1, w2);
  return 1 - dist / maxLen >= 0.71;
}

const STOPWORDS_IT = new Set([
  "PER",
  "CON",
  "DA",
  "DI",
  "DEL",
  "DELLA",
  "DEI",
  "DELLE",
  "DEGLI",
  "SU",
  "SUL",
  "SULLA",
  "IN",
  "NEL",
  "NELLA",
  "AL",
  "ALLO",
  "ALLA",
  "IL",
  "LO",
  "LA",
  "LE",
  "GLI",
]);

function hasOnlyAlphanumericModelCodeDifference(
  withNums: string,
  withoutNumsWords: string[]
): boolean {
  const modelTokens = withNums.match(/\b[A-Z]{1,4}\d{2,5}\b/g) || [];
  if (modelTokens.length !== 1) return false;
  const withoutModel = withNums.replace(modelTokens[0], " ").replace(/\s+/g, " ").trim();
  const descriptiveWords = extractNumbersAndWords(withoutModel).words.filter(
    (w) => !STOPWORDS_IT.has(w)
  );
  const otherWords = withoutNumsWords.filter((w) => !STOPWORDS_IT.has(w));
  if (descriptiveWords.length < 2 || otherWords.length < 2) return false;
  return descriptiveWords.every((w1) => otherWords.some((w2) => wordsAreSimilar(w1, w2)));
}

export function doItemDescriptionsMatch(orderDesc: string, ddtDesc: string): boolean {
  const a = cleanOrderItemDescription(orderDesc);
  const b = cleanOrderItemDescription(ddtDesc);
  if (!a || !b) return false;
  if (a === b) return true;

  const parsedA = extractNumbersAndWords(a);
  const parsedB = extractNumbersAndWords(b);

  // Controllo RIGIDO sui numeri/misure (evita falsi positivi tra 5x20 vs 5x30, Beta 10 vs 13, Loctite 638 vs 243)
  if (parsedA.numbers.length > 0 && parsedB.numbers.length > 0) {
    const setA = new Set(parsedA.numbers);
    const setB = new Set(parsedB.numbers);
    const shorter = parsedA.numbers.length <= parsedB.numbers.length ? parsedA.numbers : parsedB.numbers;
    const longerSet = parsedA.numbers.length <= parsedB.numbers.length ? setB : setA;

    for (const num of shorter) {
      if (!longerSet.has(num)) {
        return false;
      }
    }
  } else if (parsedA.numbers.length !== parsedB.numbers.length) {
    // Caso 1: descrizione breve/generica senza numeri che fa da prefisso esatto (es. "RASCHIETTI" vs "RASCHIETTI CV2 PIERI")
    const noNumStr = parsedA.numbers.length === 0 ? a : b;
    const withNumStr = parsedA.numbers.length === 0 ? b : a;
    if (noNumStr.length >= 6 && withNumStr.startsWith(noNumStr)) {
      return true;
    }

    // Caso 2: un lato cita il nome generico dell'utensile e l'altro il codice modello (es. "KIT AGHI PER SCROSTATORE" vs "KIT AGHI PER RC5625")
    const noNumWords = parsedA.numbers.length === 0 ? parsedA.words : parsedB.words;
    if (hasOnlyAlphanumericModelCodeDifference(withNumStr, noNumWords)) {
      return true;
    }

    // Se uno ha numeri/codici modello e l'altro non ha alcun numero, evita match rischiosi se le parole non sono identiche
    if (parsedA.words.join(" ") !== parsedB.words.join(" ")) {
      return false;
    }
  }

  // Guardia su varianti a lettera singola (es. "TERRY UNIONBOX B" vs "TERRY UNIONBOX C")
  const IGNORED_SINGLE_LETTERS = new Set([
    "A",
    "D",
    "E",
    "G",
    "I",
    "L",
    "M",
    "N",
    "O",
    "P",
    "R",
    "S",
    "T",
    "X",
  ]);
  const singleLettersA = a
    .split(" ")
    .filter((w) => w.length === 1 && /^[A-Z]$/.test(w) && !IGNORED_SINGLE_LETTERS.has(w));
  const singleLettersB = b
    .split(" ")
    .filter((w) => w.length === 1 && /^[A-Z]$/.test(w) && !IGNORED_SINGLE_LETTERS.has(w));
  if (singleLettersA.length > 0 && singleLettersB.length > 0) {
    const setLA = new Set(singleLettersA);
    const setLB = new Set(singleLettersB);
    const allMatch =
      singleLettersA.every((ch) => setLB.has(ch)) &&
      singleLettersB.every((ch) => setLA.has(ch));
    if (!allMatch) return false;
  }

  if (a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  const wordsA = parsedA.words;
  const wordsB = parsedB.words;
  if (wordsA.length === 0 || wordsB.length === 0) return false;

  const shorterWords = wordsA.length <= wordsB.length ? wordsA : wordsB;
  const longerWords = wordsA.length <= wordsB.length ? wordsB : wordsA;
  const common = shorterWords.filter((w1) =>
    longerWords.some((w2) => wordsAreSimilar(w1, w2))
  ).length;
  // Se tutte le parole della descrizione più corta (es. DDT) sono presenti nell'altra (es. ordine), ok;
  // altrimenti richiedi alta corrispondenza su entrambi i lati per evitare falsi positivi (es. FIAMMA OGIVA vs OGIVA PUNTA TONDA)
  if (common === shorterWords.length) return true;
  return (
    common / shorterWords.length >= 0.8 &&
    common / longerWords.length >= 0.75
  );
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

export function extractDdtNumbersFromOrder(
  order: Pick<ClientOrder, "linked_ddt_numbers" | "notes" | "items">
): string[] {
  const found = new Set<string>(extractPureDdtCitations(order.linked_ddt_numbers));
  const sources = [
    order.notes || "",
    ...(order.items || []).map((i) => i.description || ""),
  ];
  const regex = /\bddt[.\s]*(?:n\.?|nr\.?|n°)?\s*(\d{1,6})\b/gi;
  for (const src of sources) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(src)) !== null) {
      if (m[1]) found.add(m[1]);
    }
  }
  return Array.from(found);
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

export function doesOrderReferenceMatch(ddtRefRaw: string, targetRaw: string): boolean {
  const ddtRef = String(ddtRefRaw || "").trim().toUpperCase();
  const target = String(targetRaw || "").trim().toUpperCase();
  if (!ddtRef || !target || target.length < 4) return false;
  if (ddtRef.includes(target)) return true;

  // Confronto alfanumerico compatto (es. "RDA_0011899050" vs "RDA 0011899050")
  const compactDdt = ddtRef.replace(/[^A-Z0-9]/g, "");
  const compactTarget = target.replace(/[^A-Z0-9]/g, "");
  if (compactTarget.length >= 4 && compactDdt.includes(compactTarget)) return true;

  // Confronto sul nucleo numerico >= 5 cifre senza zeri iniziali (es. "RDA_0011899050" vs "rda 11899050")
  const targetNums = (target.match(/\d+/g) || [])
    .map((n) => n.replace(/^0+/, ""))
    .filter((n) => n.length >= 5);
  if (targetNums.length > 0) {
    const ddtNums = new Set(
      (ddtRef.match(/\d+/g) || []).map((n) => n.replace(/^0+/, "")).filter(Boolean)
    );
    if (targetNums.some((n) => ddtNums.has(n))) {
      return true;
    }
  }
  return false;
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
      `SELECT id, doc_number, doc_date, client_name, order_reference, total_taxable_subunits
       FROM ddt_documents
       WHERE deleted_at IS NULL
         AND COALESCE(LOWER(TRIM(status)), '') NOT IN ('bozza', 'annullato')
         AND doc_number IS NOT NULL
         AND TRIM(CAST(doc_number AS TEXT)) != ''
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
    const linkedNums = extractDdtNumbersFromOrder(order).map((s) =>
      s.toUpperCase()
    );

    for (const ddt of ddts) {
      const ddtDate = String(ddt.doc_date || "");
      if (!isDdtDateCompatibleWithOrder(ddtDate, order.order_date)) {
        continue;
      }

      const ref = String(ddt.order_reference || "").toUpperCase();
      const docNum = String(ddt.doc_number || "").toUpperCase();

      const matchedByOrderNum = doesOrderReferenceMatch(ref, ordNum);
      const matchedByRef = doesOrderReferenceMatch(ref, custRef);
      const matchedByDdtNum = Boolean(docNum && linkedNums.includes(docNum));

      if (matchedByOrderNum || matchedByRef || matchedByDdtNum) {
        matches.push({
          id: ddt.id,
          doc_number: String(ddt.doc_number || ""),
          doc_date: ddtDate,
          client_name: String(ddt.client_name || ""),
          order_reference: String(ddt.order_reference || ""),
          total_taxable: MonetaryValue.fromSubunits(ddt.total_taxable_subunits || 0).toNumber(),
        });
      }
    }
    if (matches.length > 0) {
      result.set(order.id, matches);
    }
  }

  return result;
}

export function isCumulativeDdtTotalMatch(
  order: Pick<ClientOrder, "total_net" | "linked_ddt_numbers" | "notes" | "items">,
  matchedDdts: MatchedDdtInfo[]
): boolean {
  if (matchedDdts.length === 0 || order.items.length === 0) return false;
  const itemsSum = order.items.reduce((acc, it) => acc + Number(it.total_amount || 0), 0);
  const orderTotal = Number(order.total_net || 0) || itemsSum;
  if (orderTotal <= 0) return false;

  const textBlob = [
    order.linked_ddt_numbers || "",
    order.notes || "",
    ...order.items.map((i) => i.description || ""),
  ].join(" ");

  for (const ddt of matchedDdts) {
    const docNum = String(ddt.doc_number || "").trim();
    const ddtTotal = Number(ddt.total_taxable || 0);
    if (!docNum || ddtTotal <= 0) continue;

    const escapedNum = docNum.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const citedRegex = new RegExp(`\\bddt[.\\s]*(?:n\\.?|nr\\.?|n°)?\\s*${escapedNum}\\b`, "i");
    const isExplicitlyCited =
      citedRegex.test(textBlob) ||
      extractPureDdtCitations(order.linked_ddt_numbers).includes(docNum);

    if (
      (isExplicitlyCited || (order.items.length === 1 && matchedDdts.length === 1)) &&
      Math.abs(orderTotal - ddtTotal) <= 0.1
    ) {
      return true;
    }
  }

  return false;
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
  if (orders.length === 0) {
    return { orders, ddtMatches, quoteMatches };
  }

  const hasDdtDeliveredItems = orders.some(
    (o) =>
      o.status !== "annullato" &&
      o.items.some((it) => it.delivery_source === "ddt" && it.delivered_quantity > 0)
  );
  if (ddtMatches.size === 0 && !hasDdtDeliveredItems) {
    return { orders, ddtMatches, quoteMatches };
  }

  const allMatchedDdtIds = Array.from(
    new Set(
      Array.from(ddtMatches.values())
        .flat()
        .map((d) => String(d.id))
    )
  );

  const db = await getDatabase();
  let ddtItemsRows: any[] = [];
  if (allMatchedDdtIds.length > 0) {
    const placeholders = allMatchedDdtIds.map(() => "?").join(", ");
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
    if (order.status === "annullato" || order.items.length === 0) {
      updatedOrders.push(order);
      continue;
    }

    if (!matched || matched.length === 0) {
      // Se in precedenza un DDT (es. bozza poi esclusa o eliminata) aveva marcato righe come consegnate, ripristina.
      const hasStaleDdtDelivery = order.items.some(
        (it) => it.delivery_source === "ddt" && it.delivered_quantity > 0
      );
      if (!hasStaleDdtDelivery) {
        updatedOrders.push(order);
        continue;
      }

      const resetItems = order.items.map((item) =>
        item.delivery_source === "ddt" && item.delivered_quantity > 0
          ? { ...item, delivered_quantity: 0, delivery_source: "" as const }
          : item
      );
      const nextStatus = computeDynamicOrderStatus(resetItems, order.status);
      await withSqliteBusyRetry(async () => {
        for (let i = 0; i < resetItems.length; i++) {
          if (resetItems[i].delivered_quantity !== order.items[i].delivered_quantity) {
            await db.execute(
              `UPDATE client_order_items SET delivered_quantity = 0, delivery_source = '' WHERE id = ?`,
              [resetItems[i].id]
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

      updatedOrders.push({
        ...order,
        status: nextStatus,
        items: resetItems,
      });
      continue;
    }

    const candidateDdtItems = matched.flatMap((m) => itemsByDdtId.get(String(m.id)) || []);
    let anyItemChanged = false;
    let nextItems = order.items;

    // 1. Match puntuale per singola descrizione articolo
    const isCumulative = isCumulativeDdtTotalMatch(order, matched);
    if (candidateDdtItems.length > 0 && !isCumulative) {
      nextItems = order.items.map((item) => {
        let matchedQty = 0;
        for (const ddtItem of candidateDdtItems) {
          if (doItemDescriptionsMatch(item.description, ddtItem.description)) {
            matchedQty += ddtItem.quantity > 0 ? ddtItem.quantity : item.quantity;
          }
        }
        const clamped =
          matchedQty > 0
            ? item.quantity > 0
              ? Math.min(item.quantity, matchedQty)
              : matchedQty
            : 0;
        if (clamped > item.delivered_quantity) {
          anyItemChanged = true;
          return { ...item, delivered_quantity: clamped, delivery_source: "ddt" as const };
        }
        if (item.delivery_source === "ddt" && clamped < item.delivered_quantity) {
          anyItemChanged = true;
          return { ...item, delivered_quantity: clamped, delivery_source: "ddt" as const };
        }
        return item;
      });
    }

    // 2. Match cumulativo a consuntivo (es. WEPA "bidoni e fascette ddt.3239 10/12/26" € 110 == DDT 3239 € 110)
    if (isCumulative) {
      nextItems = nextItems.map((item) => {
        if (item.delivered_quantity < item.quantity) {
          anyItemChanged = true;
          return { ...item, delivered_quantity: item.quantity, delivery_source: "ddt" as const };
        }
        return item;
      });
    }

    const nextStatus = computeDynamicOrderStatus(nextItems, order.status);
    if (anyItemChanged || nextStatus !== order.status) {
      await withSqliteBusyRetry(async () => {
        for (let i = 0; i < nextItems.length; i++) {
          if (nextItems[i].delivered_quantity !== order.items[i].delivered_quantity) {
            await db.execute(
              `UPDATE client_order_items SET delivered_quantity = ?, delivery_source = ? WHERE id = ?`,
              [nextItems[i].delivered_quantity, nextItems[i].delivery_source || "ddt", nextItems[i].id]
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

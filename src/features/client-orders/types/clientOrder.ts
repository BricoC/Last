export type ClientOrderStatus = "da_consegnare" | "parziale" | "consegnato" | "annullato";

export interface ClientOrderItem {
  id: string;
  order_id: string;
  line_number: number;
  article_code: string;
  description: string;
  quantity: number;
  delivered_quantity: number;
  unit: string;
  unit_price: number;
  discount_pct?: string;
  total_amount: number;
  requested_delivery_date: string;
  notes: string;
  delivery_source?: "ddt" | "manual" | "";
}

export interface ClientOrder {
  id: string;
  client_name: string;
  destination_name: string;
  order_number: string;
  customer_ref: string;
  order_date: string;
  requested_delivery_date: string;
  total_net: number;
  total_gross: number;
  currency: string;
  payment_terms: string;
  notes: string;
  internal_notes?: string;
  source_filename: string;
  source_hash: string;
  status: ClientOrderStatus;
  linked_ddt_numbers: string;
  raw_extracted_json?: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  items: ClientOrderItem[];
}

export interface ExtractedClientOrderItem {
  lineNumber: number;
  articleCode: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  discountPct?: string;
  totalAmount: number;
  requestedDeliveryDate: string;
  notes: string;
}

export interface ExtractedClientOrder {
  clientName: string;
  destinationName: string;
  orderNumber: string;
  customerRef: string;
  orderDate: string;
  requestedDeliveryDate: string;
  totalNet: number;
  totalGross: number;
  currency: string;
  paymentTerms: string;
  notes: string;
  mentionedDdt: string;
  mentionedQuote?: string;
  items: ExtractedClientOrderItem[];
}

export interface MatchedDdtInfo {
  id: number | string;
  doc_number: string;
  doc_date: string;
  client_name: string;
  order_reference: string;
  total_taxable?: number;
}

export interface MatchedQuoteInfo {
  id: string;
  quote_code: string;
  doc_date: string;
  client_name: string;
  subject: string;
}

export interface PdfImportDraft {
  localId: string;
  filename: string;
  sourceHash: string;
  state: "pending" | "parsing" | "ready" | "error";
  error?: string;
  duplicateOfOrderId?: string;
  duplicateLabel?: string;
  extracted?: ExtractedClientOrder;
  selected: boolean;
}

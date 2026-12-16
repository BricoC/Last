export interface DdtFromOrderDraftItem {
  code?: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: number;
  discountPct?: string;
}

export interface DdtFromOrderDraft {
  clientId?: string;
  clientName: string;
  clientAddress?: string;
  clientCity?: string;
  clientVat?: string;
  clientFiscalCode?: string;
  clientSdi?: string;
  paymentMethod?: string;
  destinationName: string;
  destinationAddress: string;
  destinationCity: string;
  orderReference: string;
  items: DdtFromOrderDraftItem[];
}

type OpenDdtListener = (ddtId: string) => void;
type CreateDdtFromOrderListener = (draft: DdtFromOrderDraft) => void;

const EVENT_NAME = "last:ddt-open-request";
const CREATE_FROM_ORDER_EVENT = "last:ddt-create-from-order";
let pendingDdtId: string | null = null;
let pendingCreateDraft: DdtFromOrderDraft | null = null;

export function requestOpenDdt(ddtId: string): void {
  pendingDdtId = ddtId;
  window.dispatchEvent(new Event(EVENT_NAME));
}

export function subscribeToOpenDdt(listener: OpenDdtListener): () => void {
  const consume = () => {
    if (!pendingDdtId) return;
    const id = pendingDdtId;
    pendingDdtId = null;
    listener(id);
  };
  window.addEventListener(EVENT_NAME, consume);
  consume();
  return () => window.removeEventListener(EVENT_NAME, consume);
}

export function requestCreateDdtFromOrder(draft: DdtFromOrderDraft): void {
  pendingCreateDraft = draft;
  window.dispatchEvent(new Event(CREATE_FROM_ORDER_EVENT));
}

export function subscribeToCreateDdtFromOrder(
  listener: CreateDdtFromOrderListener
): () => void {
  const consume = () => {
    if (!pendingCreateDraft) return;
    const draft = pendingCreateDraft;
    pendingCreateDraft = null;
    listener(draft);
  };
  window.addEventListener(CREATE_FROM_ORDER_EVENT, consume);
  consume();
  return () => window.removeEventListener(CREATE_FROM_ORDER_EVENT, consume);
}

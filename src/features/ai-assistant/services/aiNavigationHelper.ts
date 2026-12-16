import { getDatabase } from "@/shared/data-layer/database";

const MODULE_TITLES: Record<string, string> = {
  dashboard: "Dashboard",
  "ddt-studio": "DDT Studio",
  orders: "Order Manager",
  "price-lists": "Listino Generale",
  "client-lists": "Listini Clienti",
  quotes: "Preventivi",
  offers: "Offerte",
  "or-numbers": "OR Numbers",
  "ddt-list": "DDT List",
  "ddt-articles": "DDT Articoli",
  "ddt-archive": "Archivio DDT",
  invoices: "Fatture Elettroniche",
  clients: "Clienti",
  "supplier-price-lists": "Listini Fornitori",
  notes: "Note",
};

export interface AssistantPopupPayload {
  componentId: string;
  title: string;
  ddtId?: string;
}

export const AI_ASSISTANT_OPEN_POPUP_EVENT = "ai-assistant-open-popup";

export async function openAssistantLink(kind: "ddt" | "page", target: string): Promise<void> {
  const cleanTarget = target.trim();
  if (!cleanTarget) return;

  if (kind === "ddt") {
    let ddtId = cleanTarget;
    if (/^\d+$/.test(cleanTarget)) {
      try {
        const db = await getDatabase();
        const rows = await db.select<{ id: string }[]>(
          "SELECT id FROM ddt_documents WHERE doc_number = $1 AND deleted_at IS NULL ORDER BY year DESC, updated_at DESC LIMIT 1",
          [parseInt(cleanTarget, 10)]
        );
        if (rows && rows[0]?.id) {
          ddtId = rows[0].id;
        }
      } catch {
        // fallback to cleanTarget
      }
    }
    const payload: AssistantPopupPayload = {
      componentId: "ddt-studio",
      title: /^\d+$/.test(cleanTarget) ? `DDT Studio — DDT ${cleanTarget}` : "DDT Studio",
      ddtId,
    };
    window.dispatchEvent(new CustomEvent<AssistantPopupPayload>(AI_ASSISTANT_OPEN_POPUP_EVENT, { detail: payload }));
    return;
  }

  if (kind === "page") {
    const title = MODULE_TITLES[cleanTarget] || cleanTarget;
    const payload: AssistantPopupPayload = {
      componentId: cleanTarget,
      title,
    };
    window.dispatchEvent(new CustomEvent<AssistantPopupPayload>(AI_ASSISTANT_OPEN_POPUP_EVENT, { detail: payload }));
  }
}

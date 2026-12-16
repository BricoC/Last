import { invoke } from "@tauri-apps/api/core";
import { jsPDF } from "jspdf";
import ExcelJS from "exceljs";
import type { ClientOrder, ClientOrderItem, MatchedDdtInfo } from "../types/clientOrder";

function formatDateIt(iso: string): string {
  if (!iso) return "-";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
}

function formatStatusLabel(status: ClientOrder["status"]): string {
  switch (status) {
    case "da_consegnare":
      return "Da consegnare";
    case "parziale":
      return "Parziale";
    case "consegnato":
      return "Consegnato";
    case "annullato":
      return "Annullato";
  }
}

function formatItemDeliveryLabel(item: Pick<ClientOrderItem, "quantity" | "delivered_quantity">): string {
  const qty = Number(item.quantity || 0);
  const del = Number(item.delivered_quantity || 0);
  if (qty > 0 ? del >= qty : del > 0) return "Consegnato";
  if (del > 0) return `Parziale (${del}/${qty})`;
  return "Da consegnare";
}

async function saveBinaryReportToDesktop(
  filename: string,
  bytes: number[],
  mimeType: string
): Promise<{ filename: string; path: string }> {
  try {
    const savedPath = await invoke<string>("save_file_to_desktop", { filename, bytes });
    return { filename, path: savedPath || filename };
  } catch {
    try {
      const savedPath = await invoke<string>("save_pdf_to_desktop", { filename, bytes });
      return { filename, path: savedPath || filename };
    } catch (err) {
      console.warn("[ClientOrderReportService] Fallback download browser:", err);
      const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { filename, path: filename };
    }
  }
}

export async function exportClientOrdersReportPdf(
  orders: ClientOrder[],
  ddtMatches: Map<string, MatchedDdtInfo[]>,
  title = "Resoconto Ordini Clienti da Consegnare"
): Promise<{ filename: string; path: string }> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 14) {
      doc.addPage();
      y = 16;
    }
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(title, margin, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const todayStr = new Date().toLocaleDateString("it-IT");
  doc.text(`Generato il ${todayStr} — Ordini: ${orders.length}`, pageWidth - margin, y, {
    align: "right",
  });
  y += 6;

  doc.setDrawColor(200, 200, 200);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  for (const order of orders) {
    ensureSpace(22 + order.items.length * 5);

    doc.setFillColor(243, 244, 246);
    doc.rect(margin, y - 4, pageWidth - margin * 2, 12, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(`${order.client_name} — Ordine ${order.order_number}`, margin + 2, y);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(
      `Ordine del: ${formatDateIt(order.order_date)} | Stato: ${formatStatusLabel(order.status)}`,
      pageWidth - margin - 2,
      y,
      { align: "right" }
    );
    y += 5;

    const subParts: string[] = [];
    if (order.destination_name) subParts.push(`Dest: ${order.destination_name}`);
    if (order.customer_ref) subParts.push(`Rif: ${order.customer_ref}`);
    const matched = ddtMatches.get(order.id) || [];
    if (matched.length > 0) {
      subParts.push(`DDT collegati: ${matched.map((d) => `${d.doc_number} (${d.doc_date})`).join(", ")}`);
    } else if (order.linked_ddt_numbers) {
      subParts.push(`DDT citati: ${order.linked_ddt_numbers}`);
    }

    doc.setFontSize(8);
    doc.setTextColor(75, 85, 99);
    doc.text(subParts.join("  |  ").slice(0, 120), margin + 2, y);
    doc.setTextColor(0, 0, 0);
    y += 6;

    for (const item of order.items) {
      ensureSpace(6);
      const itemStatus = formatItemDeliveryLabel(item);
      const qtyText = `${item.quantity} ${item.unit || "PZ"} — ${itemStatus}`;
      const codePrefix = item.article_code ? `[${item.article_code}] ` : "";
      const desc = `${codePrefix}${item.description}`.replace(/\s+/g, " ");
      const lines = doc.splitTextToSize(desc, pageWidth - margin * 2 - 54);
      doc.setFontSize(8.5);
      doc.text(lines[0] || "", margin + 4, y);
      doc.setFont("helvetica", "bold");
      doc.text(qtyText, pageWidth - margin - 2, y, { align: "right" });
      doc.setFont("helvetica", "normal");
      y += 4.8;
    }

    y += 4;
  }

  const fileDate = new Date().toISOString().slice(0, 10);
  const filename = `Resoconto_Ordini_Clienti_${fileDate}.pdf`;
  const bytes = Array.from(new Uint8Array(doc.output("arraybuffer")));
  return await saveBinaryReportToDesktop(filename, bytes, "application/pdf");
}

export async function exportClientOrdersReportExcel(
  orders: ClientOrder[],
  ddtMatches: Map<string, MatchedDdtInfo[]>
): Promise<{ filename: string; path: string }> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Ordini da Consegnare");

  sheet.columns = [
    { header: "Stato Ordine", key: "status", width: 16 },
    { header: "Cliente", key: "client_name", width: 28 },
    { header: "Destinazione Merce", key: "destination_name", width: 32 },
    { header: "N° Ordine", key: "order_number", width: 16 },
    { header: "Riferimento", key: "customer_ref", width: 18 },
    { header: "Data Ordine", key: "order_date", width: 14 },
    { header: "Cod. Articolo", key: "article_code", width: 16 },
    { header: "Descrizione Articolo", key: "description", width: 45 },
    { header: "Quantità", key: "quantity", width: 12 },
    { header: "Consegnati", key: "delivered_quantity", width: 12 },
    { header: "Stato Articolo", key: "item_status", width: 16 },
    { header: "U.M.", key: "unit", width: 8 },
    { header: "Prezzo Unit.", key: "unit_price", width: 13 },
    { header: "Totale Riga", key: "total_amount", width: 13 },
    { header: "DDT Collegati", key: "ddt", width: 22 },
  ];

  sheet.getRow(1).font = { bold: true };

  for (const order of orders) {
    const matched = ddtMatches.get(order.id) || [];
    const ddtText =
      matched.length > 0
        ? matched.map((d) => `${d.doc_number} (${d.doc_date})`).join(", ")
        : order.linked_ddt_numbers;

    const rowsToWrite =
      order.items.length > 0
        ? order.items
        : [
            {
              article_code: "",
              description: "(Nessuna riga articolo)",
              quantity: 0,
              delivered_quantity: 0,
              unit: "",
              unit_price: 0,
              total_amount: order.total_net,
            },
          ];

    for (const item of rowsToWrite) {
      sheet.addRow({
        status: formatStatusLabel(order.status),
        client_name: order.client_name,
        destination_name: order.destination_name,
        order_number: order.order_number,
        customer_ref: order.customer_ref,
        order_date: formatDateIt(order.order_date),
        article_code: item.article_code,
        description: item.description,
        quantity: item.quantity,
        delivered_quantity: item.delivered_quantity,
        item_status: formatItemDeliveryLabel(item),
        unit: item.unit,
        unit_price: item.unit_price,
        total_amount: item.total_amount,
        ddt: ddtText,
      });
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const bytes = Array.from(new Uint8Array(buffer as ArrayBuffer));
  const fileDate = new Date().toISOString().slice(0, 10);
  const filename = `Resoconto_Ordini_Clienti_${fileDate}.xlsx`;
  return await saveBinaryReportToDesktop(
    filename,
    bytes,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

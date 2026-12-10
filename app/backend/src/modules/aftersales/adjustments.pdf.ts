/**
 * Relatório de ajustes pós-montagem (modelo "Relatorio_Pos_Montagem" da loja):
 * as pendências em aberto de cada ambiente e as compras e serviços externos.
 * Separado da rota para ser testado sem banco.
 */
import { BRAND, PAGE, brandDocument, brandField, brandSection, brandTable, brandTitle, ensureSpace } from "../../lib/brand-pdf";
import { PENDENCY_KIND_LABEL, SERVICE_TYPE_LABEL, adjustmentsReport, type ReportPendency } from "./inspection-rooms.rules";

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split("-").reverse().join("/") : "");

export type AdjustmentsData = {
  client: string;
  project: { code: string; name: string };
  address: string | null;
  issuedAt: Date;
  rooms: { name: string; pendencies: ReportPendency[] }[];
};

export function adjustmentsPdf(d: AdjustmentsData): Promise<Buffer> {
  const { doc, done, width } = brandDocument();
  const r = adjustmentsReport(d.rooms);
  brandTitle(doc, "Relatório de ajustes pós-montagem", `${d.client} · ${d.project.code} — ${d.project.name} · emitido em ${day(d.issuedAt)}`);
  if (d.address) brandField(doc, "Endereço", d.address);
  brandField(doc, "Ajustes previstos", r.count ? `${r.count} ${r.count === 1 ? "ação" : "ações"} em ${r.byRoom.length} ${r.byRoom.length === 1 ? "ambiente" : "ambientes"}` : "nenhum em aberto");
  doc.moveDown(0.6);

  for (const room of r.byRoom) {
    ensureSpace(doc, 60);
    brandSection(doc, room.name);
    brandTable(
      doc,
      [{ label: "Ajuste previsto", w: 0.46 }, { label: "Responsável", w: 0.2 }, { label: "Prazo", w: 0.12 }, { label: "Etapa", w: 0.1 }, { label: "Tipo", w: 0.12 }],
      room.items.map((p) => [
        [p.description, p.kind === "MUDANCA_AMBIENTE" && p.targetRoomName ? `(vai para ${p.targetRoomName})` : "", p.note ? `— ${p.note}` : ""].filter(Boolean).join(" "),
        p.responsible ?? "",
        day(p.dueDate),
        p.stage ?? "",
        PENDENCY_KIND_LABEL[p.kind] ?? "",
      ]),
      18,
      true
    );
    doc.moveDown(0.6);
  }

  if (r.purchases.length) {
    ensureSpace(doc, 60);
    brandSection(doc, "Compras e serviços externos");
    brandTable(
      doc,
      [{ label: "Qtd.", w: 0.08 }, { label: "Material", w: 0.25 }, { label: "Serviço", w: 0.13 }, { label: "Ambiente", w: 0.16 }, { label: "Responsável", w: 0.15 }, { label: "Data", w: 0.13 }, { label: "Obs.", w: 0.1 }],
      r.purchases.map((p) => [p.quantity ?? "", p.material || p.description, SERVICE_TYPE_LABEL[p.serviceType ?? ""] ?? p.serviceType ?? "", p.room, p.responsible ?? "", day(p.dueDate), p.note ?? ""]),
      18,
      true
    );
  }
  if (!r.count && !r.purchases.length) {
    doc.font("Helvetica").fontSize(10).fillColor(BRAND.muted).text("Não há ajustes em aberto nesta obra.", PAGE.left, doc.y, { width });
  }
  doc.end();
  return done;
}

/**
 * Relatório de visita à obra (modelo "Relatório de Visita à Obra" da loja): um
 * registro do diário, ou todos, com fotos. Separado da rota para ser testado sem banco.
 */
import { BRAND, PAGE, brandDocument, brandField, brandSection, brandTitle, ensureSpace } from "../../lib/brand-pdf";

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split("-").reverse().join("/") : "");

export const VISIT_STATUS_LABEL: Record<string, string> = { EM_ANDAMENTO: "Em andamento", PARADA: "Parada", CONCLUIDA: "Concluída" };

export type DiaryReportEntry = {
  createdAt: Date;
  author: string | null;
  contractor: string | null;
  visitDate: Date | null;
  team: string | null;
  visitStatus: string | null;
  progressPct: number | null;
  roomsChecked: string[];
  room: string | null;
  description: string;
  problems: string | null;
  missingParts: string | null;
  materialsUsed: string | null;
  materialsNeeded: string | null;
  materialsRequestedTo: string | null;
  materialsEta: Date | null;
  nextServices: string | null;
  nextVisitAt: Date | null;
  expectedFinishAt: Date | null;
  /** fotos (bytes) e os nomes de todos os arquivos */
  photos: Buffer[];
  files: string[];
};

export type DiaryReportData = {
  client: string;
  project: { code: string; name: string };
  address: string | null;
  /** pendências em aberto da obra (aba Pendências), uma por linha */
  openPendencies: string[];
  entries: DiaryReportEntry[];
};

export function diaryPdf(d: DiaryReportData): Promise<Buffer> {
  const { doc, done, width } = brandDocument();
  const single = d.entries.length === 1;
  brandTitle(doc, single ? "Relatório de visita à obra" : "Diário de obra", `${d.client} · ${d.project.code} — ${d.project.name}`);
  if (d.address) brandField(doc, "Endereço", d.address);
  if (!single) brandField(doc, "Registros", String(d.entries.length));
  doc.moveDown(0.5);

  const text = (label: string, value: string | null | undefined) => {
    if (!value || !value.trim()) return;
    ensureSpace(doc, 30);
    brandField(doc, label, value.trim());
  };

  d.entries.forEach((e, i) => {
    if (i > 0) {
      ensureSpace(doc, 120);
      doc.moveDown(0.6);
      doc.moveTo(PAGE.left, doc.y).lineTo(PAGE.left + width, doc.y).lineWidth(0.6).strokeColor(BRAND.line).stroke();
      doc.moveDown(0.6);
    }
    brandSection(doc, `Visita de ${day(e.visitDate ?? e.createdAt)}`);
    text("Responsável pela visita", e.author ?? e.contractor);
    text("Equipe de montagem", e.team ?? e.contractor);
    text("Ambientes verificados", (e.roomsChecked.length ? e.roomsChecked : e.room ? [e.room] : []).join(", "));
    text("Situação", [e.visitStatus ? VISIT_STATUS_LABEL[e.visitStatus] ?? e.visitStatus : null, e.progressPct != null ? `${e.progressPct}% concluído` : null].filter(Boolean).join(" · "));
    text("Serviços executados", e.description);
    text("Ocorrências", e.problems);
    text("Peças faltando", e.missingParts);
    text("Materiais usados", e.materialsUsed);
    text("Materiais necessários", e.materialsNeeded);
    text("Pedido encaminhado para", e.materialsRequestedTo);
    text("Previsão dos materiais", day(e.materialsEta));
    text("Próximos serviços", e.nextServices);
    text("Retorno previsto", day(e.nextVisitAt));
    text("Previsão de conclusão", day(e.expectedFinishAt));

    // fotos em grade de 3; formato que o PDF não abre (HEIC…) fica só na lista de arquivos
    const size = (width - 20) / 3;
    let col = 0;
    for (const photo of e.photos) {
      if (col === 0) ensureSpace(doc, size + 10);
      const x = PAGE.left + col * (size + 10);
      const y = doc.y;
      try {
        doc.image(photo, x, y, { fit: [size, size], align: "center", valign: "center" });
      } catch {
        continue;
      }
      col++;
      if (col === 3) {
        col = 0;
        doc.y = y + size + 10;
      }
    }
    if (col) doc.y += size + 10;
    doc.x = PAGE.left;
    if (e.files.length > e.photos.length) text("Arquivos", e.files.join(", "));
  });

  if (d.openPendencies.length) {
    ensureSpace(doc, 60);
    doc.moveDown(0.6);
    brandSection(doc, "Pendências em aberto da obra");
    for (const p of d.openPendencies) {
      ensureSpace(doc, 16);
      doc.font("Helvetica").fontSize(9.5).fillColor(BRAND.ink).text(`• ${p}`, PAGE.left, doc.y, { width });
    }
  }

  // validação, como no modelo
  ensureSpace(doc, 90);
  doc.moveDown(2.2);
  const y = doc.y + 24;
  const third = (width - 40) / 3;
  ["Responsável pela visita", "Responsável pela montagem", "Acompanhamento Mobieer"].forEach((label, i) => {
    const x = PAGE.left + i * (third + 20);
    doc.moveTo(x, y).lineTo(x + third, y).lineWidth(0.6).strokeColor(BRAND.ink).stroke();
    doc.font("Helvetica").fontSize(8.5).fillColor(BRAND.ink).text(label, x, y + 4, { width: third, align: "center" });
  });
  doc.end();
  return done;
}

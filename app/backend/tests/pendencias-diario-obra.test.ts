/**
 * Pendências da finalização da montagem e relatório de visita à obra.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { adjustmentsReport, pendencyLate, PENDENCY_KIND_LABEL, roomStatusProblem } from "../src/modules/aftersales/inspection-rooms.rules";
import { adjustmentsPdf } from "../src/modules/aftersales/adjustments.pdf";
import { diaryPdf, type DiaryReportEntry } from "../src/modules/fieldwork/diary.pdf";

const p = (o: Partial<Parameters<typeof adjustmentsReport>[0][number]["pendencies"][number]>) => ({ kind: "OUTRA", status: "ABERTA", description: "Ajustar porta", ...o });

test("pendência atrasada: aberta e com prazo antes de hoje", () => {
  assert.equal(pendencyLate({ status: "ABERTA", dueDate: new Date("2026-12-08T00:00:00Z") }, "2026-12-09"), true);
  assert.equal(pendencyLate({ status: "ABERTA", dueDate: new Date("2026-12-09T00:00:00Z") }, "2026-12-09"), false);
  assert.equal(pendencyLate({ status: "RESOLVIDA", dueDate: new Date("2026-12-01T00:00:00Z") }, "2026-12-09"), false);
  assert.equal(pendencyLate({ status: "ABERTA", dueDate: null }, "2026-12-09"), false);
});

test("relatório de ajustes: só as abertas, por ambiente, com as compras à parte", () => {
  const r = adjustmentsReport([
    { name: "Cozinha", pendencies: [p({}), p({ status: "RESOLVIDA", description: "feito" }), p({ kind: "COMPRA_SERVICO", description: "Fruteira", material: "Fruteira de canto", quantity: "1" })] },
    { name: "Sala", pendencies: [p({ status: "RESOLVIDA" })] },
    { name: "Quarto", pendencies: [p({ kind: "PECA_FALTANTE", description: "Porta do aéreo" })] },
  ]);
  assert.deepEqual(r.byRoom.map((x) => [x.name, x.items.map((i) => i.description)]), [["Cozinha", ["Ajustar porta"]], ["Quarto", ["Porta do aéreo"]]]);
  assert.deepEqual(r.purchases.map((x) => [x.room, x.material]), [["Cozinha", "Fruteira de canto"]]);
  assert.equal(r.count, 2);
  // compra não bloqueia a conclusão do ambiente; peça faltante continua bloqueando
  assert.equal(roomStatusProblem("APROVADO", [{ kind: "COMPRA_SERVICO", status: "ABERTA" }]), null);
  assert.ok(PENDENCY_KIND_LABEL.COMPRA_SERVICO);
});

test("PDFs saem mesmo sem pendências, sem fotos ou com foto que não abre", async () => {
  const a = await adjustmentsPdf({ client: "Cliente", project: { code: "PRJ-1", name: "Casa" }, address: null, issuedAt: new Date(), rooms: [{ name: "Cozinha", pendencies: [p({ responsible: "Diena", dueDate: new Date("2026-12-20T00:00:00Z"), stage: "1" }), p({ kind: "COMPRA_SERVICO", material: "MDF", serviceType: "CORTE" })] }] });
  assert.equal(a.subarray(0, 4).toString(), "%PDF");
  const vazio = await adjustmentsPdf({ client: "Cliente", project: { code: "PRJ-1", name: "Casa" }, address: "Rua X", issuedAt: new Date(), rooms: [] });
  assert.equal(vazio.subarray(0, 4).toString(), "%PDF");
  const e: DiaryReportEntry = {
    createdAt: new Date(), author: "Ana", contractor: null, visitDate: new Date("2026-12-09T00:00:00Z"), team: "Vagnardo", visitStatus: "EM_ANDAMENTO", progressPct: 60,
    roomsChecked: ["Cozinha", "Sala"], room: null, description: "Montagem dos aéreos", problems: null, missingParts: "Porta", materialsUsed: null, materialsNeeded: "Corrediça 450",
    materialsRequestedTo: "Compras", materialsEta: null, nextServices: "Rodapé", nextVisitAt: new Date("2026-12-12T00:00:00Z"), expectedFinishAt: null,
    photos: [Buffer.from("não é imagem")], files: ["foto.heic"],
  };
  const d = await diaryPdf({ client: "Cliente", project: { code: "PRJ-1", name: "Casa" }, address: null, openPendencies: ["Cozinha: ajustar porta"], entries: [e, { ...e, visitStatus: null }] });
  assert.equal(d.subarray(0, 4).toString(), "%PDF");
});

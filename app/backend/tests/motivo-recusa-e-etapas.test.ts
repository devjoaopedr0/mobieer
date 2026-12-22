/**
 * Motivo de o cliente não querer o orçamento (vira métrica nos indicadores) e
 * produção por etapa da fábrica (cortes, fita de borda…).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { quotesSummary, rejectedByReason, type QuoteRow } from "../src/modules/overview/indicators.rules";
import { areaFromMeasures, edgeIndex, stepKeyOf, stepMetrics } from "../src/modules/productivity/step-metrics.rules";

const d = (s: string) => new Date(`${s}T12:00:00Z`);
const q = (over: Partial<QuoteRow>): QuoteRow => ({ status: "REJECTED", total: 1000, createdAt: d("2026-11-01"), sentAt: null, approvedAt: null, updatedAt: d("2026-12-30"), seller: "Ana", ...over });

test("recusados por motivo: do mais frequente; os antigos sem motivo ficam em 'Não informado'", () => {
  const r = rejectedByReason([q({ lostReasonCode: "PRECO" }), q({ lostReasonCode: "PRECO", total: 500 }), q({ lostReasonCode: "PRAZO" }), q({})]);
  assert.deepEqual(r.map((x) => [x.label, x.count, x.total]), [["Preço", 2, 1500], ["Prazo", 1, 1000], ["Não informado", 1, 1000]]);
});

test("recusa conta no mês em que foi registrada (rejectedAt), não na última edição", () => {
  const rows = [q({ rejectedAt: d("2026-12-05"), lostReasonCode: "CONCORRENCIA", updatedAt: d("2027-01-10") }), q({ rejectedAt: d("2026-11-20"), lostReasonCode: "PRECO" })];
  const s = quotesSummary(rows, d("2026-12-01"), d("2027-01-01"), d("2026-12-21"));
  assert.equal(s.rejected.count, 1);
  assert.deepEqual(s.rejected.byReason.map((x) => x.code), ["CONCORRENCIA"]);
});

test("etapa do roteiro com nome de setor soma com o setor", () => {
  assert.equal(stepKeyOf("Fita de borda"), stepKeyOf("02 - fita de  borda"));
  assert.equal(stepKeyOf("Furação"), "FURACAO");
});

test("produção por etapa: peças, unidades, quem fez, na ordem do processo e sem contar duas vezes", () => {
  const m = stepMetrics([
    { key: "FITA_BORDA", label: "Fita de borda", order: 1, itemId: "p1", units: 2, person: "Rui" },
    { key: "CORTE", label: "Corte", order: 0, itemId: "p1", units: 2, person: "Léo" },
    { key: "CORTE", label: "Corte", order: 0, itemId: "p2", units: 1, person: "Léo" },
    { key: "CORTE", label: "Corte", order: 0, itemId: "p2", units: 1, person: "Léo" }, // mesma peça pelo roteiro
    { key: "CORTE", label: "Corte", order: 0, itemId: "p3", units: 4, person: null },
  ]);
  assert.deepEqual(m.map((s) => [s.label, s.pieces, s.units]), [["Corte", 3, 7], ["Fita de borda", 1, 2]]);
  assert.deepEqual(m[0].people, [{ name: "Léo", pieces: 2, units: 3 }, { name: "Sem nome", pieces: 1, units: 4 }]);
});

test("medida da etapa: m² no corte e metros na fita, avisando quantas peças ficaram sem medida", () => {
  assert.equal(areaFromMeasures("1000 × 500 × 15,5 mm", 2), 1);
  assert.equal(areaFromMeasures("720,5 × 1000 mm", 1), 0.7205);
  assert.equal(areaFromMeasures("720.5 × 1000 × 18 mm", 1), 0.7205); // peça de reposição usa ponto
  assert.equal(areaFromMeasures("700 × 15 mm", 1), null); // comprimento e espessura: não é área
  assert.equal(areaFromMeasures("Ø 35 mm", 1), null);
  assert.equal(areaFromMeasures(null, 1), null);

  const m = stepMetrics([
    { key: "CORTE", label: "Corte", order: 0, itemId: "p1", units: 2, person: "Léo", measure: 1 },
    { key: "CORTE", label: "Corte", order: 0, itemId: "p1", units: 2, person: "Rui", measure: 1 }, // repetida: não soma de novo
    { key: "CORTE", label: "Corte", order: 0, itemId: "p2", units: 1, person: "Léo", measure: null },
    { key: "FURACAO", label: "Furação", order: 2, itemId: "p1", units: 2, person: "Léo", measure: null },
  ]);
  assert.deepEqual(m.map((s) => s.measure), [{ unit: "m²", total: 1, missing: 1 }, null]);
});

test("metros de fita vêm da importação: por unidade, com média entre peças iguais", () => {
  const base = { descricao: "Lateral", referencia: "L1", ambiente: "Cozinha", medidas: "700 × 500 × 15 mm", fita: "Branca" };
  const metros = edgeIndex([
    { ...base, quantidade: 2, fitaM: 4 },
    { ...base, quantidade: 2, fitaM: 2 },
    { ...base, descricao: "Fundo", fita: null, quantidade: 1, fitaM: 0 },
    { ...base, descricao: "Porta", quantidade: 1, fitaM: null },
  ]);
  assert.equal(metros(base, 2), 3);
  assert.equal(metros({ ...base, descricao: "Fundo", fita: null }, 1), 0); // sem fita é zero, não "sem medida"
  assert.equal(metros({ ...base, descricao: "Porta" }, 1), null);
  assert.equal(metros({ ...base, ambiente: "Suíte" }, 1), null);
});

/**
 * Motivo de o cliente não querer o orçamento (vira métrica nos indicadores) e
 * produção por etapa da fábrica (cortes, fita de borda…).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { quotesSummary, rejectedByReason, type QuoteRow } from "../src/modules/overview/indicators.rules";
import { stepKeyOf, stepMetrics } from "../src/modules/productivity/step-metrics.rules";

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

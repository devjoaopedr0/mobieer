/**
 * Relatório anual dos contratos fechados e jornada do ponto por dia da semana.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { annualRows, annualTotals, type ReportQuote } from "../src/modules/commercial/annual-report.rules";
import { buildMirror, defaultWorkWeek, parseWorkWeeks } from "../src/modules/hr/timeclock.service";

const q = (o: Partial<ReportQuote>): ReportQuote => ({
  number: "ORC-1", version: 1, kind: "PADRAO", status: "APPROVED", cancelReason: null, approvedAt: new Date("2026-03-10T15:00:00Z"), competenceDate: null,
  total: 1000, discount: 0, commissions: 50, client: "Ana", project: null, seller: "Bia", payment: "PIX", ...o,
});

test("relatório anual: ano da competência, versão trocada fora, situação de cada venda", () => {
  const rows = annualRows([
    q({ number: "ORC-1" }),
    // aceita em dezembro, competência transferida para janeiro do ano seguinte
    q({ number: "ORC-2", approvedAt: new Date("2026-12-30T15:00:00Z"), competenceDate: new Date("2027-01-02T15:00:00Z") }),
    q({ number: "ORC-3", status: "CANCELLED", cancelReason: "Cliente desistiu", total: 500 }),
    q({ number: "ORC-4", status: "CANCELLED", cancelReason: "Substituída pela versão 2" }),
    q({ number: "ORC-4", version: 2, approvedAt: new Date("2026-05-01T15:00:00Z"), total: 2000 }),
    // aceite à meia-noite de Fortaleza ainda é do dia 31/12
    q({ number: "ORC-5", approvedAt: new Date("2027-01-01T02:00:00Z"), total: 300 }),
    q({ number: "ORC-6", approvedAt: null }),
  ], 2026);
  assert.deepEqual(rows.map((r) => [r.number, r.version, r.month, r.situation]), [
    ["ORC-1", 1, "2026-03", "Fechado"],
    ["ORC-3", 1, "2026-03", "Cancelado"],
    ["ORC-4", 2, "2026-05", "Fechado"],
    ["ORC-5", 1, "2026-12", "Fechado"],
  ]);
  const t = annualTotals(rows);
  assert.deepEqual([t.count, t.total], [3, 3300]);
  assert.deepEqual(t.months.map((m) => [m.month, m.count, m.total]), [["2026-03", 1, 1000], ["2026-05", 1, 2000], ["2026-12", 1, 300]]);
});

test("jornada por dia: meio período, sábado, feriado e domingo trabalhado", () => {
  assert.deepEqual(defaultWorkWeek(44), [0, 528, 528, 528, 528, 528, 0]);
  // dezembro/2026 começa numa terça; 4h de segunda a sábado, feriado no dia 8
  const week = [0, 240, 240, 240, 240, 240, 240];
  const punch = (iso: string) => ({ timestamp: new Date(iso), kind: "IN" as const });
  const m = buildMirror(
    [punch("2026-12-06T12:00:00Z"), { timestamp: new Date("2026-12-06T16:00:00Z"), kind: "OUT" as const }],
    "2026-12",
    20,
    { week, holidays: new Set(["2026-12-08"]) }
  );
  const day = (d: string) => m.days.find((x) => x.date === d)!;
  assert.deepEqual([day("2026-12-05").expectedMinutes, day("2026-12-05").status], [240, "FALTA"]); // sábado
  assert.deepEqual([day("2026-12-06").expectedMinutes, day("2026-12-06").workedMinutes, day("2026-12-06").balanceMinutes], [0, 240, 240]); // domingo trabalhado
  assert.deepEqual([day("2026-12-08").expectedMinutes, day("2026-12-08").status], [0, "FOLGA"]); // feriado
  assert.deepEqual([day("2026-12-13").expectedMinutes, day("2026-12-13").status], [0, "FOLGA"]); // domingo
  // sem jornada própria, como antes: segunda a sexta, semanal ÷ 5
  assert.equal(buildMirror([], "2026-12", 40).days.find((x) => x.date === "2026-12-07")!.expectedMinutes, 480);
});

test("jornadas gravadas: só valem as de 7 dias com minutos válidos", () => {
  const raw = JSON.stringify({ a: [0, 240, 240, 240, 240, 240, 0], b: [1, 2, 3], c: [0, 0, 0, 0, 0, 0, 2000], d: "x" });
  assert.deepEqual(parseWorkWeeks(raw), { a: [0, 240, 240, 240, 240, 240, 0] });
  assert.deepEqual(parseWorkWeeks("não é json"), {});
  assert.deepEqual(parseWorkWeeks(null), {});
});

/**
 * Custos da loja: equipe no custo fixo, custo por dia, gasto por obra, boletos a emitir e acordo de dívida.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { agreementPlan, boletosToIssue, costPerDay, crewMonthly, projectCosts } from "../src/modules/finance/costs.rules";

test("equipe: uma diária por pessoa por dia, média semanal vezes o mês, mais os salários", () => {
  const c = crewMonthly(
    [
      { contractorId: "a", day: "2026-12-01", dailyRate: 200 },
      { contractorId: "a", day: "2026-12-01", dailyRate: 250 }, // dois turnos no dia: vale a maior
      { contractorId: "a", day: "2026-12-02", dailyRate: 200 },
      { contractorId: "b", day: "2026-12-01", dailyRate: 150 },
    ],
    [3000, 2000],
    2
  );
  // 250 + 200 + 150 = 600 em 2 semanas: 300 por semana
  assert.equal(c.weeklyAverage, 300);
  assert.equal(c.autonomos, 1300);
  assert.equal(c.contratados, 5000);
  assert.equal(c.total, 6300);
  assert.equal(c.people, 2);
  assert.equal(crewMonthly([], [], 0).total, 0);
});

test("custo do dia: dezembro/2026 com feriado no dia 25", () => {
  const d = costPerDay(23000, 2026, 12, new Set(["2026-12-25"]));
  // dezembro/2026 tem 23 dias de semana; sem o 25 (sexta), 22 dias úteis
  assert.equal(d.businessDays, 22);
  assert.equal(d.calendarDays, 31);
  assert.equal(d.perBusinessDay, 1045.45);
  assert.equal(d.perCalendarDay, 741.94);
});

test("gasto por obra: recebido, despesas por categoria, diárias da obra e resultado", () => {
  const r = projectCosts({
    sold: 20000,
    transactions: [
      { type: "RECEITA", category: "Venda", amount: 10000, paidAmount: 0, status: "PAGO" },
      { type: "RECEITA", category: "Venda", amount: 10000, paidAmount: 2500, status: "PARCIAL" },
      { type: "DESPESA", category: "Matéria-prima", amount: 6000, paidAmount: 6000, status: "PAGO" },
      { type: "DESPESA", category: "Comissão de venda", amount: 600, paidAmount: 0, status: "PENDENTE" },
      { type: "DESPESA", category: "Matéria-prima", amount: 999, paidAmount: 0, status: "CANCELADO" },
    ],
    crewShifts: [{ contractorId: "a", day: "2026-12-01", dailyRate: 250 }, { contractorId: "a", day: "2026-12-02", dailyRate: 250 }],
  });
  assert.deepEqual([r.received, r.expenses, r.crew, r.crewDays, r.cost, r.result, r.marginPct], [12500, 6600, 500, 2, 7100, 12900, 64.5]);
  assert.deepEqual(r.categories.map((c) => [c.category, c.amount, c.paid]), [["Matéria-prima", 6000, 6000], ["Comissão de venda", 600, 0]]);
  assert.equal(projectCosts({ sold: 0, transactions: [], crewShifts: [] }).marginPct, null);
});

test("boletos a emitir: no boleto, em aberto, até 10 dias e ainda não emitido", () => {
  const rows = [
    { id: "1", method: "Boleto", dueDay: "2026-12-15", status: "PENDENTE" },
    { id: "2", method: "PIX", dueDay: "2026-12-12", status: "PENDENTE" },
    { id: "3", method: "boleto", dueDay: "2026-12-30", status: "PENDENTE" }, // longe ainda
    { id: "4", method: "Boleto", dueDay: "2026-12-08", status: "PARCIAL" }, // venceu sem boleto: aparece
    { id: "5", method: "Boleto", dueDay: "2026-12-10", status: "PAGO" },
    { id: "6", method: "Boleto", dueDay: "2026-12-11", status: "PENDENTE" }, // já emitido
  ];
  assert.deepEqual(boletosToIssue(rows, new Set(["6"]), "2026-12-09").map((r) => r.id), ["4", "1"]);
});

test("acordo: só o que falta, em parcelas mensais; dívida paga não faz acordo", () => {
  const a = agreementPlan(1000, 400, 3, "2027-01-10");
  assert.equal(a.remaining, 600);
  assert.equal(a.keepPaid, 400);
  assert.deepEqual(a.plan.map((p) => [p.amount, p.dueDay]), [[200, "2027-01-10"], [200, "2027-02-10"], [200, "2027-03-10"]]);
  assert.equal(agreementPlan(500, 0, 1, "2027-01-10").keepPaid, null);
  assert.throws(() => agreementPlan(500, 500, 2, "2027-01-10"), /paga/);
});

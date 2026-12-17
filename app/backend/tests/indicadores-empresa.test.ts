import assert from "node:assert/strict";
import test from "node:test";
import { change, financeSummary, periodRange, quotesSummary, salesSummary, type FinanceRow, type QuoteRow } from "../src/modules/overview/indicators.rules";
import { financialReportPdf } from "../src/modules/overview/financial-report.pdf";

const at = (s: string) => new Date(`${s}T15:00:00Z`);

test("período do mês e do ano, com o anterior, no fuso da loja", () => {
  const m = periodRange("MES", 2026, 1);
  assert.equal(m.from.toISOString(), "2026-01-01T03:00:00.000Z");
  assert.equal(m.to.toISOString(), "2026-02-01T03:00:00.000Z");
  assert.equal(m.prevFrom.toISOString(), "2025-12-01T03:00:00.000Z");
  assert.equal(m.label, "Janeiro/2026");
  assert.equal(m.prevLabel, "Dezembro/2025");
  const y = periodRange("ANO", 2026, 7);
  assert.equal(y.from.toISOString(), "2026-01-01T03:00:00.000Z");
  assert.equal(y.prevTo.toISOString(), "2026-01-01T03:00:00.000Z");
  assert.equal(y.months.length, 12);
  assert.equal(change(150, 100), 50);
  assert.equal(change(10, 0), null);
});

test("vendas: total, ticket, por consultor e por mês", () => {
  const s = salesSummary(
    [{ total: 10000, day: at("2026-03-05"), seller: "Ana" }, { total: 20000, day: at("2026-05-10"), seller: "Bia" }, { total: 6000, day: at("2026-05-20"), seller: "Ana" }],
    [{ total: 18000, day: at("2025-04-01"), seller: "Ana" }],
    periodRange("ANO", 2026, 1).months
  );
  assert.equal(s.total, 36000);
  assert.equal(s.ticket, 12000);
  assert.equal(s.change, 100);
  assert.deepEqual(s.bySeller.map((x) => [x.seller, x.count, x.total]), [["Bia", 1, 20000], ["Ana", 2, 16000]]);
  assert.equal(s.byMonth[4].total, 26000);
});

test("orçamentos: funil do período, fechamento e em aberto por idade", () => {
  const r = periodRange("MES", 2026, 12);
  const now = at("2026-12-15");
  const q = (p: Partial<QuoteRow>): QuoteRow => ({ status: "SENT", total: 1000, createdAt: at("2026-12-01"), sentAt: at("2026-12-02"), approvedAt: null, updatedAt: at("2026-12-02"), seller: "Ana", ...p });
  const s = quotesSummary(
    [
      q({ status: "APPROVED", approvedAt: at("2026-12-10"), total: 5000 }),
      q({ status: "REJECTED", updatedAt: at("2026-12-11") }),
      q({ status: "SENT", sentAt: at("2026-12-12") }), // 3 dias
      q({ status: "NEGOTIATION", createdAt: at("2026-10-01"), sentAt: at("2026-10-02"), seller: "Bia", total: 3000 }), // mais de 30
      q({ status: "DRAFT", sentAt: null }),
    ],
    r.from,
    r.to,
    now
  );
  assert.equal(s.created.count, 4);
  assert.equal(s.approved.total, 5000);
  assert.equal(s.closingRatePct, 50);
  assert.equal(s.open.count, 2);
  assert.equal(s.open.total, 4000);
  assert.deepEqual(s.open.aging.map((a) => a.count), [1, 0, 0, 1]);
  assert.equal(s.open.bySeller[0].seller, "Bia");
});

test("financeiro: caixa, competência, em aberto e vencido", () => {
  const r = periodRange("MES", 2026, 12);
  const t = (p: Partial<FinanceRow>): FinanceRow => ({ type: "RECEITA", category: "Venda", amount: 1000, paidAmount: 0, status: "PENDENTE", date: at("2026-12-05"), dueDate: null, paidAt: null, ...p });
  const f = financeSummary(
    [
      t({ status: "PAGO", paidAmount: 1000, paidAt: at("2026-12-06") }),
      t({ type: "DESPESA", category: "Aluguel", amount: 400, status: "PAGO", paidAmount: 400, paidAt: at("2026-12-07") }),
      t({ type: "DESPESA", category: "Material", amount: 300, status: "PARCIAL", paidAmount: 100, dueDate: at("2026-12-01") }),
      t({ amount: 2000, dueDate: at("2026-12-20") }),
      t({ status: "CANCELADO", amount: 9999 }),
      t({ status: "PAGO", paidAt: at("2026-11-30"), date: at("2026-11-20") }), // fora do período
    ],
    r.from,
    r.to,
    "2026-12-15",
    r.months
  );
  assert.deepEqual(f.cash, { received: 1000, paid: 400, balance: 600 });
  assert.equal(f.accrual.revenue, 3000);
  assert.equal(f.accrual.expenses, 700);
  assert.equal(f.receivable.total, 2000);
  assert.equal(f.receivable.overdue, 0);
  assert.deepEqual(f.payable, { total: 200, overdue: 200, overdueCount: 1 });
  assert.equal(f.expensesByCategory[0].category, "Aluguel");
});

test("relatório financeiro em PDF sai com e sem movimento", async () => {
  const r = periodRange("ANO", 2026, 1);
  const fin = financeSummary([], r.from, r.to, "2026-12-15", r.months);
  const sales = salesSummary([], [], r.months);
  for (const dre of [[], [{ label: "Receita bruta", value: 1000, kind: "line" as const }]]) {
    const pdf = await financialReportPdf({ label: "2026", prevLabel: "2025", issuedAt: "15/12/2026", finance: fin, prevFinance: fin, sales, dre, annual: true });
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  }
});

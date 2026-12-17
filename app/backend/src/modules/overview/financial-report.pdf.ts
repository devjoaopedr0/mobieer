/**
 * Relatório financeiro do sistema, do mês ou do ano (pedido da Jéssica, 15/12/2026):
 * resumo de caixa e competência, comparação com o período anterior, DRE,
 * receitas e despesas por categoria, contas em aberto e vendas.
 */
import { BRAND, PAGE, brandDocument, brandField, brandSection, brandTable, brandTitle, ensureSpace } from "../../lib/brand-pdf";
import { change, type financeSummary, type salesSummary } from "./indicators.rules";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${String(n).replace(".", ",")}%`);
const MONTH_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export type FinancialReportData = {
  label: string;
  prevLabel: string;
  issuedAt: string;
  finance: ReturnType<typeof financeSummary>;
  prevFinance: ReturnType<typeof financeSummary>;
  sales: ReturnType<typeof salesSummary>;
  dre: { label: string; value: number; kind: "line" | "subtotal" | "result" }[];
  annual: boolean;
};

export function financialReportPdf(d: FinancialReportData): Promise<Buffer> {
  const { doc, done, width } = brandDocument();
  const f = d.finance;
  const p = d.prevFinance;
  brandTitle(doc, `Relatório financeiro — ${d.label}`, `Emitido em ${d.issuedAt} · comparação com ${d.prevLabel}`);

  brandSection(doc, "Resumo");
  brandTable(
    doc,
    [{ label: "", w: 0.4 }, { label: d.label, w: 0.22, align: "right" }, { label: d.prevLabel, w: 0.22, align: "right" }, { label: "Variação", w: 0.16, align: "right" }],
    [
      ["Recebido (caixa)", brl(f.cash.received), brl(p.cash.received), pct(change(f.cash.received, p.cash.received))],
      ["Pago (caixa)", brl(f.cash.paid), brl(p.cash.paid), pct(change(f.cash.paid, p.cash.paid))],
      ["Saldo de caixa do período", brl(f.cash.balance), brl(p.cash.balance), ""],
      ["Receitas lançadas (competência)", brl(f.accrual.revenue), brl(p.accrual.revenue), pct(change(f.accrual.revenue, p.accrual.revenue))],
      ["Despesas lançadas (competência)", brl(f.accrual.expenses), brl(p.accrual.expenses), pct(change(f.accrual.expenses, p.accrual.expenses))],
      ["Resultado (competência)", brl(f.accrual.result), brl(p.accrual.result), ""],
      ["Vendas (contratos fechados)", `${brl(d.sales.total)} (${d.sales.count})`, `${brl(d.sales.prevTotal)} (${d.sales.prevCount})`, pct(d.sales.change)],
    ],
    18
  );
  doc.moveDown(0.6);

  brandSection(doc, "Contas em aberto hoje");
  brandField(doc, "A receber", `${brl(f.receivable.total)} — vencido ${brl(f.receivable.overdue)} (${f.receivable.overdueCount})`);
  brandField(doc, "A pagar", `${brl(f.payable.total)} — vencido ${brl(f.payable.overdue)} (${f.payable.overdueCount})`);
  doc.moveDown(0.6);

  if (d.annual) {
    ensureSpace(doc, 120);
    brandSection(doc, "Caixa por mês");
    brandTable(
      doc,
      [{ label: "Mês", w: 0.25 }, { label: "Recebido", w: 0.25, align: "right" }, { label: "Pago", w: 0.25, align: "right" }, { label: "Saldo", w: 0.25, align: "right" }],
      f.byMonth.map((m) => [`${MONTH_SHORT[Number(m.month.slice(5)) - 1]}/${m.month.slice(0, 4)}`, brl(m.received), brl(m.paid), brl(m.received - m.paid)]),
      16
    );
    doc.moveDown(0.6);
  }

  if (d.dre.length) {
    ensureSpace(doc, 120);
    brandSection(doc, "DRE (competência)");
    brandTable(doc, [{ label: "Linha", w: 0.7 }, { label: "Valor", w: 0.3, align: "right" }], d.dre.map((l) => [l.kind === "line" ? `   ${l.label}` : l.label, brl(l.value)]), 16);
    doc.moveDown(0.6);
  }

  for (const [title, list] of [["Despesas por categoria", f.expensesByCategory], ["Receitas por categoria", f.revenueByCategory]] as const) {
    if (!list.length) continue;
    ensureSpace(doc, 80);
    brandSection(doc, title);
    const total = list.reduce((s, c) => s + c.total, 0);
    brandTable(
      doc,
      [{ label: "Categoria", w: 0.6 }, { label: "Valor", w: 0.25, align: "right" }, { label: "%", w: 0.15, align: "right" }],
      list.map((c) => [c.category, brl(c.total), total ? `${String(Math.round((c.total / total) * 1000) / 10).replace(".", ",")}%` : ""]),
      16,
      true
    );
    doc.moveDown(0.6);
  }

  if (d.sales.bySeller.length) {
    ensureSpace(doc, 80);
    brandSection(doc, "Vendas por consultor");
    brandTable(
      doc,
      [{ label: "Consultor", w: 0.5 }, { label: "Contratos", w: 0.2, align: "right" }, { label: "Valor", w: 0.3, align: "right" }],
      d.sales.bySeller.map((s) => [s.seller, String(s.count), brl(s.total)]),
      16
    );
  }

  doc.moveDown(0.8);
  doc.font("Helvetica").fontSize(8).fillColor(BRAND.muted).text(
    "Caixa: o que foi pago ou recebido no período (lançamentos quitados, pela data do pagamento). Competência: o que foi lançado no período, pago ou não. Lançamentos cancelados não entram.",
    PAGE.left,
    doc.y,
    { width }
  );
  doc.end();
  return done;
}


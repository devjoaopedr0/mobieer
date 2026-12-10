/**
 * Relatório anual dos contratos fechados (pedido da loja, dez/2026): um
 * orçamento aceito por linha, no ano da competência da venda. A versão trocada
 * por outra ("Substituída pela versão N") fica de fora, para não contar duas vezes.
 */
export type ReportQuote = {
  number: string;
  version: number;
  kind: string;
  status: string;
  cancelReason: string | null;
  approvedAt: Date | null;
  competenceDate: Date | null;
  total: number;
  discount: number;
  commissions: number;
  client: string;
  project: string | null;
  seller: string;
  payment: string;
};

export type ReportRow = ReportQuote & { month: string; situation: string };

/** Dia da loja (fuso de Fortaleza) de uma data, aaaa-mm-dd. */
const storeDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });

export const REPLACED_PREFIX = "Substituída pela versão";

export function situationOf(q: Pick<ReportQuote, "status">): string {
  if (q.status === "APPROVED") return "Fechado";
  if (q.status === "CANCELLED") return "Cancelado";
  if (q.status === "REJECTED") return "Recusado depois do aceite";
  return "Aceite desfeito";
}

/** Linhas do ano, da venda mais antiga para a mais nova. */
export function annualRows(quotes: ReportQuote[], year: number): ReportRow[] {
  return quotes
    .flatMap((q) => {
      const when = q.competenceDate ?? q.approvedAt;
      if (!when || q.cancelReason?.startsWith(REPLACED_PREFIX)) return [];
      const day = storeDay(when);
      return day.startsWith(`${year}-`) ? [{ ...q, month: day.slice(0, 7), situation: situationOf(q) }] : [];
    })
    .sort((a, b) => a.month.localeCompare(b.month) || (a.approvedAt?.getTime() ?? 0) - (b.approvedAt?.getTime() ?? 0));
}

/** Total fechado (sem cancelados) por mês e no ano. */
export function annualTotals(rows: ReportRow[]): { months: { month: string; count: number; total: number }[]; count: number; total: number } {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const map = new Map<string, { month: string; count: number; total: number }>();
  for (const r of rows) {
    if (r.situation !== "Fechado") continue;
    const m = map.get(r.month) ?? { month: r.month, count: 0, total: 0 };
    m.count += 1;
    m.total = r2(m.total + r.total);
    map.set(r.month, m);
  }
  const months = [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
  return { months, count: months.reduce((s, m) => s + m.count, 0), total: r2(months.reduce((s, m) => s + m.total, 0)) };
}

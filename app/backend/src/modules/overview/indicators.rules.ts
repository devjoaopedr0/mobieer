/**
 * Indicadores da empresa (pedido da Jéssica, 14/12/2026): um retrato do mês ou
 * do ano — vendas, orçamentos, financeiro e operação — com a comparação com o
 * período anterior. Regras puras, testadas sem banco.
 */

export type Period = "MES" | "ANO";

const r2 = (n: number) => Math.round(n * 100) / 100;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** Início de um mês em Fortaleza (UTC-3, sem horário de verão), em UTC. */
const monthStart = (year: number, monthIndex: number) => new Date(Date.UTC(year, monthIndex, 1, 3));

/** Intervalo [from, to) do período, o anterior equivalente e os meses que ele cobre. */
export function periodRange(period: Period, year: number, month: number) {
  if (period === "ANO") {
    return {
      from: monthStart(year, 0),
      to: monthStart(year + 1, 0),
      prevFrom: monthStart(year - 1, 0),
      prevTo: monthStart(year, 0),
      label: String(year),
      prevLabel: String(year - 1),
      months: Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`),
    };
  }
  const m = month - 1;
  const prev = new Date(Date.UTC(year, m - 1, 1));
  return {
    from: monthStart(year, m),
    to: monthStart(year, m + 1),
    prevFrom: monthStart(prev.getUTCFullYear(), prev.getUTCMonth()),
    prevTo: monthStart(year, m),
    label: `${MONTHS[m]}/${year}`,
    prevLabel: `${MONTHS[prev.getUTCMonth()]}/${prev.getUTCFullYear()}`,
    months: [`${year}-${String(month).padStart(2, "0")}`],
  };
}

/** Variação em %: null quando não há base de comparação. */
export function change(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

const inRange = (d: Date | null | undefined, from: Date, to: Date) => !!d && d >= from && d < to;
/** Mês (AAAA-MM) de uma data no fuso da loja. */
export const monthOf = (d: Date) => new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 7);

// ---------------------------------------------------------------- vendas
export type Contract = { total: number; day: Date; seller: string };

export function salesSummary(current: Contract[], previous: Contract[], months: string[]) {
  const total = r2(current.reduce((s, c) => s + c.total, 0));
  const prevTotal = r2(previous.reduce((s, c) => s + c.total, 0));
  const bySeller = new Map<string, { seller: string; count: number; total: number }>();
  for (const c of current) {
    const s = bySeller.get(c.seller) ?? { seller: c.seller, count: 0, total: 0 };
    s.count++;
    s.total = r2(s.total + c.total);
    bySeller.set(c.seller, s);
  }
  return {
    count: current.length,
    total,
    ticket: current.length ? r2(total / current.length) : null,
    prevCount: previous.length,
    prevTotal,
    change: change(total, prevTotal),
    bySeller: [...bySeller.values()].sort((a, b) => b.total - a.total),
    byMonth: months.map((m) => ({ month: m, total: r2(current.filter((c) => monthOf(c.day) === m).reduce((s, c) => s + c.total, 0)) })),
  };
}

// ---------------------------------------------------------------- orçamentos
export type QuoteRow = {
  status: string;
  total: number;
  createdAt: Date;
  sentAt: Date | null;
  approvedAt: Date | null;
  updatedAt: Date;
  seller: string;
  /** recusa: quando e por quê (orçamentos recusados antes do motivo existir ficam sem) */
  rejectedAt?: Date | null;
  lostReasonCode?: string | null;
};

export const LOST_REASON_LABEL: Record<string, string> = {
  PRECO: "Preço",
  PRAZO: "Prazo",
  CONCORRENCIA: "Concorrência",
  SEM_RESPOSTA: "Sem resposta",
  DESISTIU: "Desistiu",
  ESCOPO: "Escopo",
  OUTRO: "Outro",
};

/** Orçamento enviado e ainda sem resposta do cliente. */
export const OPEN_QUOTE_STATUSES = ["SENT", "VIEWED", "NEGOTIATION"];
export const AGE_BUCKETS = [
  { key: "ATE_7", label: "até 7 dias", max: 7 },
  { key: "ATE_15", label: "8 a 15 dias", max: 15 },
  { key: "ATE_30", label: "16 a 30 dias", max: 30 },
  { key: "MAIS_30", label: "mais de 30 dias", max: Infinity },
] as const;

/** Idade em dias desde o envio (ou da criação, se ainda não foi enviado). */
export const quoteAgeDays = (q: Pick<QuoteRow, "sentAt" | "createdAt">, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - (q.sentAt ?? q.createdAt).getTime()) / 86_400_000));

/** Faixa de idade usada no painel de orçamentos em aberto. */
export function ageBucket(days: number) {
  return (AGE_BUCKETS.find((b) => days <= b.max) ?? AGE_BUCKETS[AGE_BUCKETS.length - 1]).key;
}

export function quotesSummary(rows: QuoteRow[], from: Date, to: Date, now: Date) {
  const created = rows.filter((q) => inRange(q.createdAt, from, to));
  const sent = rows.filter((q) => inRange(q.sentAt, from, to));
  const approved = rows.filter((q) => q.status === "APPROVED" && inRange(q.approvedAt, from, to));
  const rejected = rows.filter((q) => q.status === "REJECTED" && inRange(q.rejectedAt ?? q.updatedAt, from, to));
  const open = rows.filter((q) => OPEN_QUOTE_STATUSES.includes(q.status));
  const sum = (l: QuoteRow[]) => r2(l.reduce((s, q) => s + q.total, 0));
  const aging = AGE_BUCKETS.map((b, i) => {
    const min = i === 0 ? 0 : AGE_BUCKETS[i - 1].max + 1;
    const l = open.filter((q) => quoteAgeDays(q, now) >= min && quoteAgeDays(q, now) <= b.max);
    return { key: b.key, label: b.label, count: l.length, total: sum(l) };
  });
  const bySeller = new Map<string, { seller: string; count: number; total: number }>();
  for (const q of open) {
    const s = bySeller.get(q.seller) ?? { seller: q.seller, count: 0, total: 0 };
    s.count++;
    s.total = r2(s.total + q.total);
    bySeller.set(q.seller, s);
  }
  // fechamento: aceitos ÷ (aceitos + recusados) no período; os ainda abertos não entram
  const decided = approved.length + rejected.length;
  return {
    created: { count: created.length, total: sum(created) },
    sent: { count: sent.length, total: sum(sent) },
    approved: { count: approved.length, total: sum(approved) },
    rejected: { count: rejected.length, total: sum(rejected), byReason: rejectedByReason(rejected) },
    closingRatePct: decided ? Math.round((approved.length / decided) * 1000) / 10 : null,
    open: { count: open.length, total: sum(open), aging, bySeller: [...bySeller.values()].sort((a, b) => b.total - a.total) },
  };
}

/** Recusados por motivo, do mais frequente; os antigos, sem motivo, ficam em "Não informado". */
export function rejectedByReason(rows: QuoteRow[]) {
  const m = new Map<string, { code: string; label: string; count: number; total: number }>();
  for (const q of rows) {
    const code = q.lostReasonCode ?? "NAO_INFORMADO";
    const r = m.get(code) ?? { code, label: LOST_REASON_LABEL[code] ?? "Não informado", count: 0, total: 0 };
    r.count++;
    r.total = r2(r.total + q.total);
    m.set(code, r);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.total - a.total);
}

export type OpenQuoteInput = QuoteRow & {
  id: string;
  number: string;
  version: number;
  client: string;
  validUntil: Date | null;
  nextAction?: string | null;
  nextActionAt?: Date | null;
};

/** Orçamentos enviados e ainda sem resposta: mais antigos primeiro, com idade e faixa. */
export function openQuotesList<T extends OpenQuoteInput>(rows: T[], now: Date, from?: Date, to?: Date) {
  return rows
    .filter((q) => OPEN_QUOTE_STATUSES.includes(q.status))
    .filter((q) => !from || !to || inRange(q.sentAt ?? q.createdAt, from, to))
    .map((q) => {
      const ageDays = quoteAgeDays(q, now);
      return { ...q, ageDays, bucket: ageBucket(ageDays), nextReturn: q.nextActionAt ?? null };
    })
    .sort((a, b) => b.ageDays - a.ageDays || b.total - a.total);
}

// ---------------------------------------------------------------- financeiro
export type FinanceRow = {
  type: "RECEITA" | "DESPESA";
  category: string;
  amount: number;
  paidAmount: number;
  status: string;
  date: Date;
  dueDate: Date | null;
  paidAt: Date | null;
};

/**
 * Caixa: o que foi pago/recebido no período (status PAGO, pela data do pagamento),
 * como a DRE em regime de caixa. Competência: o que foi lançado no período.
 * Em aberto: o saldo de hoje, com o que já venceu.
 */
export function financeSummary(rows: FinanceRow[], from: Date, to: Date, today: string, months: string[]) {
  const live = rows.filter((t) => t.status !== "CANCELADO");
  const cash = live.filter((t) => t.status === "PAGO" && inRange(t.paidAt, from, to));
  const accrual = live.filter((t) => inRange(t.date, from, to));
  const sum = (l: FinanceRow[], type: FinanceRow["type"]) => r2(l.filter((t) => t.type === type).reduce((s, t) => s + t.amount, 0));
  const openRows = live.filter((t) => t.status === "PENDENTE" || t.status === "PARCIAL");
  const balance = (t: FinanceRow) => Math.max(0, t.amount - t.paidAmount);
  const late = (t: FinanceRow) => !!t.dueDate && t.dueDate.toISOString().slice(0, 10) < today;
  const openOf = (type: FinanceRow["type"]) => {
    const l = openRows.filter((t) => t.type === type);
    return { total: r2(l.reduce((s, t) => s + balance(t), 0)), overdue: r2(l.filter(late).reduce((s, t) => s + balance(t), 0)), overdueCount: l.filter(late).length };
  };
  const byCategory = (type: FinanceRow["type"]) => {
    const m = new Map<string, number>();
    for (const t of accrual.filter((x) => x.type === type)) m.set(t.category, r2((m.get(t.category) ?? 0) + t.amount));
    return [...m.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
  };
  const received = sum(cash, "RECEITA");
  const paid = sum(cash, "DESPESA");
  const revenue = sum(accrual, "RECEITA");
  const expenses = sum(accrual, "DESPESA");
  return {
    cash: { received, paid, balance: r2(received - paid) },
    accrual: { revenue, expenses, result: r2(revenue - expenses), marginPct: revenue ? Math.round(((revenue - expenses) / revenue) * 1000) / 10 : null },
    receivable: openOf("RECEITA"),
    payable: openOf("DESPESA"),
    expensesByCategory: byCategory("DESPESA"),
    revenueByCategory: byCategory("RECEITA"),
    byMonth: months.map((m) => {
      const l = cash.filter((t) => monthOf(t.paidAt!) === m);
      return { month: m, received: sum(l, "RECEITA"), paid: sum(l, "DESPESA") };
    }),
  };
}

// ---------------------------------------------------------------- operação
export function countIn<T>(rows: T[], at: (r: T) => Date | null | undefined, from: Date, to: Date) {
  return rows.filter((r) => inRange(at(r), from, to)).length;
}

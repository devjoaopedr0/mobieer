/**
 * Custos da loja (pedidos da Jéssica, nov–dez/2026), regras puras:
 * - equipe de montagem no custo fixo (autônomos pela média das diárias, contratados pelo salário);
 * - quanto custa cada dia de empresa aberta;
 * - quanto entrou e quanto saiu em cada obra;
 * - boletos a emitir das parcelas a receber;
 * - acordo de uma dívida antiga que ainda não tinha.
 */
import { planDebt } from "./open-balances.rules";

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Semanas por mês, na média do ano. */
export const WEEKS_PER_MONTH = 52 / 12;

/**
 * Custo mensal da equipe de montagem. Autônomo: uma diária por pessoa por dia
 * trabalhado (a maior do dia, como no fechamento), média por semana e vezes
 * semanas do mês. Contratado: o salário mensal.
 */
export function crewMonthly(shifts: { contractorId: string; day: string; dailyRate: number }[], salaries: number[], weeks: number) {
  const perDay = new Map<string, number>();
  for (const s of shifts) {
    const k = `${s.contractorId}|${s.day}`;
    perDay.set(k, Math.max(perDay.get(k) ?? 0, s.dailyRate));
  }
  const paid = [...perDay.values()].reduce((a, b) => a + b, 0);
  const weekly = weeks > 0 ? paid / weeks : 0;
  const autonomos = r2(weekly * WEEKS_PER_MONTH);
  const contratados = r2(salaries.reduce((a, b) => a + b, 0));
  return { weeks, weeklyAverage: r2(weekly), autonomos, contratados, total: r2(autonomos + contratados), people: new Set(shifts.map((s) => s.contractorId)).size };
}

/** Custo fixo do mês dividido pelos dias úteis (seg–sex, sem feriado) e pelos dias corridos. */
export function costPerDay(fixedMonthly: number, year: number, month: number, holidays: Set<string>) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let business = 0;
  for (let d = 1; d <= days; d++) {
    const date = new Date(Date.UTC(year, month - 1, d));
    const key = date.toISOString().slice(0, 10);
    const wd = date.getUTCDay();
    if (wd >= 1 && wd <= 5 && !holidays.has(key)) business++;
  }
  return { businessDays: business, calendarDays: days, perBusinessDay: business ? r2(fixedMonthly / business) : 0, perCalendarDay: r2(fixedMonthly / days) };
}

export type ProjectMoney = {
  /** total das vendas aceitas da obra (contrato e adendos) */
  sold: number;
  /** lançamentos ligados à obra */
  transactions: { type: "RECEITA" | "DESPESA"; category: string; amount: number; paidAmount: number; status: string }[];
  /** diárias dos montadores autônomos nos check-ins da obra */
  crewShifts: { contractorId: string; day: string; dailyRate: number }[];
};

/** O que a obra vendeu, recebeu e gastou, e o resultado. */
export function projectCosts(m: ProjectMoney) {
  const live = m.transactions.filter((t) => t.status !== "CANCELADO");
  const paidOf = (t: ProjectMoney["transactions"][number]) => (t.status === "PAGO" ? t.amount : t.paidAmount);
  const received = r2(live.filter((t) => t.type === "RECEITA").reduce((s, t) => s + paidOf(t), 0));
  const byCategory = new Map<string, { category: string; amount: number; paid: number }>();
  for (const t of live.filter((x) => x.type === "DESPESA")) {
    const c = byCategory.get(t.category) ?? { category: t.category, amount: 0, paid: 0 };
    c.amount = r2(c.amount + t.amount);
    c.paid = r2(c.paid + paidOf(t));
    byCategory.set(t.category, c);
  }
  const crewDays = new Map<string, number>();
  for (const s of m.crewShifts) {
    const k = `${s.contractorId}|${s.day}`;
    crewDays.set(k, Math.max(crewDays.get(k) ?? 0, s.dailyRate));
  }
  const crew = r2([...crewDays.values()].reduce((a, b) => a + b, 0));
  const expenses = r2([...byCategory.values()].reduce((s, c) => s + c.amount, 0));
  const cost = r2(expenses + crew);
  const result = r2(m.sold - cost);
  return {
    sold: r2(m.sold),
    received,
    expenses,
    crew,
    crewDays: crewDays.size,
    cost,
    result,
    marginPct: m.sold > 0 ? Math.round((result / m.sold) * 1000) / 10 : null,
    categories: [...byCategory.values()].sort((a, b) => b.amount - a.amount),
  };
}

/** Forma de pagamento que pede boleto emitido pela loja. */
export const isBoleto = (method: string | null | undefined) => /boleto/i.test(method ?? "");

/** Parcelas a receber no boleto que vencem em até `days` dias (ou já venceram) e ainda não têm boleto emitido. */
export function boletosToIssue<T extends { id: string; method: string | null; dueDay: string | null; status: string }>(rows: T[], issued: Set<string>, today: string, days = 10): T[] {
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + days);
  const max = limit.toISOString().slice(0, 10);
  return rows
    .filter((r) => (r.status === "PENDENTE" || r.status === "PARCIAL") && isBoleto(r.method) && !!r.dueDay && r.dueDay <= max && !issued.has(r.id))
    .sort((a, b) => (a.dueDay ?? "").localeCompare(b.dueDay ?? ""));
}

/** Acordo de uma dívida sem acordo: o que falta pagar, em parcelas mensais. */
export function agreementPlan(amount: number, paidAmount: number, installments: number, firstDue: string) {
  const remaining = r2(amount - paidAmount);
  if (!(remaining > 0)) throw new Error("Esta dívida já está paga");
  return { remaining, keepPaid: paidAmount > 0 ? r2(paidAmount) : null, plan: planDebt(remaining, installments, firstDue) };
}

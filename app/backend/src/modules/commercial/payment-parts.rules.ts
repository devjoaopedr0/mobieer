/**
 * Pagamento em mais de uma forma (pedido da loja, nov/2026): o orçamento pode
 * dividir o total em partes — R$ 10.000 no PIX, R$ 20.000 em 10x no cartão,
 * o resto em 5 boletos —, cada uma com o seu plano, parcelas, taxa e primeiro
 * vencimento. Também serve para refazer as parcelas que ainda não foram pagas
 * de um contrato aceito. Regras puras.
 *
 * Vencimentos padrão (iguais aos do pagamento de uma forma só):
 *   PIX / à vista   no dia
 *   boleto, cartão  um mês depois, e as demais mês a mês
 *   financeira      repasse em 30 dias, de uma vez (o cliente paga a ela)
 * Com o primeiro vencimento informado, a parte começa nele.
 */
import { addDaysDay, addMonthsDay, splitAmount, CATEGORY_CARD_FEE, CATEGORY_FINANCING_FEE, CATEGORY_SALE, type PlannedEntry } from "./quote.finance";

export const PART_METHODS = ["PIX", "AVISTA", "BOLETO", "CARTAO", "FINANCEIRA"] as const;
export type PartMethod = (typeof PART_METHODS)[number];
export const PART_LABEL: Record<PartMethod, string> = { PIX: "PIX", AVISTA: "À vista", BOLETO: "Boleto", CARTAO: "Cartão de crédito", FINANCEIRA: "Financeira" };
export const MAX_PARTS = 10;

export type PaymentPart = {
  method: PartMethod;
  amount: number;
  installments: number;
  /** % que a maquininha/financeira retém (só cartão e financeira) */
  feePercent: number;
  planId: string | null;
  planName: string | null;
  /** aaaa-mm-dd; vazio = padrão da forma */
  firstDueDay: string | null;
};
export type PartInput = {
  method: PartMethod;
  amount: number;
  installments?: number | null;
  feePercent?: number | null;
  planId?: string | null;
  planName?: string | null;
  firstDueDay?: string | null;
};
type Plan = { id: string; name: string; method: "CARTAO" | "FINANCEIRA"; installments: number; feePercent: number };

export class PaymentPartsError extends Error {}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const cents = (n: number) => Math.round(n * 100);
const hasFee = (m: PartMethod) => m === "CARTAO" || m === "FINANCEIRA";
const single = (m: PartMethod) => m === "PIX" || m === "AVISTA" || m === "FINANCEIRA";

/** Completa cada parte: o plano manda em forma, parcelas e taxa; à vista/PIX/financeira é parcela única. */
export function resolveParts(input: PartInput[], plans: Plan[]): PaymentPart[] {
  if (input.length > MAX_PARTS) throw new PaymentPartsError(`No máximo ${MAX_PARTS} formas de pagamento`);
  return input.map((p, i) => {
    if (!PART_METHODS.includes(p.method)) throw new PaymentPartsError(`Forma de pagamento inválida na parte ${i + 1}`);
    const plan = p.planId ? plans.find((x) => x.id === p.planId) ?? null : null;
    if (p.planId && !plan) throw new PaymentPartsError(`Plano de pagamento da parte ${i + 1} não encontrado nas configurações`);
    const method: PartMethod = plan ? plan.method : p.method;
    const amount = r2(Math.max(0, Number(p.amount) || 0));
    const installments = plan ? plan.installments : single(method) ? 1 : Math.min(120, Math.max(1, Math.floor(Number(p.installments) || 1)));
    const feePercent = hasFee(method) ? r2(plan ? plan.feePercent : Math.min(50, Math.max(0, Number(p.feePercent) || 0))) : 0;
    const firstDueDay = p.firstDueDay && /^\d{4}-\d{2}-\d{2}$/.test(p.firstDueDay) ? p.firstDueDay : null;
    return { method, amount, installments, feePercent, planId: plan?.id ?? null, planName: plan?.name ?? null, firstDueDay };
  });
}

/** Quanto falta (positivo) ou sobra (negativo) para as partes fecharem no valor. */
export const unassigned = (parts: { amount: number }[], total: number) => r2(total - parts.reduce((s, p) => s + p.amount, 0));

/** Partes que valem para salvar: cada uma com valor e a soma igual ao valor a pagar. */
export function validateParts(parts: PaymentPart[], total: number, today: string) {
  if (!parts.length) throw new PaymentPartsError("Inclua pelo menos uma forma de pagamento");
  parts.forEach((p, i) => {
    if (!(p.amount > 0)) throw new PaymentPartsError(`Informe o valor da parte ${i + 1} (${PART_LABEL[p.method]})`);
    if (p.firstDueDay && p.firstDueDay < today) throw new PaymentPartsError(`O primeiro vencimento da parte ${i + 1} já passou`);
  });
  const diff = unassigned(parts, total);
  if (cents(diff) > 0) throw new PaymentPartsError(`Faltam ${brl(diff)} para as formas de pagamento fecharem no total`);
  if (cents(diff) < 0) throw new PaymentPartsError(`As formas de pagamento passam ${brl(-diff)} do total`);
}

/** Taxa retida em todas as partes (cartão e financeira). */
export const partsFee = (parts: PaymentPart[]) => r2(parts.reduce((s, p) => s + (p.amount * p.feePercent) / 100, 0));

/** Recebíveis e taxas de cada parte, na ordem das partes. */
export function planParts(parts: PaymentPart[], ref: string, today: string): PlannedEntry[] {
  const out: PlannedEntry[] = [];
  const many = parts.length > 1;
  parts.forEach((p, k) => {
    const tag = many ? ` (forma ${k + 1})` : "";
    const receita = (amount: number, dueDay: string, description: string, method: string, n: number | null, of: number | null) =>
      out.push({ type: "RECEITA", category: CATEGORY_SALE, amount, dueDay, description, method, installmentNumber: n, installmentTotal: of });
    const taxa = (category: string, amount: number, dueDay: string, description: string, method: string) => {
      if (amount > 0) out.push({ type: "DESPESA", category, amount, dueDay, description, method, installmentNumber: null, installmentTotal: null });
    };
    if (p.method === "PIX" || p.method === "AVISTA") {
      receita(p.amount, p.firstDueDay ?? today, `${ref} — ${p.method === "PIX" ? "PIX" : "à vista"}${tag}`, p.method === "PIX" ? "PIX" : "À vista", null, null);
    } else if (p.method === "BOLETO") {
      const first = p.firstDueDay ?? addMonthsDay(today, 1);
      const n = p.installments;
      splitAmount(p.amount, n).forEach((v, i) => receita(v, addMonthsDay(first, i), `${ref} — boleto ${i + 1}/${n}${tag}`, "Boleto", i + 1, n));
    } else if (p.method === "CARTAO") {
      const first = p.firstDueDay ?? addMonthsDay(today, 1);
      const n = p.installments;
      const onde = p.planName ?? "Cartão";
      const fees = splitAmount(r2((p.amount * p.feePercent) / 100), n);
      splitAmount(p.amount, n).forEach((v, i) => {
        const due = addMonthsDay(first, i);
        receita(v, due, `${ref} — ${onde} ${i + 1}/${n}${tag}`, "Cartão", i + 1, n);
        taxa(CATEGORY_CARD_FEE, fees[i], due, `${ref} — taxa ${onde} ${i + 1}/${n}${tag}`, "Cartão");
      });
    } else {
      const onde = p.planName ?? "financeira";
      const due = p.firstDueDay ?? addDaysDay(today, 30);
      receita(p.amount, due, `${ref} — repasse ${onde}${tag}`, "Financeira", null, null);
      taxa(CATEGORY_FINANCING_FEE, r2((p.amount * p.feePercent) / 100), due, `${ref} — taxa ${onde}${tag}`, "Financeira");
    }
  });
  return out;
}

const brl = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Texto do pagamento para o PDF e o contrato: uma forma por linha. */
export function partsText(parts: PaymentPart[], money: (n: number) => string = brl, paidBefore = 0): string {
  const lines = parts.map((p) => {
    const onde = p.planName ?? PART_LABEL[p.method];
    if (p.installments > 1) return `${money(p.amount)} em ${p.installments}x de ${money(r2(p.amount / p.installments))} (${onde})`;
    return `${money(p.amount)} ${p.method === "FINANCEIRA" ? `pela ${onde}` : `no ${onde === "À vista" ? "pagamento à vista" : onde}`}`;
  });
  if (paidBefore > 0) lines.unshift(`${money(paidBefore)} já recebidos`);
  return lines.join(" + ");
}

/**
 * Comissões em aberto acompanham os recebíveis novos: cada grupo (a comissão
 * de uma pessoa) mantém o valor que faltava pagar e é repartido na proporção
 * de cada recebível, vencendo junto com ele. A última fatia fecha a soma.
 */
export type OpenCommission = { category: string; label: string; amount: number; method: string; payeeUserId: string | null; referrerId: string | null };
export function resliceCommissions(groups: OpenCommission[], receivables: { amount: number; dueDay: string }[], today: string): PlannedEntry[] {
  const out: PlannedEntry[] = [];
  const received = receivables.reduce((s, x) => s + x.amount, 0);
  for (const g of groups) {
    const total = cents(g.amount);
    if (total <= 0) continue;
    let used = 0;
    const rows = (receivables.length ? receivables : [null]).map((x, i, all) => {
      const part = i === all.length - 1 ? total - used : Math.floor((total * (x ? x.amount : 1)) / (received || 1));
      used += part;
      return { x, part };
    });
    const parts = rows.filter((r) => r.part > 0);
    parts.forEach((r, i) =>
      out.push({
        type: "DESPESA",
        category: g.category,
        amount: r.part / 100,
        dueDay: r.x ? r.x.dueDay : today,
        description: parts.length > 1 ? `${g.label} — ${i + 1}/${parts.length}` : g.label,
        method: g.method,
        installmentNumber: null,
        installmentTotal: null,
        referrerId: g.referrerId,
        payeeUserId: g.payeeUserId,
      })
    );
  }
  return out;
}

/** "Orçamento ORC-1 — comissão Ana (3%) — 2/5" → "Orçamento ORC-1 — comissão Ana (3%)" (a parcela sai, o resto identifica a comissão). */
export const commissionLabel = (description: string | null) => (description ?? "Comissão").replace(/ — \d+\/\d+$/, "").trim();

/** O que fica gravado no orçamento: as partes e o que já tinha sido recebido antes de refazer as parcelas. */
export type StoredParts = { parts: PaymentPart[]; paidBefore: number };

/** Lê o JSON gravado sem confiar nele: parte estranha é descartada; nada válido = uma forma só (null). */
export function readStoredParts(raw: unknown): StoredParts | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { parts?: unknown; paidBefore?: unknown };
  if (!Array.isArray(o.parts)) return null;
  const parts = o.parts
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && PART_METHODS.includes((p as { method: PartMethod }).method))
    .map((p) => ({
      method: p.method as PartMethod,
      amount: r2(Number(p.amount) || 0),
      installments: Math.max(1, Math.floor(Number(p.installments) || 1)),
      feePercent: r2(Number(p.feePercent) || 0),
      planId: typeof p.planId === "string" ? p.planId : null,
      planName: typeof p.planName === "string" ? p.planName : null,
      firstDueDay: typeof p.firstDueDay === "string" ? p.firstDueDay : null,
    }))
    .filter((p) => p.amount > 0);
  if (!parts.length) return null;
  return { parts, paidBefore: r2(Math.max(0, Number(o.paidBefore) || 0)) };
}

// ---------------- Refazer as parcelas em aberto de um contrato aceito ----------------

export type FinanceRow = {
  id: string;
  type: string;
  category: string;
  amount: number;
  status: string;
  paidAmount: number;
  description: string | null;
  method: string | null;
  payeeUserId: string | null;
  referrerId: string | null;
};

/** Parcela já paga ou com pagamento parcial: fica como está. */
export const isLocked = (r: { status: string; paidAmount: number }) => r.status === "PAGO" || r.paidAmount > 0;

const SALE = CATEGORY_SALE;
const FEES = [CATEGORY_CARD_FEE, CATEGORY_FINANCING_FEE];
const COMMISSIONS = ["Comissão de venda", "Reserva técnica"];

/**
 * O que muda no financeiro para o saldo em aberto passar a ser pago nas
 * formas novas: saem os recebíveis, taxas e comissões ainda não pagos; entram
 * os recebíveis e taxas das partes e as mesmas comissões em aberto (mesmo
 * valor), redistribuídas sobre os recebíveis novos. Pago, ou com pagamento
 * parcial, não se mexe. Lançamento de outra categoria também não.
 */
export function planRepayment(input: { total: number; rows: FinanceRow[]; parts: PaymentPart[]; ref: string; today: string }) {
  const sale = input.rows.filter((r) => r.type === "RECEITA" && r.category === SALE);
  if (!sale.length) throw new PaymentPartsError("Este contrato ainda não tem parcelas no financeiro — ajuste o pagamento no próprio orçamento");
  const paidBefore = r2(sale.filter(isLocked).reduce((s, r) => s + r.amount, 0));
  const remaining = r2(input.total - paidBefore);
  if (cents(remaining) <= 0) throw new PaymentPartsError("Todas as parcelas deste contrato já foram pagas");
  validateParts(input.parts, remaining, input.today);

  const open = (cats: string[]) => input.rows.filter((r) => cats.includes(r.category) && !isLocked(r));
  const remove = [...sale.filter((r) => !isLocked(r)), ...open(FEES), ...open(COMMISSIONS)];

  // comissões em aberto: o que falta pagar de cada pessoa, com o rótulo de sempre
  const groups = new Map<string, OpenCommission>();
  for (const r of open(COMMISSIONS)) {
    const label = commissionLabel(r.description);
    const key = [r.category, r.payeeUserId ?? "", r.referrerId ?? "", label].join("|");
    const g = groups.get(key) ?? { category: r.category, label, amount: 0, method: r.method ?? (r.category === "Reserva técnica" ? "Reserva técnica" : "Comissão"), payeeUserId: r.payeeUserId, referrerId: r.referrerId };
    g.amount = r2(g.amount + r.amount);
    groups.set(key, g);
  }

  const entries = planParts(input.parts, input.ref, input.today);
  const receivables = entries.filter((e) => e.type === "RECEITA").map((e) => ({ amount: e.amount, dueDay: e.dueDay }));
  const commissions = resliceCommissions([...groups.values()], receivables, input.today);
  const lockedFees = r2(input.rows.filter((r) => FEES.includes(r.category) && isLocked(r)).reduce((s, r) => s + r.amount, 0));
  return {
    paidBefore,
    remaining,
    removeIds: remove.map((r) => r.id),
    removed: { receivables: remove.filter((r) => r.category === SALE).length, fees: open(FEES).length, commissions: open(COMMISSIONS).length },
    create: [...entries, ...commissions],
    /** taxa da financeira/maquininha do contrato depois de refeito: a já paga mais a das partes novas */
    financingFee: r2(lockedFees + partsFee(input.parts)),
  };
}

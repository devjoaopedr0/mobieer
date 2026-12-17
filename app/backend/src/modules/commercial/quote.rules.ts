/**
 * Orçamento — formação do preço, comissões, financeira e pontuação.
 *
 * O custo de cada ambiente é lançado SEM mão de obra (peças/insumos). Sobre ele
 * entram, opcionalmente, a margem de erro e a mão de obra (dois percentuais por
 * ambiente, com padrão da loja); depois vem o mark-up. A comissão é acrescentada
 * à parte, "por dentro": o preço é inflado para que, pagas as comissões, sobre
 * exatamente custo × mark-up. Os totais de margem de erro e mão de obra voltam
 * no resultado da venda, sem voltar a engordar o custo.
 *
 * A pontuação é o mark-up que a venda realmente entrega depois de desconto,
 * taxa da financeira, comissões, frete e demais custos — na mesma escala do
 * mark-up (sem nenhum abatimento, pontuação = mark-up). Abaixo do mínimo
 * configurado, o orçamento só segue com liberação.
 */

import { PaymentPartsError, partsFee, partsText, resolveParts, unassigned, type PartInput, type PaymentPart } from "./payment-parts.rules";

export const PAYMENT_METHODS = ["AVISTA", "PIX", "BOLETO", "CARTAO", "FINANCEIRA", "PIX_BOLETO", "PIX_CARTAO", "PIX_FINANCEIRA"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  AVISTA: "À vista",
  PIX: "PIX",
  BOLETO: "Boleto parcelado",
  CARTAO: "Cartão de crédito",
  FINANCEIRA: "Financeira",
  // entrada no PIX e o saldo na forma indicada
  PIX_BOLETO: "Entrada no PIX + boleto",
  PIX_CARTAO: "Entrada no PIX + cartão",
  PIX_FINANCEIRA: "Entrada no PIX + financeira",
};

export type FinancingPlan = {
  id: string;
  /** Ex.: "Santander 19x sem entrada". */
  name: string;
  method: "CARTAO" | "FINANCEIRA";
  installments: number;
  /** % que a financeira/maquininha retém sobre o valor financiado. */
  feePercent: number;
  requiresDownPayment: boolean;
};

export type CommissionRole = { role: string; label: string; defaultPercent: number };

/** O que sai fixo no PDF do orçamento (modelo da loja). */
export type QuoteDocumentConfig = {
  supplier: string;
  line: string;
  /** prazo em dias de cada ambiente */
  deliveryDays: number;
  deliveryText: string;
  /** única observação que sai em todo orçamento: a garantia (certificado) */
  mandatoryNote: string;
  /**
   * Sugestões de observação. Não saem sozinhas no PDF: aparecem como atalho na
   * tela e só entram se quem monta o orçamento escolher.
   */
  notes: string[];
};

export type PricingConfig = {
  defaultMarkup: number;
  /** valor de referência da planilha da loja: frete e imposto em % do preço, somados como a comissão */
  defaultFreightPercent: number;
  defaultTaxPercent: number;
  /** % padrão da loja, por ambiente, aplicados sobre o custo antes do mark-up */
  defaultErrorMarginPercent: number;
  defaultLaborPercent: number;
  minScore: number;
  validityDays: number;
  commissionRoles: CommissionRole[];
  financingPlans: FinancingPlan[];
  document: QuoteDocumentConfig;
  /** itens especiais (metalon, vidro…): palavras que os sugerem e se o preço leva o % de comissão */
  specialItems: SpecialItemsConfig;
};

export const DEFAULT_QUOTE_DOCUMENT: QuoteDocumentConfig = {
  supplier: "MOBIEER MÓVEIS PLANEJADOS",
  line: "RESIDENCIAL",
  deliveryDays: 45,
  deliveryText: "Em dias úteis conforme ambientes",
  mandatoryNote: "5 ANOS DE GARANTIA PARA MÓVEIS E FERRAGENS (COM EXCEÇÃO DE SITUAÇÕES CONFIGURADAS MAU USO).",
  notes: [
    "PRODUÇÃO 100% INDUSTRIAL E FABRICAÇÃO PRÓPRIA.",
    "ASSISTÊNCIA VITALÍCIA.",
    "TODAS AS PORTAS DE GIRO COM AMORTECEDOR.",
    "TODAS AS PEÇAS, PORTAS, MÓDULOS, TAMPONAMENTOS E CAIXARIAS EM MDF NAVAL.",
    "FERRAGENS INOX, VISANDO MAIOR DURABILIDADE.",
    "CORREDIÇAS INVISÍVEIS NA COZINHA, PORTAS DESLIZANTES COM AMORTECEDOR, DOBRADIÇAS COM ARTICULADORES E AMORTECEDOR.",
  ],
};

/** Código do ambiente no orçamento: AA, AB, AC… */
export function ambCode(index: number): string {
  const A = 65;
  return String.fromCharCode(A + (Math.floor(index / 26) % 26)) + String.fromCharCode(A + (index % 26));
}

/**
 * Observações que saem no PDF: a obrigatória (garantia) e, em seguida, o que a
 * pessoa escreveu no orçamento — cada linha vira uma observação.
 */
export function quoteObservations(mandatoryNote: string, quoteNotes: string | null | undefined): string[] {
  const own = (quoteNotes ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const fixed = mandatoryNote.trim();
  // quem colou a garantia de novo não a vê repetida
  return [...(fixed ? [fixed] : []), ...own.filter((l) => l.toUpperCase() !== fixed.toUpperCase())];
}

/** Rótulo da observação: OBS:, OBS²:, OBS³:, OBS4:… */
export function obsLabel(index: number): string {
  return index === 0 ? "OBS:" : index === 1 ? "OBS²:" : index === 2 ? "OBS³:" : `OBS${index + 1}:`;
}

/** Os mesmos itens especiais do contrato (contract-options: vidro, metalon, laca ou iluminação), mais espelho. */
export const DEFAULT_SPECIAL_KEYWORDS = ["metalon", "vidro", "vidros", "espelho", "espelhos", "laca", "laqueado", "iluminação", "led"];
export const DEFAULT_SPECIAL_ITEMS: SpecialItemsConfig = { keywords: DEFAULT_SPECIAL_KEYWORDS, commissionInPrice: true };

export const DEFAULT_PRICING: PricingConfig = {
  defaultMarkup: 1.67, // custo R$ 600 → venda R$ 1.000
  defaultFreightPercent: 2,
  defaultTaxPercent: 6,
  defaultErrorMarginPercent: 0,
  defaultLaborPercent: 0,
  // mark-up efetivo (o que sobra sobre o custo): de 2 para cima fecha direto, abaixo precisa de liberação
  minScore: 2,
  validityDays: 10,
  // tabela de comissões da loja (planilha de orçamento): soma 6,5%; os de 0% aparecem para escolher
  commissionRoles: [
    { role: "PROJETISTA", label: "Projetista", defaultPercent: 0.5 },
    { role: "VENDEDOR", label: "Consultor", defaultPercent: 3 },
    { role: "TECNICO", label: "Técnico", defaultPercent: 0 },
    { role: "CONFERENCIA", label: "Conferência", defaultPercent: 0 },
    { role: "SUPERVISOR", label: "Supervisor", defaultPercent: 0 },
    { role: "PRODUCAO", label: "Produção", defaultPercent: 2 },
    { role: "GERENCIA", label: "Gerência", defaultPercent: 1 },
    { role: "MONTAGEM", label: "Montagem", defaultPercent: 0 },
    { role: "AUX_MONTAGEM", label: "Aux. montagem", defaultPercent: 0 },
  ],
  financingPlans: [],
  document: DEFAULT_QUOTE_DOCUMENT,
  specialItems: DEFAULT_SPECIAL_ITEMS,
};

/** Comissão somada acima disto torna o preço absurdo (divide por quase zero). */
export const MAX_COMMISSION_PERCENT = 50;

export const FINISH_FIELDS = ["corpo", "porta", "puxador", "complemento", "modelo"] as const;
export type Finishes = Partial<Record<(typeof FINISH_FIELDS)[number], string | null>>;
/**
 * special: item especial (metalon, vidro, espelho, laca, iluminação — feito ou
 * comprado à parte). Entra no preço e no total do contrato como qualquer item,
 * mas fica fora da base da comissão. Sem a marca informada, vale a sugestão
 * pelo nome do ambiente (specialItemSuggestion).
 */
export type QuoteItemInput = {
  room?: string | null;
  description: string;
  quantity?: number;
  unitCost: number;
  /** % de margem de erro e de mão de obra do ambiente; sem valor, usa o padrão da loja */
  errorMarginPercent?: number | null;
  laborPercent?: number | null;
  special?: boolean | null;
  /** sai no orçamento (padrão sim): desmarcado fica guardado, com o preço calculado, mas fora do total e do PDF */
  included?: boolean | null;
} & Finishes;

/**
 * Itens especiais (configuração de preços → specialItems):
 *   keywords           palavras que, no nome do ambiente, sugerem item especial
 *   commissionInPrice  o preço do item especial leva o % de comissão como os
 *                      demais (padrão: sim, o preço do cliente fica igual ao
 *                      de antes); não = preço só com mark-up, frete e imposto
 */
export type SpecialItemsConfig = { keywords: string[]; commissionInPrice: boolean };

/** minúsculas, sem acento e só letras/números separados por um espaço, com espaço nas pontas */
const words = (s: string) => ` ${s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/**
 * Sugestão para item sem a marca: olha só o nome do ambiente (ou a descrição,
 * quando não há ambiente), por palavra inteira, sem ligar para acento nem
 * maiúscula. Acabamento e observação ficam de fora — "porta de vidro" numa
 * cozinha não faz da cozinha inteira um item especial. Lista vazia: nada é
 * sugerido (só vale a marca feita à mão).
 */
export function specialItemSuggestion(it: { room?: string | null; description?: string | null }, keywords: string[] = DEFAULT_SPECIAL_KEYWORDS): boolean {
  const name = words(it.room?.trim() || it.description?.trim() || "");
  return keywords.some((k) => {
    const w = words(k);
    return w.trim() !== "" && name.includes(w);
  });
}

/** A marca informada vale; sem ela, a sugestão. */
export const isSpecialItem = (it: { room?: string | null; description?: string | null; special?: boolean | null }, keywords?: string[]) =>
  typeof it.special === "boolean" ? it.special : specialItemSuggestion(it, keywords);
/** Papel da linha de comissão que é a reserva técnica do indicador (arquiteto/parceiro). */
export const REFERRER_ROLE = "INDICADOR";

export type CommissionInput = { userId?: string | null; referrerId?: string | null; name: string; role: string; percent: number };
export type PaymentInput = {
  method: PaymentMethod;
  planId?: string | null;
  installments?: number | null;
  downPayment?: number | null;
  /** % retido; vem do plano, mas pode ser informado quando não há plano. */
  feePercent?: number | null;
  /** pagamento em mais de uma forma: com partes, elas mandam (payment-parts.rules) e os campos acima ficam de fora */
  parts?: PartInput[] | null;
};
/** Como o saldo (o que não é entrada) é pago: "PIX_BOLETO" → "BOLETO". */
export type SettlementMethod = "AVISTA" | "PIX" | "BOLETO" | "CARTAO" | "FINANCEIRA";
export function settlementOf(method: PaymentMethod): SettlementMethod {
  if (method === "PIX_BOLETO") return "BOLETO";
  if (method === "PIX_CARTAO") return "CARTAO";
  if (method === "PIX_FINANCEIRA") return "FINANCEIRA";
  return method;
}
/** Forma combinada: a entrada é no PIX. */
export const hasPixEntry = (method: PaymentMethod) => method.startsWith("PIX_");

export type QuoteInput = {
  items: QuoteItemInput[];
  markup: number;
  commissions: CommissionInput[];
  discount?: number;
  /** Desconto em % sobre o preço de venda; vale no lugar do desconto em R$. */
  discountPercent?: number | null;
  /**
   * Valor final combinado com o cliente: o desconto vira a diferença entre o
   * preço de venda e este valor. Vale no lugar dos outros dois. Com ele, mexer
   * em mark-up ou comissão muda a pontuação sem mudar o que o cliente paga.
   */
  targetTotal?: number | null;
  freight?: number;
  otherCosts?: number;
  /** frete e imposto em % do preço; sem eles, valem os da configuração */
  freightPercent?: number | null;
  taxPercent?: number | null;
  payment: PaymentInput;
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const pos = (n: number | null | undefined) => (n && n > 0 ? n : 0);

export class QuoteRuleError extends Error {}

/**
 * Base da comissão: o total do contrato menos a parte dos itens especiais. O
 * desconto vale para o orçamento inteiro, então cada parte leva o seu pedaço.
 */
export function commissionBaseOf(total: number, subtotal: number, specialSubtotal: number): number {
  if (!(subtotal > 0) || !(specialSubtotal > 0)) return r2(total);
  if (specialSubtotal >= subtotal) return 0;
  return r2((total * (subtotal - specialSubtotal)) / subtotal);
}

export function computeQuote(input: QuoteInput, config: PricingConfig) {
  if (!(input.markup > 0)) throw new QuoteRuleError("O mark-up precisa ser maior que zero");
  const commissionPercent = r2(input.commissions.reduce((s, c) => s + pos(c.percent), 0));
  // frete e imposto da planilha entram no preço como a comissão
  const freightPercent = r2(input.freightPercent == null ? config.defaultFreightPercent : pos(input.freightPercent));
  const taxPercent = r2(input.taxPercent == null ? config.defaultTaxPercent : pos(input.taxPercent));
  if (commissionPercent + freightPercent + taxPercent > MAX_COMMISSION_PERCENT) throw new QuoteRuleError(`Comissões, frete e imposto somam mais de ${MAX_COMMISSION_PERCENT}%`);
  const gross = input.markup / (1 - (commissionPercent + freightPercent + taxPercent) / 100);
  // item especial não paga comissão: conforme a configuração, o preço dele leva ou não o % das comissões
  const specialCfg = config.specialItems ?? DEFAULT_SPECIAL_ITEMS;
  const specialGross = specialCfg.commissionInPrice ? gross : input.markup / (1 - (freightPercent + taxPercent) / 100);

  const items = input.items.map((it) => {
    const quantity = it.quantity && it.quantity > 0 ? it.quantity : 1;
    const cost = r2(pos(it.unitCost) * quantity);
    const special = isSpecialItem(it, specialCfg.keywords);
    const errorMarginPercent = r2(pos(it.errorMarginPercent == null ? config.defaultErrorMarginPercent : it.errorMarginPercent));
    const laborPercent = r2(pos(it.laborPercent == null ? config.defaultLaborPercent : it.laborPercent));
    // a mão de obra entra primeiro; a margem de erro incide sobre custo + mão de obra
    const laborCost = r2((cost * laborPercent) / 100);
    const errorMarginCost = r2(((cost + laborCost) * errorMarginPercent) / 100);
    const pricedCost = r2(cost + laborCost + errorMarginCost);
    const total = r2(pricedCost * (special ? specialGross : gross));
    const finish = (k: (typeof FINISH_FIELDS)[number]) => it[k]?.trim() || null;
    return {
      room: it.room?.trim() || null,
      description: it.description.trim(),
      corpo: finish("corpo"),
      porta: finish("porta"),
      puxador: finish("puxador"),
      complemento: finish("complemento"),
      modelo: finish("modelo"),
      quantity,
      unitCost: pos(it.unitCost),
      cost,
      errorMarginPercent,
      laborPercent,
      errorMarginCost,
      laborCost,
      /** base efetiva do preço (custo + margem de erro + mão de obra), antes do mark-up */
      pricedCost,
      unitPrice: r2(total / quantity),
      total,
      special,
      included: it.included !== false,
    };
  });
  // só o que sai no orçamento conta: o ambiente desmarcado fica guardado com o preço, fora das somas
  const inQuote = items.filter((i) => i.included);
  if (!inQuote.length) throw new QuoteRuleError("Marque pelo menos um ambiente para sair no orçamento");
  const costTotal = r2(inQuote.reduce((s, i) => s + i.cost, 0));
  const errorMarginTotal = r2(inQuote.reduce((s, i) => s + i.errorMarginCost, 0));
  const laborTotal = r2(inQuote.reduce((s, i) => s + i.laborCost, 0));
  const subtotal = r2(inQuote.reduce((s, i) => s + i.total, 0));
  // desconto: valor final combinado > percentual > valor em R$
  const targetTotal = pos(input.targetTotal) ? r2(input.targetTotal!) : null;
  const discountPercentInput = !targetTotal && pos(input.discountPercent) ? Math.min(r4(input.discountPercent!), 100) : null;
  const discount =
    targetTotal != null ? r2(Math.max(0, subtotal - targetTotal)) : discountPercentInput != null ? r2((subtotal * discountPercentInput) / 100) : Math.min(r2(pos(input.discount)), subtotal);
  const discountMode: "VALOR" | "PERCENTUAL" | "TOTAL" = targetTotal != null ? "TOTAL" : discountPercentInput != null ? "PERCENTUAL" : "VALOR";
  const total = r2(subtotal - discount);
  // frete: o % sobre o preço final mais o valor em R$ informado à parte
  const freight = r2((total * freightPercent) / 100 + pos(input.freight));
  const taxAmount = r2((total * taxPercent) / 100);
  const otherCosts = r2(pos(input.otherCosts));

  // base da comissão: o total sem os itens especiais (o desconto se reparte na proporção)
  const specialSubtotal = r2(inQuote.filter((i) => i.special).reduce((s, i) => s + i.total, 0));
  const commissionBase = commissionBaseOf(total, subtotal, specialSubtotal);
  const commissions = input.commissions
    .filter((c) => pos(c.percent) > 0)
    .map((c) => ({ userId: c.userId ?? null, referrerId: c.referrerId ?? null, name: c.name.trim(), role: c.role, percent: r2(c.percent), amount: r2((commissionBase * c.percent) / 100) }));
  const commissionTotal = r2(commissions.reduce((s, c) => s + c.amount, 0));

  // Pagamento em mais de uma forma: as partes mandam; a primeira dá a "forma" do orçamento nas listas.
  let parts: PaymentPart[] | null = null;
  if (input.payment.parts?.length) {
    try {
      parts = resolveParts(input.payment.parts, config.financingPlans);
    } catch (e) {
      if (e instanceof PaymentPartsError) throw new QuoteRuleError(e.message);
      throw e;
    }
  }
  // Uma forma só: entrada + o restante no plano escolhido.
  const plan = !parts && input.payment.planId ? config.financingPlans.find((p) => p.id === input.payment.planId) ?? null : null;
  if (!parts && input.payment.planId && !plan) throw new QuoteRuleError("Plano de pagamento não encontrado nas configurações");
  // o plano manda na forma do saldo; a forma combinada (entrada no PIX) é mantida quando o saldo é o mesmo do plano
  const chosen: PaymentMethod = parts ? parts[0].method : input.payment.method;
  const method: PaymentMethod = plan ? (settlementOf(chosen) === plan.method ? chosen : plan.method) : chosen;
  const settle = settlementOf(method);
  const downPayment = parts ? 0 : Math.min(r2(pos(input.payment.downPayment)), total);
  if (plan?.requiresDownPayment && downPayment <= 0) throw new QuoteRuleError(`${plan.name} exige entrada`);
  const financed = r2(total - downPayment);
  const installments = parts ? parts[0].installments : plan?.installments ?? (settle === "AVISTA" || settle === "PIX" ? 1 : Math.max(1, Math.floor(input.payment.installments ?? 1)));
  const feePercent = parts ? 0 : settle === "CARTAO" || settle === "FINANCEIRA" ? r2(plan?.feePercent ?? pos(input.payment.feePercent)) : 0;
  const financingFee = parts ? partsFee(parts) : r2((financed * feePercent) / 100);
  const installmentValue = parts ? 0 : financed > 0 ? r2(financed / installments) : 0;

  // O que fica para a loja e o que sobra depois de tudo.
  const netRevenue = r2(total - financingFee);
  const result = r2(netRevenue - costTotal - commissionTotal - freight - otherCosts - taxAmount);
  const marginPercent = total > 0 ? r2((result / total) * 100) : null;
  const score = costTotal > 0 ? r4((netRevenue - commissionTotal - freight - otherCosts - taxAmount) / costTotal) : null;
  // folga de meio centésimo: o preço é arredondado em centavos e um mark-up de 2,00 pode dar 1,9999
  const needsApproval = score != null && score < config.minScore - 0.005;

  return {
    items,
    costTotal,
    /** o que o cliente pagou a mais por margem de erro e mão de obra (já embutido no preço) */
    errorMarginTotal,
    laborTotal,
    markup: r4(input.markup),
    commissionPercent,
    subtotal,
    discount,
    /** como o desconto foi informado, e o valor informado (para a tela reabrir igual) */
    discountMode,
    discountPercent: discountPercentInput,
    targetTotal,
    /** desconto efetivo em % do preço de venda */
    discountRate: subtotal > 0 ? r2((discount / subtotal) * 100) : 0,
    total,
    freight,
    /** frete digitado em R$, além do % (para a tela reabrir igual) */
    freightExtra: r2(pos(input.freight)),
    freightPercent,
    taxPercent,
    taxAmount,
    otherCosts,
    commissions,
    commissionTotal,
    /** total que paga comissão (sem os itens especiais) e a parte dos especiais no total */
    commissionBase,
    specialTotal: r2(total - commissionBase),
    payment: {
      method,
      planId: plan?.id ?? null,
      planName: plan?.name ?? null,
      downPayment,
      financed,
      installments,
      installmentValue,
      feePercent,
      financingFee,
      /** pagamento em mais de uma forma (null = uma forma só) e quanto falta distribuir (negativo = passou) */
      parts,
      unassigned: parts ? unassigned(parts, total) : 0,
    },
    netRevenue,
    result,
    marginPercent,
    score,
    minScore: config.minScore,
    needsApproval,
  };
}

export type QuoteCalc = ReturnType<typeof computeQuote>;

/**
 * Ambientes que saem no PDF. É só um filtro de impressão: não mexe no orçamento
 * salvo nem no valor aceito. Sem filtro, saem todos os ambientes que fazem parte
 * do orçamento; com filtro, o desconto é repartido na proporção dos selecionados.
 */
export function selectPdfItems<T extends { id: string; included?: boolean | null; total: number }>(
  items: T[],
  totals: { subtotal: number; discount: number; total: number },
  itemIds?: string[] | null
): { items: T[]; subtotal: number; discount: number; total: number; partial: boolean } {
  const inQuote = items.filter((i) => i.included !== false);
  const ids = itemIds?.length ? new Set(itemIds) : null;
  if (ids) {
    const quoteIds = new Set(inQuote.map((i) => i.id));
    if ([...ids].some((id) => !quoteIds.has(id))) throw new QuoteRuleError("Ambiente do PDF inválido ou fora do orçamento");
  }
  const selected = ids ? inQuote.filter((i) => ids.has(i.id)) : inQuote;
  if (!selected.length) throw new QuoteRuleError("Marque pelo menos um ambiente para sair no PDF");
  if (!ids || selected.length === inQuote.length) return { items: selected, ...totals, partial: false };
  const subtotal = r2(selected.reduce((s, i) => s + i.total, 0));
  const discount = totals.subtotal > 0 ? Math.min(subtotal, r2((totals.discount * subtotal) / totals.subtotal)) : 0;
  return { items: selected, subtotal, discount, total: r2(subtotal - discount), partial: true };
}

/** Cômodos do orçamento, sem repetir e na ordem em que aparecem (item sem cômodo entra pela descrição). */
export function quoteRooms(items: { room?: string | null; description: string }[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const it of items) {
    const name = (it.room?.trim() || it.description.trim()).replace(/\s+/g, " ");
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Texto da condição de pagamento para o PDF e o contrato. */
export function paymentText(
  p: Omit<QuoteCalc["payment"], "parts" | "unassigned"> & { parts?: PaymentPart[] | null; paidBefore?: number },
  brl: (n: number) => string
): string {
  // mais de uma forma: uma por linha (e o que já tinha sido recebido, quando as parcelas foram refeitas)
  if (p.parts?.length) return partsText(p.parts, brl, p.paidBefore ?? 0);
  const entrada = p.downPayment > 0 ? `Entrada de ${brl(p.downPayment)} + ` : "";
  if (p.financed <= 0) return `À vista: ${brl(p.downPayment)}`;
  if (p.method === "AVISTA" || p.method === "PIX") return `${PAYMENT_LABEL[p.method]}: ${brl(p.financed)}`;
  const settle = settlementOf(p.method);
  const onde = p.planName ?? PAYMENT_LABEL[settle];
  // forma combinada: diz que a entrada é no PIX
  const lead = hasPixEntry(p.method) && p.downPayment > 0 ? `Entrada de ${brl(p.downPayment)} no PIX + ` : entrada;
  return `${lead}${p.installments}x de ${brl(p.installmentValue)} (${onde})${p.downPayment > 0 ? "" : " sem entrada"}`;
}

function normalizeDocument(raw: unknown): QuoteDocumentConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<QuoteDocumentConfig>;
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
  const D = DEFAULT_QUOTE_DOCUMENT;
  return {
    supplier: str(o.supplier, D.supplier),
    line: str(o.line, D.line),
    deliveryDays: typeof o.deliveryDays === "number" && o.deliveryDays > 0 ? Math.round(o.deliveryDays) : D.deliveryDays,
    deliveryText: str(o.deliveryText, D.deliveryText),
    mandatoryNote: str(o.mandatoryNote, D.mandatoryNote),
    // lista vazia é uma escolha válida (sem sugestões); a garantia fica só em mandatoryNote
    notes: Array.isArray(o.notes)
      ? o.notes.filter((n): n is string => typeof n === "string" && Boolean(n.trim())).map((n) => n.trim()).filter((n) => n.toUpperCase() !== str(o.mandatoryNote, D.mandatoryNote).toUpperCase())
      : D.notes,
  };
}

/** Configuração antiga (sem specialItems) fica com o padrão; lista vazia é uma escolha válida (nada sugerido). */
function normalizeSpecialItems(raw: unknown): SpecialItemsConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_SPECIAL_ITEMS;
  const o = raw as Partial<SpecialItemsConfig>;
  const seen = new Set<string>();
  const keywords = Array.isArray(o.keywords)
    ? o.keywords
        .filter((k): k is string => typeof k === "string")
        .map((k) => k.trim().replace(/\s+/g, " "))
        .filter((k) => k && !seen.has(k.toLowerCase()) && (seen.add(k.toLowerCase()), true))
        .slice(0, 50)
    : DEFAULT_SPECIAL_KEYWORDS;
  return { keywords, commissionInPrice: typeof o.commissionInPrice === "boolean" ? o.commissionInPrice : DEFAULT_SPECIAL_ITEMS.commissionInPrice };
}

/** Aceita o que vier gravado e completa com o padrão — config velha não quebra a tela. */
export function normalizePricing(raw: unknown): PricingConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<PricingConfig>;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : d);
  return {
    defaultMarkup: num(o.defaultMarkup, DEFAULT_PRICING.defaultMarkup),
    // 0 é uma escolha válida aqui
    defaultFreightPercent: typeof o.defaultFreightPercent === "number" && o.defaultFreightPercent >= 0 ? o.defaultFreightPercent : DEFAULT_PRICING.defaultFreightPercent,
    defaultTaxPercent: typeof o.defaultTaxPercent === "number" && o.defaultTaxPercent >= 0 ? o.defaultTaxPercent : DEFAULT_PRICING.defaultTaxPercent,
    // 0 é uma escolha válida: sem percentual, o campo do ambiente fica vazio
    defaultErrorMarginPercent: typeof o.defaultErrorMarginPercent === "number" && o.defaultErrorMarginPercent >= 0 && o.defaultErrorMarginPercent <= 100 ? o.defaultErrorMarginPercent : DEFAULT_PRICING.defaultErrorMarginPercent,
    defaultLaborPercent: typeof o.defaultLaborPercent === "number" && o.defaultLaborPercent >= 0 && o.defaultLaborPercent <= 100 ? o.defaultLaborPercent : DEFAULT_PRICING.defaultLaborPercent,
    minScore: num(o.minScore, DEFAULT_PRICING.minScore),
    validityDays: Math.round(num(o.validityDays, DEFAULT_PRICING.validityDays)),
    commissionRoles: Array.isArray(o.commissionRoles) && o.commissionRoles.length ? o.commissionRoles : DEFAULT_PRICING.commissionRoles,
    financingPlans: Array.isArray(o.financingPlans) ? o.financingPlans : [],
    document: normalizeDocument(o.document),
    specialItems: normalizeSpecialItems(o.specialItems),
  };
}

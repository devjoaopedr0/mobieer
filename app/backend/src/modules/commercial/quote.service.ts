import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma";
import { nextQuoteSequence, setNextQuoteNumber } from "../templates/contract-number";
import { brl } from "../templates/contract.service";
import { normalizePricing, paymentText, selectPdfItems, type PaymentMethod, type PricingConfig, type QuoteCalc } from "./quote.rules";
import { quoteModelPdf } from "./quote.pdf";
import { readStoredParts } from "./payment-parts.rules";
import { splitCityFromAddress } from "../aftersales/warranty-manual.rules";

export const PRICING_SETTING = "commercial.pricing";

export async function loadPricing(): Promise<PricingConfig> {
  const row = await prisma.setting.findUnique({ where: { key: PRICING_SETTING } });
  if (!row) return normalizePricing(null);
  try {
    return normalizePricing(JSON.parse(row.value));
  } catch {
    return normalizePricing(null);
  }
}

export const quoteInclude = {
  client: { select: { id: true, name: true, document: true, phone: true, email: true, address: true, street: true, addressNumber: true, complement: true, condominium: true, district: true, city: true, state: true, zipCode: true } },
  opportunity: { select: { id: true, title: true, status: true } },
  project: { select: { id: true, code: true, name: true } },
  seller: { select: { id: true, name: true } },
  approvalDecidedBy: { select: { id: true, name: true } },
  referrer: { select: { id: true, name: true, kind: true } },
  items: { orderBy: { position: "asc" } },
  commissions: true,
} satisfies Prisma.CommercialQuoteInclude;

type QuoteRow = Prisma.CommercialQuoteGetPayload<{ include: typeof quoteInclude }>;
const n = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const r2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function serializeQuote(q: QuoteRow) {
  const total = n(q.total);
  return {
    id: q.id,
    number: q.number,
    version: q.version,
    status: q.status,
    issuedAt: q.issuedAt,
    validUntil: q.validUntil,
    sentAt: q.sentAt,
    approvedAt: q.approvedAt,
    kind: q.kind,
    futureSale: q.futureSale,
    outOfState: q.outOfState,
    rejectedAt: q.rejectedAt,
    lostReasonCode: q.lostReasonCode,
    lostReason: q.lostReason,
    futureReleaseDate: q.futureReleaseDate,
    parentId: q.parentId,
    competenceDate: q.competenceDate,
    cancelledAt: q.cancelledAt,
    cancelReason: q.cancelReason,
    notes: q.notes,
    paymentTerms: q.paymentTerms,
    deliveryText: q.deliveryText,
    deliveryDays: q.deliveryDays,
    client: q.client,
    opportunity: q.opportunity,
    project: q.project,
    seller: q.seller,
    items: q.items.map((i) => ({
      id: i.id,
      room: i.room,
      description: i.description,
      corpo: i.corpo,
      porta: i.porta,
      puxador: i.puxador,
      complemento: i.complemento,
      modelo: i.modelo,
      quantity: n(i.quantity),
      unitCost: n(i.unitCost),
      errorMarginPercent: i.errorMarginPercent == null ? null : n(i.errorMarginPercent),
      laborPercent: i.laborPercent == null ? null : n(i.laborPercent),
      unitPrice: n(i.unitPrice),
      total: n(i.total),
      special: i.special,
      included: i.included,
    })),
    commissions: q.commissions.map((c) => ({ id: c.id, userId: c.userId, referrerId: c.referrerId, name: c.name, role: c.role, percent: n(c.percent), amount: n(c.amount) })),
    referrer: q.referrer,
    costTotal: n(q.costTotal),
    errorMarginTotal: n(q.errorMarginTotal),
    laborTotal: n(q.laborTotal),
    markup: n(q.markup),
    commissionPercent: n(q.commissionPercent),
    subtotal: n(q.subtotal),
    discount: n(q.discount),
    // como o desconto foi informado (para a tela reabrir no mesmo modo)
    discountPercent: q.discountPercent == null ? null : n(q.discountPercent),
    targetTotal: q.targetTotal == null ? null : n(q.targetTotal),
    total,
    /** o que paga comissão: o total sem os itens especiais (orçamento antigo, sem a base gravada: o total) */
    commissionBase: q.commissionBase == null ? total : n(q.commissionBase),
    freight: n(q.freight),
    freightPercent: n(q.freightPercent),
    taxPercent: n(q.taxPercent),
    taxAmount: n(q.taxAmount),
    /** frete digitado em R$, sem a parte do % */
    freightExtra: Math.max(0, Math.round((n(q.freight) - (n(q.total) * n(q.freightPercent)) / 100) * 100) / 100),
    otherCosts: n(q.otherCosts),
    payment: {
      method: q.paymentMethod as PaymentMethod,
      planId: q.financingPlanId,
      planName: q.financingPlanName,
      installments: q.installments,
      downPayment: n(q.downPayment),
      feePercent: n(q.financingFeePercent),
      financingFee: n(q.financingFee),
      /** mais de uma forma (null = uma forma só); paidBefore: já recebido quando as parcelas em aberto foram refeitas */
      parts: readStoredParts(q.paymentParts)?.parts ?? null,
      paidBefore: readStoredParts(q.paymentParts)?.paidBefore ?? 0,
    },
    netRevenue: n(q.netRevenue),
    result: n(q.result),
    marginPercent: total > 0 ? Math.round((n(q.result) / total) * 10000) / 100 : null,
    score: q.score == null ? null : n(q.score),
    approval: {
      status: q.approvalStatus,
      requestedAt: q.approvalRequestedAt,
      decidedAt: q.approvalDecidedAt,
      decidedBy: q.approvalDecidedBy,
      note: q.approvalNote,
    },
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  };
}

/** Campos gravados a partir do cálculo — o mesmo objeto serve para criar e atualizar. */
export function calcToData(c: QuoteCalc) {
  const D = (v: number) => new Prisma.Decimal(v.toFixed(2));
  return {
    costTotal: D(c.costTotal),
    errorMarginTotal: D(c.errorMarginTotal),
    laborTotal: D(c.laborTotal),
    markup: new Prisma.Decimal(c.markup.toFixed(4)),
    commissionPercent: D(c.commissionPercent),
    subtotal: D(c.subtotal),
    discount: D(c.discount),
    discountPercent: c.discountPercent == null ? null : new Prisma.Decimal(c.discountPercent.toFixed(4)),
    targetTotal: c.targetTotal == null ? null : D(c.targetTotal),
    total: D(c.total),
    commissionBase: D(c.commissionBase),
    freight: D(c.freight),
    otherCosts: D(c.otherCosts),
    freightPercent: D(c.freightPercent),
    taxPercent: D(c.taxPercent),
    taxAmount: D(c.taxAmount),
    paymentMethod: c.payment.method,
    financingPlanId: c.payment.planId,
    financingPlanName: c.payment.planName,
    installments: c.payment.installments,
    downPayment: D(c.payment.downPayment),
    financingFeePercent: D(c.payment.feePercent),
    financingFee: D(c.payment.financingFee),
    // mais de uma forma: as partes; uma forma só: vazio (DbNull limpa o que tinha)
    paymentParts: c.payment.parts?.length ? ({ parts: c.payment.parts, paidBefore: 0 } as Prisma.InputJsonValue) : Prisma.DbNull,
    netRevenue: D(c.netRevenue),
    result: D(c.result),
    score: c.score == null ? null : new Prisma.Decimal(c.score.toFixed(4)),
    items: {
      create: c.items.map((i, position) => ({
        position,
        room: i.room,
        description: i.description,
        corpo: i.corpo,
        porta: i.porta,
        puxador: i.puxador,
        complemento: i.complemento,
        modelo: i.modelo,
        quantity: new Prisma.Decimal(i.quantity.toFixed(3)),
        unitCost: D(i.unitCost),
        errorMarginPercent: i.errorMarginPercent > 0 ? new Prisma.Decimal(i.errorMarginPercent.toFixed(2)) : null,
        laborPercent: i.laborPercent > 0 ? new Prisma.Decimal(i.laborPercent.toFixed(2)) : null,
        unitPrice: D(i.unitPrice),
        total: D(i.total),
        special: i.special,
        included: i.included,
      })),
    },
    commissions: {
      create: c.commissions.map((m) => ({ userId: m.userId, referrerId: m.referrerId, name: m.name, role: m.role, percent: D(m.percent), amount: D(m.amount) })),
    },
  };
}

/**
 * Próximo número de orçamento (as versões repetem o número; adendo usa o do
 * orçamento com -A1). Sequência própria, separada da dos contratos.
 */
export async function nextQuoteNumber(_organizationId: string) {
  const n = await nextQuoteSequence();
  // avança o piso agora: um rascunho excluído (hard delete) não devolve o número
  await setNextQuoteNumber(n + 1);
  return `ORC-${String(n).padStart(5, "0")}`;
}


/** PDF do orçamento para o cliente, no modelo da loja (quote.pdf.ts). */
export async function quotePdf(
  q: ReturnType<typeof serializeQuote>,
  organizationId: string,
  itemIds?: string[]
): Promise<{ buffer: Buffer; total: number; itemCount: number; partial: boolean }> {
  const [org, seller, pricing] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, include: { enterprise: true } }),
    prisma.user.findUnique({ where: { id: q.seller.id }, select: { name: true, signatureImage: true } }),
    loadPricing(),
  ]);
  const ent = org?.enterprise;
  const c = q.client;
  const street = [c.street, c.addressNumber, c.complement, c.condominium ? `Cond. ${c.condominium}` : null].filter(Boolean).join(", ");
  const legacy = splitCityFromAddress(c.address);
  const legacyCity = legacy.city ? { city: legacy.city.split(" / ")[0], uf: legacy.city.split(" / ")[1] } : null;

  // filtro de impressão: só o PDF muda; orçamento, contrato e financeiro ficam como estão
  const selection = selectPdfItems(q.items, { subtotal: q.subtotal, discount: q.discount, total: q.total }, itemIds);
  const ratio = selection.partial && q.total > 0 ? selection.total / q.total : 1;
  const downPayment = selection.partial ? Math.min(selection.total, r2(q.payment.downPayment * ratio)) : q.payment.downPayment;
  const financed = Math.max(0, r2(selection.total - downPayment));
  const parts = selection.partial && q.payment.parts?.length
    ? (() => {
        let used = 0;
        return q.payment.parts!.map((p, i, all) => {
          const amount = i === all.length - 1 ? r2(selection.total - used) : r2(p.amount * ratio);
          used = r2(used + amount);
          return { ...p, amount };
        });
      })()
    : q.payment.parts;
  const payment = {
    ...q.payment,
    downPayment,
    financed,
    installmentValue: q.payment.installments > 0 ? r2(financed / q.payment.installments) : 0,
    parts,
  };

  const buffer = await quoteModelPdf({
    number: q.number,
    version: q.version,
    issuedAt: q.issuedAt,
    validUntil: q.validUntil,
    seller: { name: seller?.name ?? q.seller.name, signatureImage: seller?.signatureImage },
    store: ent?.tradeName ?? "MOBIEER",
    company: {
      name: "MOBIEER MÓVEIS SOB MEDIDA",
      city: [ent?.municipio ?? "Fortaleza", ent?.uf ?? "CE"].join("-"),
      site: "www.mobieer.com.br",
      email: ent?.email ?? "contato@mobieer.com.br",
    },
    client: {
      name: c.name,
      // sem endereço estruturado, cidade/UF saem do fim do endereço digitado ("… — Fortaleza/CE")
      address: street || legacy.street,
      district: c.district,
      city: c.city ?? legacyCity?.city ?? null,
      state: c.state ?? legacyCity?.uf ?? null,
      zipCode: c.zipCode,
      phone: c.phone,
      email: c.email,
    },
    items: selection.items,
    subtotal: selection.subtotal,
    discount: selection.discount,
    total: selection.total,
    payment: q.paymentTerms?.trim() || paymentText(payment, brl),
    notes: q.notes,
    // o prazo combinado neste orçamento vale mais que o padrão da configuração
    config: { ...pricing.document, deliveryText: q.deliveryText?.trim() || pricing.document.deliveryText, deliveryDays: q.deliveryDays ?? pricing.document.deliveryDays },
  });
  return { buffer, total: selection.total, itemCount: selection.items.length, partial: selection.partial };
}

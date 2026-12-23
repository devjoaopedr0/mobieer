/**
 * Orçamentos do comercial: preço a partir do custo, comissões, financeira,
 * pontuação com liberação abaixo do mínimo e PDF com a assinatura de quem
 * vendeu. Quem não tem commercial.read.all vê só os próprios orçamentos.
 */
import crypto from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { Prisma, QuoteStatus } from "@prisma/client";
import { authenticate } from "../../middlewares/auth";
import { requirePermission } from "../../middlewares/rbac";
import { prisma } from "../../prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/ApiError";
import { ok } from "../../utils/response";
import { notifyUser, notifyUsersWithPermission } from "../../lib/notify";
import { whereHasPermission } from "../../lib/user-roles";
import { storeGeneratedPdf } from "../docgen/docgen.service";
import { brl } from "../templates/contract.service";
import { PAYMENT_LABEL, PAYMENT_METHODS, QuoteRuleError, computeQuote, normalizePricing, type PricingConfig } from "./quote.rules";
import { CATEGORY_COMMISSION, CATEGORY_SALE, CATEGORY_TECHNICAL_RESERVE, FinanceAdjustError, applyAdjustments, planCommissions, planFinance, type FinanceAdjustment } from "./quote.finance";
import { hasBudgetValues, roomsFromParsed } from "./quote.promob";
import { acceptBlock } from "./quote-accept.rules";
import { annualRows, annualTotals } from "./annual-report.rules";
import { csvFileName, toCsv } from "../../utils/csv";
import { MAX_PARTS, PART_METHODS, PaymentPartsError, partsText, planRepayment, resolveParts, validateParts } from "./payment-parts.rules";
import { closedMonthFor, settledQuote } from "./commission-tiers.service";
import { PRICING_SETTING, calcToData, loadPricing, nextQuoteNumber, quoteInclude, quotePdf, serializeQuote } from "./quote.service";
import { LINK } from "../notifications/links.rules";

const router = Router();
router.use(authenticate);

const DAY = 86400000;
/** Hoje no fuso da loja, como data de calendário. */
const todayDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });
const money = z.coerce.number().min(0).max(100_000_000);
const text = (max: number) => z.string().trim().max(max).optional().nullable();
const commissionsSchema = z
  .array(z.object({ userId: z.string().optional().nullable(), referrerId: z.string().optional().nullable(), name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(40), percent: z.coerce.number().min(0).max(50) }))
  .max(10)
  .default([]);

const partsSchema = z
  .array(
    z.object({
      method: z.enum(PART_METHODS),
      amount: money,
      planId: z.string().optional().nullable(),
      installments: z.coerce.number().int().min(1).max(120).optional().nullable(),
      feePercent: z.coerce.number().min(0).max(50).optional().nullable(),
      firstDueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida").optional().nullable().or(z.literal("")),
    })
  )
  .max(MAX_PARTS, `No máximo ${MAX_PARTS} formas de pagamento`);

const calcSchema = z.object({
  items: z
    .array(
      z.object({
        room: text(120),
        description: z.string().trim().min(1, "Descreva o item").max(3000),
        corpo: text(160),
        porta: text(160),
        puxador: text(160),
        complemento: text(160),
        modelo: text(160),
        quantity: z.coerce.number().positive().max(100000).optional(),
        unitCost: money,
        // margem de erro e mão de obra do ambiente (% sobre o custo, antes do mark-up)
        errorMarginPercent: z.coerce.number().min(0).max(100).optional().nullable(),
        laborPercent: z.coerce.number().min(0).max(100).optional().nullable(),
        // item especial (metalon, vidro…): fica fora da base da comissão; sem a marca, vale a sugestão pelo nome
        special: z.boolean().optional().nullable(),
        // sai no orçamento: desmarcado fica guardado, fora do total, do PDF e do contrato
        included: z.boolean().optional().nullable(),
      })
    )
    .min(1, "Inclua pelo menos um ambiente ou item")
    .max(200),
  markup: z.coerce.number().positive().max(20),
  commissions: commissionsSchema,
  discount: money.optional(),
  // alternativas ao desconto em R$: percentual sobre o preço, ou o valor final combinado
  discountPercent: z.coerce.number().min(0).max(100).optional().nullable(),
  targetTotal: money.optional().nullable(),
  freight: money.optional(),
  freightPercent: z.coerce.number().min(0).max(30).optional().nullable(),
  taxPercent: z.coerce.number().min(0).max(30).optional().nullable(),
  otherCosts: money.optional(),
  payment: z.object({
    method: z.enum(PAYMENT_METHODS),
    planId: z.string().optional().nullable(),
    installments: z.coerce.number().int().min(1).max(120).optional().nullable(),
    downPayment: money.optional().nullable(),
    feePercent: z.coerce.number().min(0).max(50).optional().nullable(),
    // mais de uma forma: PIX + cartão + boleto…; com partes, os campos acima ficam de fora
    parts: partsSchema.optional().nullable(),
  }),
});

const pdfSelectionSchema = z.object({
  // lista de itens que saem no PDF; vazio = todos os ambientes do orçamento
  itemIds: z.array(z.string().trim().min(1)).max(200).optional().nullable(),
});

const quoteSchema = calcSchema.extend({
  clientId: z.string().min(1, "Escolha o cliente"),
  opportunityId: z.string().optional().nullable(),
  projectId: z.string().optional().nullable(),
  referrerId: z.string().optional().nullable(),
  /** cria um adendo do contrato (orçamento aceito) informado */
  addendumOf: z.string().optional().nullable(),
  futureSale: z.boolean().optional(),
  outOfState: z.boolean().optional(),
  futureReleaseDate: z.coerce.date().optional().nullable(),
  validUntil: z.coerce.date().optional().nullable(),
  paymentTerms: text(1000),
  deliveryText: text(160),
  deliveryDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
  notes: text(4000),
});

function calc(input: z.infer<typeof calcSchema>, config: PricingConfig) {
  try {
    return computeQuote(input, config);
  } catch (e) {
    if (e instanceof QuoteRuleError) throw new BadRequestError(e.message);
    throw e;
  }
}

/** Para salvar: além do cálculo, as formas de pagamento precisam fechar no total e não começar no passado. */
function calcForSave(input: z.infer<typeof calcSchema>, config: PricingConfig) {
  const c = calc(input, config);
  if (c.payment.parts) {
    try {
      validateParts(c.payment.parts, c.total, todayDay());
    } catch (e) {
      if (e instanceof PaymentPartsError) throw new BadRequestError(e.message);
      throw e;
    }
  }
  return c;
}

const canSeeAll = (req: Request) => req.user!.permissions.includes("commercial.read.all");

async function findQuote(req: Request, id: string) {
  const q = await prisma.commercialQuote.findFirst({
    where: { id, organizationId: req.user!.organizationId, ...(canSeeAll(req) ? {} : { sellerId: req.user!.id }) },
    include: quoteInclude,
  });
  if (!q) throw new NotFoundError("Orçamento não encontrado");
  return q;
}

/** Cliente, oportunidade e projeto precisam ser da organização (e o projeto, do cliente). */
async function checkRefs(orgId: string, input: { clientId: string; opportunityId?: string | null; projectId?: string | null; referrerId?: string | null; commissions?: { referrerId?: string | null }[] }) {
  const refIds = [...new Set([input.referrerId, ...(input.commissions ?? []).map((c) => c.referrerId)].filter((x): x is string => Boolean(x)))];
  if (refIds.length && (await prisma.referrer.count({ where: { id: { in: refIds }, organizationId: orgId } })) !== refIds.length) {
    throw new BadRequestError("Indicador inválido");
  }
  const [client, opp, project] = await Promise.all([
    prisma.client.findFirst({ where: { id: input.clientId, organizationId: orgId }, select: { id: true } }),
    input.opportunityId ? prisma.commercialOpportunity.findFirst({ where: { id: input.opportunityId, organizationId: orgId }, select: { id: true, clientId: true } }) : null,
    input.projectId ? prisma.project.findFirst({ where: { id: input.projectId, organizationId: orgId }, select: { id: true, clientId: true } }) : null,
  ]);
  if (!client) throw new BadRequestError("Cliente inválido");
  if (input.opportunityId && !opp) throw new BadRequestError("Oportunidade inválida");
  if (opp?.clientId && opp.clientId !== client.id) throw new BadRequestError("A oportunidade é de outro cliente");
  if (input.projectId && !project) throw new BadRequestError("Projeto inválido");
  if (project && project.clientId !== client.id) throw new BadRequestError("O projeto é de outro cliente");
}

/** O contrato deste orçamento que ninguém assinou sai do portal e deixa de pedir assinatura. */
async function hideUnsignedContracts(tx: Prisma.TransactionClient, organizationId: string, quoteId: string) {
  const made = await tx.auditLog.findMany({ where: { action: "CONTRACT_GENERATED", details: { path: ["quoteId"], equals: quoteId } }, select: { entityId: true } });
  await tx.projectDocument.updateMany({
    where: { id: { in: made.map((l) => l.entityId).filter((x): x is string => !!x) }, organizationId, type: "CONTRATO", signatures: { none: {} } },
    data: { visibleToClient: false, signatureStatus: "NOT_REQUIRED" },
  });
}

async function audit(userId: string, action: string, entityId: string, details?: object) {
  await prisma.auditLog.create({ data: { userId, action, entity: "CommercialQuote", entityId, details } });
}

async function askApproval(req: Request, quoteId: string, number: string, score: number | null, minScore: number) {
  await notifyUsersWithPermission({
    organizationId: req.user!.organizationId,
    permission: "commercial.quotes.approve",
    title: `Orçamento ${number} aguarda liberação`,
    link: LINK.quote(quoteId),
    message: `${req.user!.name} fechou com pontuação ${score?.toFixed(2).replace(".", ",")} (mínimo ${minScore.toFixed(2).replace(".", ",")}).`,
    excludeUserId: req.user!.id,
  });
  await audit(req.user!.id, "QUOTE_APPROVAL_REQUESTED", quoteId, { score, minScore });
}

// ------------------------------------------------------------------ configuração

// GET /api/commercial/quotes/config
router.get(
  "/config",
  requirePermission("commercial.read"),
  asyncHandler(async (_req, res) => ok(res, await loadPricing()))
);

// GET /api/commercial/quotes/approvers — quem pode liberar e aceitar orçamento
router.get(
  "/approvers",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const users = await prisma.user.findMany({
      where: { organizationId: req.user!.organizationId, status: "ACTIVE", ...whereHasPermission("commercial.quotes.approve") },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    return ok(res, users);
  })
);

const planSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  method: z.enum(["CARTAO", "FINANCEIRA"]),
  installments: z.coerce.number().int().min(1).max(120),
  feePercent: z.coerce.number().min(0).max(50),
  requiresDownPayment: z.boolean().default(false),
});

// PUT /api/commercial/quotes/config
router.put(
  "/config",
  requirePermission("commercial.manage"),
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        defaultMarkup: z.coerce.number().positive().max(20),
        defaultFreightPercent: z.coerce.number().min(0).max(30).optional(),
        defaultTaxPercent: z.coerce.number().min(0).max(30).optional(),
        // padrão da loja para os percentuais de cada ambiente
        defaultErrorMarginPercent: z.coerce.number().min(0).max(100).optional(),
        defaultLaborPercent: z.coerce.number().min(0).max(100).optional(),
        validityDays: z.coerce.number().int().min(1).max(365),
        commissionRoles: z.array(z.object({ role: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(60), defaultPercent: z.coerce.number().min(0).max(50) })).min(1).max(10),
        financingPlans: z.array(planSchema).max(30),
        document: z
          .object({
            supplier: z.string().trim().min(1).max(80),
            line: z.string().trim().min(1).max(60),
            deliveryDays: z.coerce.number().int().min(1).max(365),
            deliveryText: z.string().trim().min(1).max(120),
            mandatoryNote: z.string().trim().min(1).max(400).optional(),
            notes: z.array(z.string().trim().min(1).max(400)).max(15),
          })
          .optional(),
        // itens especiais: palavras que os sugerem pelo nome do ambiente e se o preço leva o % de comissão
        specialItems: z
          .object({
            keywords: z.array(z.string().trim().min(1, "Palavra vazia").max(40, "Palavra muito longa")).max(50, "No máximo 50 palavras"),
            commissionInPrice: z.boolean(),
          })
          .optional(),
      })
      .parse(req.body);
    if (new Set(input.financingPlans.map((p) => p.id)).size !== input.financingPlans.length) throw new BadRequestError("Dois planos com o mesmo código");
    // a pontuação mínima é da Jéssica (PUT /config/min-score): aqui ela só é mantida; itens especiais não enviados ficam como estão
    const current = await loadPricing();
    const next = normalizePricing({
      ...input,
      minScore: current.minScore,
      specialItems: input.specialItems ?? current.specialItems,
      defaultErrorMarginPercent: input.defaultErrorMarginPercent ?? current.defaultErrorMarginPercent,
      defaultLaborPercent: input.defaultLaborPercent ?? current.defaultLaborPercent,
    });
    const value = JSON.stringify(next);
    await prisma.setting.upsert({ where: { key: PRICING_SETTING }, create: { key: PRICING_SETTING, value }, update: { value } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "PRICING_CONFIG_UPDATED", entity: "Setting", entityId: PRICING_SETTING, details: input } });
    return ok(res, next, "Configuração de preços salva");
  })
);

// PUT /api/commercial/quotes/config/min-score — só quem libera orçamento define o mínimo
router.put(
  "/config/min-score",
  requirePermission("commercial.quotes.approve"),
  asyncHandler(async (req, res) => {
    const { minScore } = z.object({ minScore: z.coerce.number().positive().max(20) }).parse(req.body);
    const current = await loadPricing();
    const value = JSON.stringify(normalizePricing({ ...current, minScore }));
    await prisma.setting.upsert({ where: { key: PRICING_SETTING }, create: { key: PRICING_SETTING, value }, update: { value } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "QUOTE_MIN_SCORE_UPDATED", entity: "Setting", entityId: PRICING_SETTING, details: { from: current.minScore, to: minScore } } });
    return ok(res, { minScore }, "Pontuação mínima salva");
  })
);

// ------------------------------------------------------------------ cálculo

// POST /api/commercial/quotes/preview — calcula sem gravar (a tela chama a cada alteração)
router.post(
  "/preview",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => ok(res, calc(calcSchema.parse(req.body), await loadPricing())))
);

// GET /api/commercial/quotes/promob/:importId — ambientes do Promob com o valor de cada um, para usar como custo
router.get(
  "/promob/:importId",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const imp = await prisma.promobImport.findFirst({
      where: { id: req.params.importId, organizationId: req.user!.organizationId },
      select: { id: true, fileName: true, totalValue: true, parsedJson: true },
    });
    if (!imp) throw new NotFoundError("Importação não encontrada");
    const rooms = roomsFromParsed(imp.parsedJson);
    const hasValues = hasBudgetValues(rooms);
    return ok(res, {
      fileName: imp.fileName,
      rooms: hasValues ? rooms : [],
      total: imp.totalValue == null ? null : Number(imp.totalValue),
      warning: hasValues ? null : "Este arquivo do Promob não traz valores por ambiente; informe o custo à mão.",
    });
  })
);

// ------------------------------------------------------------------ CRUD

// GET /api/commercial/quotes/annual-report?year=2026 -> planilha (CSV) dos contratos fechados no ano
router.get(
  "/annual-report",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const year = Number(req.query.year ?? new Date().getFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestError("Ano inválido");
    // margem de um dia: o ano é contado no fuso da loja
    const range = { gte: new Date(Date.UTC(year - 1, 11, 31)), lt: new Date(Date.UTC(year + 1, 0, 2)) };
    const quotes = await prisma.commercialQuote.findMany({
      where: {
        organizationId: req.user!.organizationId,
        ...(canSeeAll(req) ? {} : { sellerId: req.user!.id }),
        approvedAt: { not: null },
        OR: [{ competenceDate: range }, { competenceDate: null, approvedAt: range }],
      },
      select: {
        number: true, version: true, kind: true, status: true, cancelReason: true, approvedAt: true, competenceDate: true,
        total: true, discount: true, commissionPercent: true, commissionBase: true, paymentTerms: true, paymentMethod: true, installments: true,
        client: { select: { name: true } }, project: { select: { code: true, name: true } }, seller: { select: { name: true } },
        commissions: { select: { amount: true } },
      },
    });
    const rows = annualRows(
      quotes.map((q) => ({
        number: q.number, version: q.version, kind: q.kind, status: q.status, cancelReason: q.cancelReason, approvedAt: q.approvedAt, competenceDate: q.competenceDate,
        total: Number(q.total), discount: Number(q.discount),
        commissions: Math.round(q.commissions.reduce((s, c) => s + Number(c.amount), 0) * 100) / 100,
        client: q.client.name, project: q.project ? `${q.project.code} - ${q.project.name}` : null, seller: q.seller.name,
        payment: q.paymentTerms?.trim() || `${PAYMENT_LABEL[q.paymentMethod as keyof typeof PAYMENT_LABEL] ?? q.paymentMethod}${q.installments > 1 ? ` em ${q.installments}x` : ""}`,
      })),
      year
    );
    const totals = annualTotals(rows);
    type Line = { month: string; when: Date | null; number: string; kind: string; client: string; project: string | null; seller: string; total: number | null; discount: number | null; commissions: number | null; payment: string; situation: string };
    const lines: Line[] = [
      ...rows.map((r) => ({ month: r.month, when: r.approvedAt, number: `${r.number}${r.version > 1 ? ` v${r.version}` : ""}`, kind: r.kind === "ADENDO" ? "Adendo" : "Contrato", client: r.client, project: r.project, seller: r.seller, total: r.total, discount: r.discount, commissions: r.commissions, payment: r.payment, situation: r.situation })),
      // resumo: total fechado de cada mês e do ano (sem os cancelados)
      ...totals.months.map((m) => ({ month: m.month, when: null, number: "", kind: "", client: `TOTAL DO MÊS (${m.count} fechado${m.count > 1 ? "s" : ""})`, project: null, seller: "", total: m.total, discount: null, commissions: null, payment: "", situation: "" })),
      { month: String(year), when: null, number: "", kind: "", client: `TOTAL DO ANO (${totals.count} fechado${totals.count === 1 ? "" : "s"})`, project: null, seller: "", total: totals.total, discount: null, commissions: null, payment: "", situation: "" },
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${csvFileName(`contratos-fechados-${year}`)}"`);
    return res.send(
      toCsv(lines, [
        { header: "Mês (competência)", value: (l) => l.month },
        { header: "Aceite", value: (l) => l.when },
        { header: "Orçamento", value: (l) => l.number },
        { header: "Tipo", value: (l) => l.kind },
        { header: "Cliente", value: (l) => l.client },
        { header: "Projeto", value: (l) => l.project },
        { header: "Vendedor", value: (l) => l.seller },
        { header: "Total", value: (l) => l.total },
        { header: "Desconto", value: (l) => l.discount },
        { header: "Comissões", value: (l) => l.commissions },
        { header: "Pagamento", value: (l) => l.payment },
        { header: "Situação", value: (l) => l.situation },
      ])
    );
  })
);

// GET /api/commercial/quotes?clientId&opportunityId&status&approval=PENDING
router.get(
  "/",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const status = req.query.status && Object.values(QuoteStatus).includes(req.query.status as QuoteStatus) ? (req.query.status as QuoteStatus) : undefined;
    const rows = await prisma.commercialQuote.findMany({
      where: {
        organizationId: req.user!.organizationId,
        ...(canSeeAll(req) ? {} : { sellerId: req.user!.id }),
        ...(req.query.clientId ? { clientId: String(req.query.clientId) } : {}),
        ...(req.query.opportunityId ? { opportunityId: String(req.query.opportunityId) } : {}),
        ...(status ? { status } : {}),
        ...(req.query.approval === "PENDING" ? { approvalStatus: "PENDING" as const } : {}),
        ...(req.query.future === "1" ? { futureSale: true } : {}),
      },
      include: quoteInclude,
      // o que foi mexido por último aparece primeiro (pedido da loja: "atualizar por data de modificação")
      orderBy: [{ updatedAt: "desc" }, { version: "desc" }],
      take: 200,
    });
    return ok(res, rows.map(serializeQuote));
  })
);

/** Orçamento parado há mais que isso entra na lista de recontato. */
const STALE_DAYS = 15;
const OPEN_STATUSES: QuoteStatus[] = ["DRAFT", "SENT", "VIEWED", "NEGOTIATION"];

// GET /api/commercial/quotes/portfolio — carteira: em aberto (possibilidade de venda), fechados e clientes para recontato
router.get(
  "/portfolio",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const orgId = req.user!.organizationId;
    const own = canSeeAll(req) ? {} : { sellerId: req.user!.id };
    const [quotes, opps] = await Promise.all([
      prisma.commercialQuote.findMany({
        where: { organizationId: orgId, ...own },
        orderBy: [{ number: "asc" }, { version: "desc" }],
        take: 2000,
        select: {
          id: true, number: true, version: true, kind: true, status: true, total: true, issuedAt: true, updatedAt: true, validUntil: true, approvedAt: true, sentAt: true, cancelReason: true,
          client: { select: { id: true, name: true, phone: true, email: true } },
          seller: { select: { id: true, name: true } },
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.commercialOpportunity.findMany({
        where: { organizationId: orgId, status: { notIn: ["WON", "LOST"] }, ...own },
        select: { id: true, title: true, estimatedValue: true, probability: true, expectedCloseAt: true, nextAction: true, nextActionAt: true, updatedAt: true, client: { select: { id: true, name: true, phone: true, email: true } }, seller: { select: { id: true, name: true } } },
      }),
    ]);
    // um orçamento por número: a versão aceita se houver, senão a mais recente
    const byNumber = new Map<string, (typeof quotes)[number]>();
    for (const q of quotes) {
      const cur = byNumber.get(q.number);
      if (!cur || (q.status === "APPROVED" && cur.status !== "APPROVED")) byNumber.set(q.number, q);
    }
    const now = Date.now();
    const days = (d: Date) => Math.floor((now - d.getTime()) / DAY);
    const row = (q: (typeof quotes)[number], reason: string | null = null) => ({
      kind: "ORCAMENTO" as const,
      id: q.id, number: q.number, version: q.version, status: q.status, total: Number(q.total),
      client: q.client, seller: q.seller, project: q.project,
      issuedAt: q.issuedAt, updatedAt: q.updatedAt, validUntil: q.validUntil, approvedAt: q.approvedAt,
      idleDays: days(q.updatedAt), reason,
    });
    const open: ReturnType<typeof row>[] = [];
    const won: ReturnType<typeof row>[] = [];
    const recontact: ReturnType<typeof row>[] = [];
    for (const q of byNumber.values()) {
      if (q.status === "APPROVED") won.push(row(q));
      else if (q.status === "REJECTED") recontact.push(row(q, "Cliente recusou"));
      else if (q.status === "EXPIRED" || (OPEN_STATUSES.includes(q.status) && q.validUntil && q.validUntil.getTime() < now)) recontact.push(row(q, "Orçamento venceu"));
      else if (OPEN_STATUSES.includes(q.status) && days(q.updatedAt) > STALE_DAYS) recontact.push(row(q, `Sem movimento há ${days(q.updatedAt)} dias`));
      else if (OPEN_STATUSES.includes(q.status)) open.push(row(q));
      // cancelado não é possibilidade de venda nem recontato
    }
    const opportunities = opps.map((o) => ({
      kind: "OPORTUNIDADE" as const,
      id: o.id, title: o.title, total: Number(o.estimatedValue), probability: o.probability, expectedCloseAt: o.expectedCloseAt,
      nextAction: o.nextAction, nextActionAt: o.nextActionAt, client: o.client, seller: o.seller, idleDays: days(o.updatedAt),
    }));
    const sum = (l: { total: number }[]) => Math.round(l.reduce((s, x) => s + x.total, 0) * 100) / 100;
    const byValue = <T extends { total: number }>(l: T[]) => l.sort((a, b) => b.total - a.total);
    return ok(res, {
      staleDays: STALE_DAYS,
      scope: canSeeAll(req) ? "store" : "own",
      totals: { open: sum(open) + sum(opportunities), openCount: open.length + opportunities.length, won: sum(won), wonCount: won.length, recontact: sum(recontact), recontactCount: recontact.length },
      open: byValue(open),
      opportunities: byValue(opportunities),
      won: won.sort((a, b) => (b.approvedAt?.getTime() ?? 0) - (a.approvedAt?.getTime() ?? 0)),
      recontact: byValue(recontact),
    });
  })
);

router.get(
  "/:id",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const q = await findQuote(req, req.params.id);
    const finance = await prisma.financeTransaction.findMany({
      where: { originQuoteId: q.id },
      select: { id: true, type: true, category: true, amount: true, dueDate: true, status: true, description: true },
      orderBy: [{ dueDate: "asc" }, { type: "desc" }],
    });
    return ok(res, { ...serializeQuote(q), finance: finance.map((f) => ({ ...f, amount: Number(f.amount) })) });
  })
);

// GET /api/commercial/quotes/:id/finance-preview — o que o aceite vai lançar no financeiro
router.get(
  "/:id/finance-preview",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const q = await findQuote(req, req.params.id);
    return ok(res, planFinance(serializeQuote(q), todayDay()));
  })
);

// POST /api/commercial/quotes
router.post(
  "/",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const input = quoteSchema.parse(req.body);
    await checkRefs(req.user!.organizationId, input);
    const config = await loadPricing();
    const c = calcForSave(input, config);
    // Adendo: acréscimo a um contrato aceito, do mesmo cliente, numerado ORC-xxxxx-A1, A2...
    let parent: { id: string; number: string } | null = null;
    if (input.addendumOf) {
      const p = await findQuote(req, input.addendumOf);
      if (p.status !== "APPROVED" || p.kind !== "PADRAO") throw new BadRequestError("Adendo só de contrato aceito pelo cliente");
      if (p.clientId !== input.clientId) throw new BadRequestError("O adendo precisa ser do mesmo cliente do contrato");
      parent = { id: p.id, number: p.number };
    }
    const number = parent
      ? `${parent.number}-A${(await prisma.commercialQuote.count({ where: { organizationId: req.user!.organizationId, parentId: parent.id, kind: "ADENDO" } })) + 1}`
      : await nextQuoteNumber(req.user!.organizationId);
    const now = new Date();
    const created = await prisma.commercialQuote.create({
      data: {
        organizationId: req.user!.organizationId,
        number,
        kind: parent ? "ADENDO" : "PADRAO",
        parentId: parent?.id ?? null,
        futureSale: Boolean(input.futureSale),
        outOfState: Boolean(input.outOfState),
        futureReleaseDate: input.futureSale ? input.futureReleaseDate ?? null : null,
        clientId: input.clientId,
        opportunityId: input.opportunityId || null,
        projectId: input.projectId || null,
        referrerId: input.referrerId || null,
        sellerId: req.user!.id,
        validUntil: input.validUntil ?? new Date(now.getTime() + config.validityDays * DAY),
        paymentTerms: input.paymentTerms || null,
        deliveryText: input.deliveryText || null,
        deliveryDays: input.deliveryDays ?? null,
        notes: input.notes || null,
        approvalStatus: c.needsApproval ? "PENDING" : "NOT_REQUIRED",
        approvalRequestedAt: c.needsApproval ? now : null,
        ...calcToData(c),
      },
      include: quoteInclude,
    });
    await audit(req.user!.id, "QUOTE_CREATED", created.id, { number, total: c.total, score: c.score });
    if (c.needsApproval) await askApproval(req, created.id, number, c.score, config.minScore);
    return ok(res, serializeQuote(created), c.needsApproval ? "Orçamento salvo — pontuação abaixo do mínimo, liberação solicitada" : "Orçamento salvo");
  })
);

const EDITABLE: QuoteStatus[] = ["DRAFT", "NEGOTIATION"];

// PUT /api/commercial/quotes/:id — regrava itens e cálculo; mexeu no preço, a liberação vale de novo
router.put(
  "/:id",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const cur = await findQuote(req, req.params.id);
    if (!EDITABLE.includes(cur.status)) throw new BadRequestError("Orçamento enviado ou fechado não se edita — crie uma nova versão");
    const input = quoteSchema.parse(req.body);
    await checkRefs(req.user!.organizationId, input);
    const config = await loadPricing();
    const c = calcForSave(input, config);
    // Liberação dada continua valendo se a pontuação não caiu abaixo da que foi liberada.
    const keepsApproval = cur.approvalStatus === "APPROVED" && c.score != null && cur.score != null && c.score >= Number(cur.score);
    const approvalStatus = !c.needsApproval ? "NOT_REQUIRED" : keepsApproval ? "APPROVED" : "PENDING";
    const updated = await prisma.$transaction(async (tx) => {
      await tx.commercialQuoteItem.deleteMany({ where: { quoteId: cur.id } });
      await tx.commercialQuoteCommission.deleteMany({ where: { quoteId: cur.id } });
      return tx.commercialQuote.update({
        where: { id: cur.id },
        data: {
          clientId: input.clientId,
          opportunityId: input.opportunityId || null,
          projectId: input.projectId || null,
          referrerId: input.referrerId || null,
          futureSale: Boolean(input.futureSale),
          outOfState: Boolean(input.outOfState),
          futureReleaseDate: input.futureSale ? input.futureReleaseDate ?? null : null,
          validUntil: input.validUntil ?? cur.validUntil,
          paymentTerms: input.paymentTerms || null,
          deliveryText: input.deliveryText || null,
          deliveryDays: input.deliveryDays ?? null,
          notes: input.notes || null,
          approvalStatus,
          ...(approvalStatus === "PENDING" && cur.approvalStatus !== "PENDING"
            ? { approvalRequestedAt: new Date(), approvalDecidedAt: null, approvalDecidedById: null, approvalNote: null }
            : {}),
          ...(approvalStatus === "NOT_REQUIRED" ? { approvalRequestedAt: null, approvalDecidedAt: null, approvalDecidedById: null, approvalNote: null } : {}),
          ...calcToData(c),
        },
        include: quoteInclude,
      });
    });
    await audit(req.user!.id, "QUOTE_UPDATED", cur.id, { total: c.total, score: c.score, approvalStatus });
    if (approvalStatus === "PENDING" && cur.approvalStatus !== "PENDING") await askApproval(req, cur.id, cur.number, c.score, config.minScore);
    return ok(res, serializeQuote(updated), "Orçamento atualizado");
  })
);

// POST /api/commercial/quotes/:id/version — cópia editável com o mesmo número e versão seguinte
router.post(
  "/:id/version",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const cur = await findQuote(req, req.params.id);
    const last = await prisma.commercialQuote.findFirst({
      where: { organizationId: req.user!.organizationId, number: cur.number },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const s = serializeQuote(cur);
    const config = await loadPricing();
    const c = calc(
      { items: s.items, markup: s.markup, commissions: s.commissions, discount: s.discount, discountPercent: s.discountPercent, targetTotal: s.targetTotal, freight: s.freightExtra, freightPercent: s.freightPercent, taxPercent: s.taxPercent, otherCosts: s.otherCosts, payment: { ...s.payment, planId: config.financingPlans.some((p) => p.id === s.payment.planId) ? s.payment.planId : null, parts: s.payment.parts?.map((x) => ({ ...x, planId: config.financingPlans.some((p) => p.id === x.planId) ? x.planId : null })) ?? null } },
      config
    );
    const copy = await prisma.commercialQuote.create({
      data: {
        organizationId: cur.organizationId,
        number: cur.number,
        version: (last?.version ?? cur.version) + 1,
        kind: cur.kind,
        // versão de adendo continua apontando para o contrato; a de contrato, para a versão anterior
        parentId: cur.kind === "ADENDO" ? cur.parentId : cur.id,
        clientId: cur.clientId,
        opportunityId: cur.opportunityId,
        projectId: cur.projectId,
        referrerId: cur.referrerId,
        futureSale: cur.futureSale,
        outOfState: cur.outOfState,
        futureReleaseDate: cur.futureReleaseDate,
        sellerId: cur.sellerId,
        validUntil: new Date(Date.now() + config.validityDays * DAY),
        paymentTerms: cur.paymentTerms,
        deliveryText: cur.deliveryText,
        deliveryDays: cur.deliveryDays,
        notes: cur.notes,
        approvalStatus: c.needsApproval ? "PENDING" : "NOT_REQUIRED",
        approvalRequestedAt: c.needsApproval ? new Date() : null,
        ...calcToData(c),
      },
      include: quoteInclude,
    });
    await audit(req.user!.id, "QUOTE_VERSIONED", copy.id, { from: cur.id, version: copy.version });
    return ok(res, serializeQuote(copy), `Versão ${copy.version} criada`);
  })
);

// POST /api/commercial/quotes/:id/approval { decision: APPROVE | REJECT, note }
router.post(
  "/:id/approval",
  requirePermission("commercial.quotes.approve"),
  asyncHandler(async (req, res) => {
    const { decision, note } = z.object({ decision: z.enum(["APPROVE", "REJECT"]), note: text(500) }).parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (cur.approvalStatus !== "PENDING") throw new BadRequestError("Este orçamento não está aguardando liberação");
    if (decision === "REJECT" && !note) throw new BadRequestError("Diga o motivo da recusa para o vendedor ajustar");
    const updated = await prisma.commercialQuote.update({
      where: { id: cur.id },
      data: { approvalStatus: decision === "APPROVE" ? "APPROVED" : "REJECTED", approvalDecidedAt: new Date(), approvalDecidedById: req.user!.id, approvalNote: note || null },
      include: quoteInclude,
    });
    await audit(req.user!.id, decision === "APPROVE" ? "QUOTE_APPROVED" : "QUOTE_APPROVAL_REJECTED", cur.id, { note });
    if (cur.sellerId !== req.user!.id) {
      await notifyUser(
        cur.sellerId,
        decision === "APPROVE" ? `Orçamento ${cur.number} liberado` : `Orçamento ${cur.number} não liberado`,
        decision === "APPROVE" ? `${req.user!.name} liberou a pontuação.${note ? ` ${note}` : ""}` : `${req.user!.name}: ${note}`,
        LINK.quote(cur.id)
      );
    }
    return ok(res, serializeQuote(updated), decision === "APPROVE" ? "Orçamento liberado" : "Liberação recusada");
  })
);

/** Pontuação abaixo do mínimo sem liberação não sai para o cliente. */
function assertReleased(q: { approvalStatus: string }) {
  if (q.approvalStatus === "PENDING") throw new ForbiddenError("A pontuação está abaixo do mínimo e aguarda liberação");
  if (q.approvalStatus === "REJECTED") throw new ForbiddenError("A liberação foi recusada — ajuste o preço e salve de novo");
}

// POST /api/commercial/quotes/:id/pdf — gera e guarda o PDF nos documentos do cliente/projeto
router.post(
  "/:id/pdf",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const cur = await findQuote(req, req.params.id);
    assertReleased(cur);
    const s = serializeQuote(cur);
    const { itemIds } = pdfSelectionSchema.parse(req.body ?? {});
    let pdf: Awaited<ReturnType<typeof quotePdf>>;
    try {
      pdf = await quotePdf(s, req.user!.organizationId, itemIds ?? undefined);
    } catch (e) {
      if (e instanceof QuoteRuleError) throw new BadRequestError(e.message);
      throw e;
    }
    // PDF só com parte dos ambientes fica num documento à parte: não substitui o PDF
    // completo do orçamento, que é o que vale para o valor aceito
    const generatedFrom = pdf.partial ? `quote:${cur.id}:parcial` : `quote:${cur.id}`;
    const previous = await prisma.projectDocument.findFirst({
      where: { organizationId: cur.organizationId, generatedFrom },
      orderBy: { version: "desc" },
      select: { id: true },
    });
    const doc = await storeGeneratedPdf({
      organizationId: cur.organizationId,
      clientId: cur.clientId,
      projectId: cur.projectId,
      type: "ORCAMENTO",
      generatedFrom,
      title: `Orçamento ${cur.number}${cur.version > 1 ? ` v${cur.version}` : ""}${pdf.partial ? " (ambientes escolhidos)" : ""}`,
      fileName: `orcamento-${cur.number.toLowerCase()}${cur.version > 1 ? `-v${cur.version}` : ""}${pdf.partial ? "-parcial" : ""}.pdf`,
      buffer: pdf.buffer,
      visibleToClient: false,
      uploadedById: req.user!.id,
      replacesId: previous?.id ?? null,
    });
    await audit(req.user!.id, "QUOTE_PDF_GENERATED", cur.id, { documentId: doc.id, itemIds: itemIds ?? null });
    return ok(
      res,
      { documentId: doc.id, downloadUrl: `/api/documents/${doc.id}/download`, total: brl(pdf.total), items: pdf.itemCount },
      `PDF do orçamento gerado com ${pdf.itemCount} ambiente${pdf.itemCount === 1 ? "" : "s"}`
    );
  })
);

const dayToDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const D2 = (n: number) => new Prisma.Decimal(n.toFixed(2));

type Tx = Prisma.TransactionClient;
type FinanceResult = { created: number; receivable: number; replacedOpportunityEntry: boolean; skipped?: string };

/**
 * Aceite do cliente: gera parcelas, taxas e comissões no financeiro. Uma vez
 * por orçamento. O recebível único criado quando a oportunidade foi ganha é
 * trocado pelas parcelas se ainda não teve pagamento.
 */
async function generateFinance(tx: Tx, q: ReturnType<typeof serializeQuote> & { organizationId: string }, userId: string, adjust?: { adjustments: FinanceAdjustment[]; expected?: number; commissionsChanged?: boolean }): Promise<FinanceResult> {
  if (await tx.financeTransaction.findFirst({ where: { originQuoteId: q.id }, select: { id: true } })) {
    return { created: 0, receivable: 0, replacedOpportunityEntry: false, skipped: "o financeiro deste orçamento já foi gerado" };
  }
  let replaced = false;
  if (q.opportunity) {
    const oppEntries = await tx.financeTransaction.findMany({
      where: { originOpportunityId: q.opportunity.id, originQuoteId: null, type: "RECEITA" },
      select: { id: true, status: true, paidAmount: true },
    });
    if (oppEntries.some((e) => e.status === "PAGO" || Number(e.paidAmount) > 0)) {
      return { created: 0, receivable: 0, replacedOpportunityEntry: false, skipped: "a oportunidade já tem recebível com pagamento registrado — ajuste no financeiro" };
    }
    if (oppEntries.length) {
      await tx.financeTransaction.deleteMany({ where: { id: { in: oppEntries.map((e) => e.id) } } });
      replaced = true;
    }
  }
  let plan = planFinance(q, todayDay());
  if (adjust) {
    try {
      if (adjust.commissionsChanged) {
        // comissões acertadas na janela: os ajustes valem para parcelas e taxas (as
        // linhas antes das comissões) e as comissões são refeitas sobre as parcelas,
        // já com as datas novas
        const head = plan.filter((e) => e.commission === undefined);
        const adjusted = applyAdjustments(head, adjust.adjustments, todayDay(), adjust.expected);
        const receivables = adjusted.map((e, index) => ({ amount: e.amount, dueDay: e.dueDay, index, type: e.type })).filter((x) => x.type === "RECEITA");
        plan = [...adjusted, ...planCommissions(q.commissions, receivables, `Orçamento ${q.number}${q.version > 1 ? ` v${q.version}` : ""}`, todayDay())];
      } else plan = applyAdjustments(plan, adjust.adjustments, todayDay(), adjust.expected);
    } catch (e) {
      if (e instanceof FinanceAdjustError) throw new BadRequestError(e.message);
      throw e;
    }
  }
  const group = plan.filter((e) => e.installmentTotal).length ? crypto.randomUUID() : null;
  await tx.financeTransaction.createMany({
    data: plan.map((e) => ({
      organizationId: q.organizationId,
      type: e.type,
      category: e.category,
      amount: D2(e.amount),
      date: dayToDate(todayDay()),
      dueDate: dayToDate(e.dueDay),
      description: e.description,
      status: "PENDENTE" as const,
      method: e.method,
      installmentGroup: e.installmentTotal ? group : null,
      installmentNumber: e.installmentNumber,
      installmentTotal: e.installmentTotal,
      originQuoteId: q.id,
      referrerId: e.referrerId ?? null,
      payeeUserId: e.payeeUserId ?? null,
      originOpportunityId: q.opportunity?.id ?? null,
      clientId: q.client.id,
      projectId: q.project?.id ?? null,
      purchaseRef: `${q.number}${q.version > 1 ? ` v${q.version}` : ""}`,
      createdById: userId,
    })),
  });
  const receivable = plan.filter((e) => e.type === "RECEITA" && e.category === CATEGORY_SALE).reduce((s, e) => s + e.amount, 0);
  return { created: plan.length, receivable: Math.round(receivable * 100) / 100, replacedOpportunityEntry: replaced };
}

/** Desfaz o aceite: some com o que foi gerado, desde que nada tenha sido pago. */
async function removeFinance(tx: Tx, quoteId: string) {
  const rows = await tx.financeTransaction.findMany({ where: { originQuoteId: quoteId }, select: { id: true, status: true, paidAmount: true } });
  if (rows.some((r) => r.status === "PAGO" || Number(r.paidAmount) > 0)) {
    throw new BadRequestError("Há parcela com pagamento registrado no financeiro — estorne lá antes de desfazer o aceite");
  }
  await tx.financeTransaction.deleteMany({ where: { originQuoteId: quoteId } });
  return rows.length;
}

// PATCH /api/commercial/quotes/:id/status { status, generateFinance? }
router.patch(
  "/:id/status",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const { status, generateFinance: wantsFinance, reason, financeAdjustments, financeRows, commissions, lostReasonCode } = z
      .object({
        status: z.enum(["DRAFT", "SENT", "NEGOTIATION", "APPROVED", "REJECTED", "CANCELLED"]),
        generateFinance: z.boolean().default(true),
        // ajustes da janela de aceite: vencimentos e valor das comissões
        financeAdjustments: z.array(z.object({ index: z.number().int().min(0).max(500), dueDay: z.string().max(10).optional(), amount: z.number().min(0).max(100_000_000).optional() })).max(500).optional(),
        financeRows: z.number().int().min(0).max(500).optional(),
        // comissões acertadas na janela de aceite (o preço não muda)
        commissions: commissionsSchema.optional(),
        reason: z.string().trim().max(500).optional().nullable(),
        // cliente recusou: o motivo é obrigatório (vira métrica)
        lostReasonCode: z.enum(["PRECO", "PRAZO", "CONCORRENCIA", "SEM_RESPOSTA", "DESISTIU", "ESCOPO", "OUTRO"]).optional().nullable(),
      })
      .parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (status === "SENT" || status === "APPROVED") assertReleased(cur);
    const accepting = status === "APPROVED" && cur.status !== "APPROVED";
    const leaving = cur.status === "APPROVED" && status !== "APPROVED";
    // O comercial registra o aceite; desfazer, mudar comissão ou pular o financeiro é só do perfil de liberação.
    const blocked = acceptBlock(req.user!.permissions, {
      leaving,
      accepting,
      changesCommissions: commissions !== undefined || Boolean(financeAdjustments?.some((a) => a.amount !== undefined)),
      skipsFinance: !wantsFinance,
    });
    if (blocked) throw new ForbiddenError(blocked);
    if (leaving && status === "CANCELLED" && !reason) throw new BadRequestError("Diga o motivo do cancelamento do contrato");
    const rejecting = status === "REJECTED" && cur.status !== "REJECTED";
    if (rejecting && !lostReasonCode) throw new BadRequestError("Escolha o motivo de o cliente não querer o orçamento");
    if (rejecting && lostReasonCode === "OUTRO" && !reason) throw new BadRequestError("Motivo \"Outro\": escreva qual foi");
    const fixing = accepting && commissions !== undefined;
    if (fixing) await checkRefs(req.user!.organizationId, { clientId: cur.clientId, commissions });
    const data: Prisma.CommercialQuoteUpdateInput = { status, ...(fixing ? commissionUpdate(cur, commissions).data : {}) };
    if (status === "SENT" && !cur.sentAt) data.sentAt = new Date();
    if (accepting) {
      data.approvedAt = new Date();
      data.competenceDate = new Date();
      data.cancelledAt = null;
      data.cancelReason = null;
    }
    if (rejecting) {
      data.rejectedAt = new Date();
      data.lostReasonCode = lostReasonCode;
      data.lostReason = reason || null;
    } else if (status !== "REJECTED") {
      data.rejectedAt = null;
      data.lostReasonCode = null;
      data.lostReason = null;
    }
    if (status === "CANCELLED") {
      data.cancelledAt = new Date();
      data.cancelReason = reason || null;
    }
    let finance: FinanceResult | null = null;
    let removed = 0;
    let superseded: string[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      if (leaving) removed = await removeFinance(tx, cur.id);
      // venda cancelada ou recusada: o contrato que ninguém assinou sai do portal e deixa de pedir assinatura
      if (leaving && (status === "CANCELLED" || status === "REJECTED")) {
        await hideUnsignedContracts(tx, cur.organizationId, cur.id);
      }
      // Alteração de contrato = nova versão aceita: a versão aceita anterior sai de cena
      if (accepting && cur.kind === "PADRAO") {
        const older = await tx.commercialQuote.findMany({
          where: { organizationId: cur.organizationId, number: cur.number, kind: "PADRAO", status: "APPROVED", id: { not: cur.id } },
          select: { id: true, version: true },
        });
        // trocar a versão aceita cancela uma venda fechada: só o perfil de liberação
        const replaceBlocked = acceptBlock(req.user!.permissions, { accepting, replacesAccepted: older.length > 0 });
        if (replaceBlocked) throw new ForbiddenError(replaceBlocked);
        for (const o of older) {
          removed += await removeFinance(tx, o.id);
          // o contrato da versão antiga, com os valores que não valem mais, também sai do portal
          await hideUnsignedContracts(tx, cur.organizationId, o.id);
          await tx.commercialQuote.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: `Substituída pela versão ${cur.version}` } });
        }
        superseded = older.map((o) => `v${o.version}`);
      }
      if (fixing) await tx.commercialQuoteCommission.deleteMany({ where: { quoteId: cur.id } });
      const q = await tx.commercialQuote.update({ where: { id: cur.id }, data, include: quoteInclude });
      if (accepting) {
        // Venda futura: o projeto fica segurado até a nova medição e a liberação.
        if (cur.futureSale && cur.projectId) {
          await tx.project.update({ where: { id: cur.projectId }, data: { futureSale: true, futureReleaseDate: cur.futureReleaseDate, futureReleasedAt: null } });
        }
        // Cliente aceitou: a oportunidade passa a valer o total fechado.
        if (cur.opportunityId) await tx.commercialOpportunity.update({ where: { id: cur.opportunityId }, data: { estimatedValue: cur.total } });
        if (wantsFinance) finance = await generateFinance(tx, { ...serializeQuote(q), organizationId: cur.organizationId }, req.user!.id, fixing || financeAdjustments?.length ? { adjustments: (financeAdjustments ?? []) as FinanceAdjustment[], expected: financeRows, commissionsChanged: fixing } : undefined);
      }
      return q;
    });
    await audit(req.user!.id, "QUOTE_STATUS_CHANGED", cur.id, { from: cur.status, to: status, finance, removed, superseded, reason });
    const f = finance as FinanceResult | null;
    const message = f
      ? f.skipped
        ? `Aceite registrado; financeiro não gerado: ${f.skipped}`
        : `Aceite registrado — ${f.created} lançamento(s) no financeiro (${brl(f.receivable)} a receber)${f.replacedOpportunityEntry ? ", no lugar do recebível único da oportunidade" : ""}${superseded.length ? `; ${superseded.join(", ")} substituída(s)` : ""}`
      : removed
        ? `Situação atualizada — ${removed} lançamento(s) do aceite removidos do financeiro`
        : "Situação do orçamento atualizada";
    return ok(res, { ...serializeQuote(updated), finance: f }, message);
  })
);

// POST /api/commercial/quotes/:id/competence { date } — transfere o mês da venda (comissões/DRE)
router.post(
  "/:id/competence",
  requirePermission("commercial.manage"),
  asyncHandler(async (req, res) => {
    const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD") }).parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (cur.status !== "APPROVED") throw new BadRequestError("Só contrato aceito tem competência");
    const when = new Date(`${date}T12:00:00.000Z`);
    // comissão por faixa: mês já apurado não ganha nem perde contrato por fora
    const settled = await settledQuote(cur.id);
    if (settled) throw new BadRequestError(`Este contrato está na comissão consolidada de ${settled.settlement.user.name} (${settled.settlement.month.slice(5)}/${settled.settlement.month.slice(0, 4)}) — reabra a apuração antes de transferir`);
    const closed = await closedMonthFor(cur.organizationId, date.slice(0, 7), cur.commissions.map((c) => c.userId).filter((x): x is string => Boolean(x)));
    if (closed) throw new BadRequestError(`A comissão de ${closed.user.name} em ${date.slice(5, 7)}/${date.slice(0, 4)} já foi consolidada — reabra a apuração antes de transferir para esse mês`);
    const [, moved] = await prisma.$transaction([
      prisma.commercialQuote.update({ where: { id: cur.id }, data: { competenceDate: when } }),
      // competência (date) dos lançamentos do contrato; o vencimento não muda
      prisma.financeTransaction.updateMany({ where: { originQuoteId: cur.id }, data: { date: when } }),
    ]);
    await audit(req.user!.id, "QUOTE_COMPETENCE_TRANSFERRED", cur.id, { from: cur.competenceDate ?? cur.approvedAt, to: date });
    return ok(res, { competenceDate: when, moved: moved.count }, `Venda transferida para ${date.split("-").reverse().join("/")} — ${moved.count} lançamento(s) na nova competência`);
  })
);

/**
 * Novas comissões sobre o total já fechado: o preço não muda, mudam o resultado
 * e a pontuação. Devolve a lista com os valores e o que gravar no orçamento
 * (as comissões antigas são apagadas antes).
 */
function commissionUpdate(cur: Awaited<ReturnType<typeof findQuote>>, commissions: z.infer<typeof commissionsSchema>) {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  // a base gravada no orçamento (sem os itens especiais); orçamento antigo, sem ela, usa o total
  const base = Number(cur.commissionBase ?? cur.total);
  const list = commissions
    .filter((c) => c.percent > 0)
    .map((c) => ({ userId: c.userId || null, referrerId: c.referrerId || null, name: c.name, role: c.role, percent: r2(c.percent), amount: r2((base * c.percent) / 100) }));
  const delta = r2(cur.commissions.reduce((s, c) => s + Number(c.amount), 0)) - r2(list.reduce((s, c) => s + c.amount, 0));
  const costTotal = Number(cur.costTotal);
  const data = {
    commissionPercent: r2(list.reduce((s, c) => s + c.percent, 0)),
    result: r2(Number(cur.result) + delta),
    score: cur.score != null && costTotal > 0 ? Math.round((Number(cur.score) + delta / costTotal) * 10000) / 10000 : cur.score,
    commissions: { create: list },
  };
  return { list, data };
}

/**
 * PUT /api/commercial/quotes/:id/commissions { commissions } — acerta quem recebe
 * comissão e o % de orçamento enviado ou contrato aceito. O preço do cliente não
 * muda: o que muda é o resultado da loja e, no contrato aceito, as comissões a
 * pagar no financeiro (recalculadas sobre os recebíveis que já estão lá).
 */
router.put(
  "/:id/commissions",
  requirePermission("commercial.manage"),
  asyncHandler(async (req, res) => {
    const { commissions } = z.object({ commissions: commissionsSchema }).parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (EDITABLE.includes(cur.status)) throw new BadRequestError("Orçamento em rascunho ou negociação: ajuste a comissão editando o orçamento");
    if (!["SENT", "VIEWED", "APPROVED"].includes(cur.status)) throw new BadRequestError("Orçamento recusado ou cancelado não tem comissão a acertar");
    const settled = await settledQuote(cur.id);
    if (settled) throw new BadRequestError(`A comissão deste contrato já foi consolidada na apuração de ${settled.settlement.user.name} (${settled.settlement.month.slice(5)}/${settled.settlement.month.slice(0, 4)}) — use um ajuste na apuração ou reabra-a`);
    await checkRefs(req.user!.organizationId, { clientId: cur.clientId, commissions });
    const { list, data } = commissionUpdate(cur, commissions);
    const updated = await prisma.$transaction(async (tx) => {
      let finance = 0;
      if (cur.status === "APPROVED") {
        const rows = await tx.financeTransaction.findMany({ where: { originQuoteId: cur.id }, orderBy: { dueDate: "asc" } });
        const paid = rows.filter((r) => (r.category === CATEGORY_COMMISSION || r.category === CATEGORY_TECHNICAL_RESERVE) && (r.status === "PAGO" || Number(r.paidAmount) > 0));
        if (paid.length) throw new BadRequestError("Já há comissão paga deste contrato — acerte o restante no financeiro");
        if (rows.length) {
          const old = rows.filter((r) => r.category === CATEGORY_COMMISSION || r.category === CATEGORY_TECHNICAL_RESERVE);
          const sale = rows.filter((r) => r.type === "RECEITA" && r.category === CATEGORY_SALE).map((r) => ({ amount: Number(r.amount), dueDay: r.dueDate!.toISOString().slice(0, 10) }));
          const ref = `Orçamento ${cur.number}${cur.version > 1 ? ` v${cur.version}` : ""}`;
          const plan = planCommissions(list, sale, ref, todayDay());
          const base = rows[0];
          await tx.financeTransaction.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
          await tx.financeTransaction.createMany({
            data: plan.map((e) => ({
              organizationId: cur.organizationId,
              type: e.type,
              category: e.category,
              amount: D2(e.amount),
              date: base.date,
              dueDate: dayToDate(e.dueDay),
              description: e.description,
              status: "PENDENTE" as const,
              method: e.method,
              originQuoteId: cur.id,
              referrerId: e.referrerId ?? null,
              payeeUserId: e.payeeUserId ?? null,
              originOpportunityId: base.originOpportunityId,
              clientId: base.clientId,
              projectId: base.projectId,
              purchaseRef: base.purchaseRef,
              createdById: req.user!.id,
            })),
          });
          finance = plan.length;
        }
      }
      await tx.commercialQuoteCommission.deleteMany({ where: { quoteId: cur.id } });
      const q = await tx.commercialQuote.update({ where: { id: cur.id }, data, include: quoteInclude });
      return { q, finance };
    });
    await audit(req.user!.id, "QUOTE_COMMISSIONS_ADJUSTED", cur.id, { before: cur.commissions.map((c) => ({ name: c.name, role: c.role, percent: Number(c.percent) })), after: list, finance: updated.finance });
    return ok(res, serializeQuote(updated.q), updated.finance ? `Comissões acertadas — ${updated.finance} lançamento(s) de comissão no financeiro` : "Comissões acertadas");
  })
);

/**
 * PATCH /api/commercial/quotes/:id/seller { sellerId } — troca o vendedor de um
 * contrato aceito. Muda o nome impresso no contrato (o PDF passa a ler o
 * vendedor atual), o responsável da venda e quem recebe a comissão em aberto.
 * Comissão já paga fica como está e gera aviso.
 */
router.patch(
  "/:id/seller",
  requirePermission("commercial.manage"),
  asyncHandler(async (req, res) => {
    const { sellerId } = z.object({ sellerId: z.string().min(1) }).parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (cur.status !== "APPROVED") throw new BadRequestError("Só contrato aceito pode trocar de vendedor");
    if (sellerId === cur.sellerId) throw new BadRequestError("Este já é o vendedor da venda");
    const seller = await prisma.user.findFirst({ where: { id: sellerId, organizationId: cur.organizationId, status: "ACTIVE" }, select: { id: true, name: true } });
    if (!seller) throw new BadRequestError("Vendedor inválido");
    const settled = await settledQuote(cur.id);
    if (settled) throw new BadRequestError(`A comissão deste contrato já foi consolidada na apuração de ${settled.settlement.user.name} (${settled.settlement.month.slice(5)}/${settled.settlement.month.slice(0, 4)}) — reabra a apuração antes de trocar o vendedor`);

    const oldName = cur.commissions.find((c) => c.role === "VENDEDOR")?.name ?? cur.seller?.name ?? "";
    const oldSellerId = cur.sellerId;
    const rows = await prisma.financeTransaction.findMany({ where: { originQuoteId: cur.id }, orderBy: { dueDate: "asc" } });
    const paid = rows.filter((r) => r.category === CATEGORY_COMMISSION && (r.status === "PAGO" || Number(r.paidAmount) > 0));
    const open = rows.filter((r) => r.category === CATEGORY_COMMISSION && !paid.includes(r) && (r.payeeUserId === oldSellerId || (oldName && (r.description ?? "").includes(oldName))));

    const updated = await prisma.$transaction(async (tx) => {
      const q = await tx.commercialQuote.update({ where: { id: cur.id }, data: { sellerId: seller.id }, include: quoteInclude });
      const sellerCommission = await tx.commercialQuoteCommission.findFirst({ where: { quoteId: cur.id, role: "VENDEDOR" }, select: { id: true } });
      if (sellerCommission) await tx.commercialQuoteCommission.update({ where: { id: sellerCommission.id }, data: { userId: seller.id, name: seller.name } });
      for (const r of open) {
        await tx.financeTransaction.update({
          where: { id: r.id },
          data: { payeeUserId: seller.id, description: oldName ? (r.description ?? "").replaceAll(oldName, seller.name) : r.description },
        });
      }
      return q;
    });

    if (paid.length) await notifyUser(seller.id, "Comissão já paga na troca de vendedor", `${cur.number}: ${paid.length} lançamento(s) de comissão já pagos ficaram com o vendedor anterior e precisam de acerto no financeiro.`, LINK.quote(cur.id));
    await notifyUser(seller.id, "Você passou a ser o vendedor da venda", `${cur.number} — ${cur.client?.name ?? ""} agora é sua venda.`, LINK.quote(cur.id));
    await audit(req.user!.id, "QUOTE_SELLER_CHANGED", cur.id, { from: { sellerId: oldSellerId, name: oldName }, to: { sellerId: seller.id, name: seller.name }, paidKept: paid.length, financeUpdated: open.length });
    return ok(res, serializeQuote(updated), paid.length ? `Vendedor trocado. ${paid.length} comissão(ões) já paga(s) ficou(aram) com o anterior — acerte no financeiro.` : "Vendedor trocado");
  })
);

/**
 * POST /api/commercial/quotes/:id/repayment { parts, dryRun? } — contrato aceito:
 * o saldo que ainda não foi pago passa a ser pago nas formas novas (uma ou
 * mais: PIX, boleto, cartão, financeira). Parcela paga fica; as em aberto,
 * com as taxas, saem; as comissões em aberto continuam com o mesmo valor,
 * redistribuídas sobre os recebíveis novos. Com dryRun, só mostra.
 * Depois, gerar o contrato de novo sai como revisão (377-1) com as parcelas novas.
 */
// GET /api/commercial/quotes/:id/repayment — o que já foi recebido, o saldo em aberto e as parcelas em aberto hoje
router.get(
  "/:id/repayment",
  requirePermission("commercial.read"),
  asyncHandler(async (req, res) => {
    const cur = await findQuote(req, req.params.id);
    const rows = await prisma.financeTransaction.findMany({
      where: { originQuoteId: cur.id, type: "RECEITA", category: CATEGORY_SALE },
      select: { id: true, amount: true, status: true, paidAmount: true, dueDate: true, description: true },
      orderBy: { dueDate: "asc" },
    });
    const locked = (r: (typeof rows)[number]) => r.status === "PAGO" || Number(r.paidAmount) > 0;
    const paidBefore = Math.round(rows.filter(locked).reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;
    return ok(res, {
      hasFinance: rows.length > 0,
      total: Number(cur.total),
      paidBefore,
      remaining: Math.round((Number(cur.total) - paidBefore) * 100) / 100,
      rows: rows.map((r) => ({ id: r.id, amount: Number(r.amount), dueDate: r.dueDate, description: r.description, locked: locked(r) })),
    });
  })
);

router.post(
  "/:id/repayment",
  requirePermission("commercial.manage"),
  asyncHandler(async (req, res) => {
    const input = z.object({ parts: partsSchema.min(1, "Inclua pelo menos uma forma de pagamento"), dryRun: z.boolean().optional() }).parse(req.body);
    const cur = await findQuote(req, req.params.id);
    if (cur.status !== "APPROVED") throw new BadRequestError("Só contrato aceito tem parcelas para refazer; no orçamento em aberto, mude a forma de pagamento editando o orçamento");
    const config = await loadPricing();
    const today = todayDay();
    const ref = `Orçamento ${cur.number}${cur.version > 1 ? ` v${cur.version}` : ""}`;
    const rows = await prisma.financeTransaction.findMany({
      where: { originQuoteId: cur.id },
      select: { id: true, type: true, category: true, amount: true, status: true, paidAmount: true, description: true, method: true, payeeUserId: true, referrerId: true, date: true, originOpportunityId: true, clientId: true, projectId: true, purchaseRef: true },
      orderBy: { dueDate: "asc" },
    });
    let plan: ReturnType<typeof planRepayment>;
    let parts: ReturnType<typeof resolveParts>;
    try {
      parts = resolveParts(input.parts, config.financingPlans);
      plan = planRepayment({ total: Number(cur.total), rows: rows.map((r) => ({ ...r, amount: Number(r.amount), paidAmount: Number(r.paidAmount) })), parts, ref, today });
    } catch (e) {
      if (e instanceof PaymentPartsError) throw new BadRequestError(e.message);
      throw e;
    }
    const summary = { paidBefore: plan.paidBefore, remaining: plan.remaining, removed: plan.removed, create: plan.create, financingFee: plan.financingFee, text: partsText(parts, brl, plan.paidBefore) };
    if (input.dryRun) return ok(res, summary);

    // a taxa muda o que sobra para a loja: resultado e pontuação andam junto
    const delta = Math.round((Number(cur.financingFee) - plan.financingFee) * 100) / 100;
    const cost = Number(cur.costTotal);
    const base = rows[0];
    const updated = await prisma.$transaction(async (tx) => {
      await tx.financeTransaction.deleteMany({ where: { id: { in: plan.removeIds } } });
      const group = plan.create.some((e) => e.installmentTotal) ? crypto.randomUUID() : null;
      await tx.financeTransaction.createMany({
        data: plan.create.map((e) => ({
          organizationId: cur.organizationId,
          type: e.type,
          category: e.category,
          amount: D2(e.amount),
          date: base.date,
          dueDate: dayToDate(e.dueDay),
          description: e.description,
          status: "PENDENTE" as const,
          method: e.method,
          installmentGroup: e.installmentTotal ? group : null,
          installmentNumber: e.installmentNumber,
          installmentTotal: e.installmentTotal,
          originQuoteId: cur.id,
          referrerId: e.referrerId ?? null,
          payeeUserId: e.payeeUserId ?? null,
          originOpportunityId: base.originOpportunityId,
          clientId: base.clientId,
          projectId: base.projectId,
          purchaseRef: base.purchaseRef,
          createdById: req.user!.id,
        })),
      });
      return tx.commercialQuote.update({
        where: { id: cur.id },
        data: {
          paymentParts: { parts, paidBefore: plan.paidBefore } as Prisma.InputJsonValue,
          paymentMethod: parts[0].method,
          installments: parts[0].installments,
          downPayment: D2(0),
          financingPlanId: null,
          financingPlanName: null,
          financingFeePercent: D2(0),
          financingFee: D2(plan.financingFee),
          netRevenue: D2(Number(cur.netRevenue) + delta),
          result: D2(Number(cur.result) + delta),
          score: cur.score != null && cost > 0 ? new Prisma.Decimal((Number(cur.score) + delta / cost).toFixed(4)) : cur.score,
          // o texto livre antigo descreveria o pagamento antigo: o PDF passa a sair das formas novas
          paymentTerms: null,
        },
        include: quoteInclude,
      });
    });
    await audit(req.user!.id, "QUOTE_REPAYMENT", cur.id, { before: { method: cur.paymentMethod, installments: cur.installments, terms: cur.paymentTerms }, after: summary.text, paidBefore: plan.paidBefore, removed: plan.removed, created: plan.create.length });
    return ok(res, serializeQuote(updated), `Pagamento refeito: ${plan.removed.receivables} parcela(s) em aberto trocada(s) por ${plan.create.filter((e) => e.type === "RECEITA").length}. Gere o contrato de novo para sair com as parcelas novas.`);
  })
);

// DELETE /api/commercial/quotes/:id — só rascunho
router.delete(
  "/:id",
  requirePermission("commercial.quotes.manage"),
  asyncHandler(async (req, res) => {
    const cur = await findQuote(req, req.params.id);
    if (cur.status !== "DRAFT") throw new BadRequestError("Só rascunho pode ser excluído; os demais se cancelam");
    await prisma.commercialQuote.delete({ where: { id: cur.id } });
    await audit(req.user!.id, "QUOTE_DELETED", cur.id, { number: cur.number, version: cur.version });
    return ok(res, { deleted: true }, "Rascunho excluído");
  })
);

export default router;

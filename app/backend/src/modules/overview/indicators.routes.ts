/**
 * Indicadores da empresa: /api/overview/indicators
 *
 *   GET /?period=MES|ANO&year=&month=                    vendas, orçamentos, financeiro e operação
 *   GET /financial-report.pdf?period=MES|ANO&year=&month= relatório financeiro do período
 */
import { Router } from "express";
import { z } from "zod";
import { requirePermission } from "../../middlewares/rbac";
import { prisma } from "../../prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { ok } from "../../utils/response";
import { buildDre } from "../finance/dre.service";
import { financialReportPdf } from "./financial-report.pdf";
import { countIn, financeSummary, periodRange, quotesSummary, salesSummary, type FinanceRow, type Period } from "./indicators.rules";

const router = Router();
const num = (v: unknown) => (v == null ? 0 : Number(v));
const storeToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });

const query = z.object({
  period: z.enum(["MES", "ANO"]).default("MES"),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

function parsePeriod(q: unknown) {
  const input = query.parse(q);
  const [y, m] = storeToday().split("-").map(Number);
  const year = input.year ?? y;
  const month = input.month ?? m;
  return { period: input.period as Period, year, month, range: periodRange(input.period, year, month) };
}

/** Contratos fechados no intervalo (data de competência; sem ela, a do aceite), com o consultor. */
async function contracts(organizationId: string, from: Date, to: Date) {
  const rows = await prisma.commercialQuote.findMany({
    where: { organizationId, status: "APPROVED", OR: [{ competenceDate: { gte: from, lt: to } }, { competenceDate: null, approvedAt: { gte: from, lt: to } }] },
    select: { total: true, competenceDate: true, approvedAt: true, seller: { select: { name: true } } },
  });
  return rows.map((q) => ({ total: num(q.total), day: q.competenceDate ?? q.approvedAt ?? new Date(), seller: q.seller.name }));
}

async function financeRows(organizationId: string, from: Date, to: Date): Promise<FinanceRow[]> {
  const rows = await prisma.financeTransaction.findMany({
    where: {
      organizationId,
      status: { not: "CANCELADO" },
      // o período (por lançamento ou pagamento) e tudo o que ainda está em aberto
      OR: [{ date: { gte: from, lt: to } }, { paidAt: { gte: from, lt: to } }, { status: { in: ["PENDENTE", "PARCIAL"] } }],
    },
    select: { type: true, category: true, amount: true, paidAmount: true, status: true, date: true, dueDate: true, paidAt: true },
  });
  return rows.map((t) => ({ ...t, amount: num(t.amount), paidAmount: num(t.paidAmount) }));
}

async function load(organizationId: string, p: ReturnType<typeof parsePeriod>) {
  const { from, to, prevFrom, prevTo, months } = p.range;
  const now = new Date();
  const today = storeToday();
  const [current, previous, quotes, fin, prevFin, opps, tickets, visits] = await Promise.all([
    contracts(organizationId, from, to),
    contracts(organizationId, prevFrom, prevTo),
    prisma.commercialQuote.findMany({
      where: {
        organizationId,
        OR: [{ createdAt: { gte: from, lt: to } }, { sentAt: { gte: from, lt: to } }, { approvedAt: { gte: from, lt: to } }, { updatedAt: { gte: from, lt: to } }, { rejectedAt: { gte: from, lt: to } }, { status: { in: ["SENT", "VIEWED", "NEGOTIATION"] } }],
      },
      select: { status: true, total: true, createdAt: true, sentAt: true, approvedAt: true, updatedAt: true, rejectedAt: true, lostReasonCode: true, seller: { select: { name: true } } },
    }),
    financeRows(organizationId, from, to),
    financeRows(organizationId, prevFrom, prevTo),
    prisma.commercialOpportunity.findMany({
      where: { organizationId, OR: [{ createdAt: { gte: from, lt: to } }, { wonAt: { gte: from, lt: to } }, { status: "LOST", updatedAt: { gte: from, lt: to } }] },
      select: { status: true, createdAt: true, wonAt: true, updatedAt: true },
    }),
    prisma.assistanceTicket.findMany({
      where: { organizationId, status: { not: "CANCELLED" }, OR: [{ createdAt: { gte: from, lt: to } }, { resolvedAt: { gte: from, lt: to } }, { status: { notIn: ["RESOLVED", "CANCELLED"] } }] },
      select: { status: true, createdAt: true, resolvedAt: true },
    }),
    prisma.measurementVisit.findMany({ where: { organizationId, status: "DONE", doneAt: { gte: from, lt: to } }, select: { doneAt: true } }),
  ]);
  return {
    period: p.period,
    year: p.year,
    month: p.month,
    label: p.range.label,
    prevLabel: p.range.prevLabel,
    today,
    sales: salesSummary(current, previous, months),
    quotes: quotesSummary(quotes.map((q) => ({ ...q, total: num(q.total), seller: q.seller.name })), from, to, now),
    finance: financeSummary(fin, from, to, today, months),
    prevFinance: financeSummary(prevFin, prevFrom, prevTo, today, months),
    operation: {
      newOpportunities: countIn(opps, (o) => o.createdAt, from, to),
      wonOpportunities: countIn(opps, (o) => o.wonAt, from, to),
      lostOpportunities: opps.filter((o) => o.status === "LOST" && o.updatedAt >= from && o.updatedAt < to).length,
      measurementsDone: visits.length,
      assistancesOpened: countIn(tickets, (t) => t.createdAt, from, to),
      assistancesResolved: countIn(tickets, (t) => t.resolvedAt, from, to),
      assistancesOpenNow: tickets.filter((t) => t.status !== "RESOLVED").length,
    },
  };
}

router.get(
  "/",
  requirePermission("finance.read"),
  asyncHandler(async (req, res) => ok(res, await load(req.user!.organizationId, parsePeriod(req.query))))
);

router.get(
  "/financial-report.pdf",
  requirePermission("finance.read"),
  asyncHandler(async (req, res) => {
    const organizationId = req.user!.organizationId;
    const p = parsePeriod(req.query);
    const [data, accrual, mappings] = await Promise.all([
      load(organizationId, p),
      prisma.financeTransaction.findMany({
        where: { organizationId, status: { not: "CANCELADO" }, date: { gte: p.range.from, lt: p.range.to } },
        select: { type: true, category: true, amount: true, status: true, originAssistanceId: true },
      }),
      prisma.dreCategoryMapping.findMany({ where: { organizationId }, select: { category: true, dreLine: true } }),
    ]);
    const dre = buildDre(accrual, Object.fromEntries(mappings.map((m) => [m.category, m.dreLine])));
    const pdf = await financialReportPdf({
      label: data.label,
      prevLabel: data.prevLabel,
      issuedAt: data.today.split("-").reverse().join("/"),
      finance: data.finance,
      prevFinance: data.prevFinance,
      sales: data.sales,
      dre: dre.lines.map((l) => ({ label: l.label, value: l.value, kind: l.kind })),
      annual: p.period === "ANO",
    });
    const file = p.period === "ANO" ? `relatorio-financeiro-${p.year}` : `relatorio-financeiro-${p.year}-${String(p.month).padStart(2, "0")}`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${file}.pdf"`);
    res.send(pdf);
  })
);

export default router;

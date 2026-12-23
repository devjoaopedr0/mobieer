/**
 * Custos da loja: /api/finance
 *
 *   GET  /crew-cost                 custo mensal da equipe de montagem (média de 8 semanas + salários)
 *   GET  /project-costs             vendido, recebido, despesas e diárias de cada obra
 *   GET  /boletos-to-issue          parcelas a receber no boleto que vencem em até 10 dias e ainda sem boleto
 *   POST /boletos/:id/issued        marca o boleto da parcela como emitido
 *   POST /old-debts/:id/agreement   faz o acordo de uma dívida antiga que não tinha
 */
import { randomUUID } from "node:crypto";
import { NotificationType, Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import { requirePermission } from "../../middlewares/rbac";
import { whereHasPermission } from "../../lib/user-roles";
import { prisma } from "../../prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { BadRequestError, NotFoundError } from "../../utils/ApiError";
import { ok } from "../../utils/response";
import { agreementPlan, boletosToIssue, crewMonthly, projectCosts } from "./costs.rules";
import { DEBT_KINDS, OLD_DEBT_CATEGORY, creditorOf, debtDescription, readDebt, type DebtKind } from "./open-balances.rules";
import { LINK } from "../notifications/links.rules";

const router = Router();
router.use(authenticate);

const storeDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
export const CREW_WEEKS = 8;

/** Custo mensal da equipe de montagem: autônomos pelas diárias das últimas semanas, contratados pelo salário. */
export async function crewCost(organizationId: string, now = new Date()) {
  const from = new Date(now.getTime() - CREW_WEEKS * 7 * 86400000);
  const [shifts, hired] = await Promise.all([
    prisma.contractorShift.findMany({
      where: { organizationId, checkInAt: { gte: from, lte: now }, contractor: { engagement: { not: "CONTRATADO" } } },
      select: { contractorId: true, checkInAt: true, dailyRate: true },
    }),
    prisma.contractor.findMany({ where: { organizationId, active: true, engagement: "CONTRATADO" }, select: { monthlySalary: true } }),
  ]);
  return crewMonthly(
    shifts.map((s) => ({ contractorId: s.contractorId, day: storeDay(s.checkInAt), dailyRate: num(s.dailyRate) })),
    hired.map((h) => num(h.monthlySalary)),
    CREW_WEEKS
  );
}

router.get(
  "/crew-cost",
  requirePermission("finance.read"),
  asyncHandler(async (req, res) => ok(res, await crewCost(req.user!.organizationId)))
);

// GET /api/finance/project-costs?status=ATIVAS|TODAS
router.get(
  "/project-costs",
  requirePermission("finance.read"),
  asyncHandler(async (req, res) => {
    const organizationId = req.user!.organizationId;
    const all = String(req.query.status ?? "ATIVAS") === "TODAS";
    const [quotes, txs, shifts] = await Promise.all([
      prisma.commercialQuote.findMany({ where: { organizationId, status: "APPROVED", projectId: { not: null } }, select: { projectId: true, total: true } }),
      prisma.financeTransaction.findMany({
        where: { organizationId, projectId: { not: null } },
        select: { projectId: true, type: true, category: true, amount: true, paidAmount: true, status: true },
      }),
      prisma.contractorShift.findMany({
        where: { organizationId, projectId: { not: null }, contractor: { engagement: { not: "CONTRATADO" } } },
        select: { projectId: true, contractorId: true, checkInAt: true, dailyRate: true },
      }),
    ]);
    const ids = [...new Set([...quotes, ...txs, ...shifts].map((x) => x.projectId!))];
    const projects = await prisma.project.findMany({
      where: { organizationId, id: { in: ids }, ...(all ? {} : { status: { notIn: ["CANCELLED"] } }) },
      select: { id: true, code: true, name: true, status: true, updatedAt: true, client: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
    });
    const rows = projects.map((p) => ({
      project: { id: p.id, code: p.code, name: p.name, status: p.status, client: p.client.name },
      ...projectCosts({
        sold: quotes.filter((q) => q.projectId === p.id).reduce((s, q) => s + num(q.total), 0),
        transactions: txs.filter((t) => t.projectId === p.id).map((t) => ({ type: t.type, category: t.category, amount: num(t.amount), paidAmount: num(t.paidAmount), status: t.status })),
        crewShifts: shifts.filter((s) => s.projectId === p.id).map((s) => ({ contractorId: s.contractorId, day: storeDay(s.checkInAt), dailyRate: num(s.dailyRate) })),
      }),
    }));
    return ok(res, rows);
  })
);

/** Parcelas a receber no boleto e quais já têm boleto emitido (registro "FINANCE_BOLETO_ISSUED"). */
async function boletoRows(organizationId: string) {
  const rows = await prisma.financeTransaction.findMany({
    where: { organizationId, type: "RECEITA", status: { in: ["PENDENTE", "PARCIAL"] }, method: { contains: "oleto", mode: "insensitive" }, dueDate: { not: null } },
    select: { id: true, method: true, dueDate: true, status: true, amount: true, paidAmount: true, description: true, client: { select: { name: true } }, project: { select: { code: true } } },
  });
  const issued = await prisma.auditLog.findMany({ where: { action: "FINANCE_BOLETO_ISSUED", entityId: { in: rows.map((r) => r.id) } }, select: { entityId: true } });
  return boletosToIssue(
    rows.map((r) => ({ ...r, dueDay: r.dueDate!.toISOString().slice(0, 10) })),
    new Set(issued.map((i) => i.entityId!)),
    storeDay(new Date())
  );
}

router.get(
  "/boletos-to-issue",
  requirePermission("finance.read"),
  asyncHandler(async (req, res) =>
    ok(
      res,
      (await boletoRows(req.user!.organizationId)).map((r) => ({
        id: r.id, dueDay: r.dueDay, amount: Math.round((num(r.amount) - num(r.paidAmount)) * 100) / 100, description: r.description, client: r.client?.name ?? null, project: r.project?.code ?? null,
      }))
    )
  )
);

router.post(
  "/boletos/:id/issued",
  requirePermission("finance.manage"),
  asyncHandler(async (req, res) => {
    const t = await prisma.financeTransaction.findFirst({ where: { id: req.params.id, organizationId: req.user!.organizationId, type: "RECEITA" }, select: { id: true, description: true } });
    if (!t) throw new NotFoundError("Parcela não encontrada");
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "FINANCE_BOLETO_ISSUED", entity: "FinanceTransaction", entityId: t.id, details: { description: t.description } } });
    return ok(res, { id: t.id }, "Boleto marcado como emitido");
  })
);

const BOLETO_TITLE = "Boleto a emitir";

/** Aviso diário ao financeiro: boletos a emitir (uma vez por parcela; o título marca o aviso já dado). */
export async function runBoletoReminders() {
  const orgs = await prisma.organization.findMany({ select: { id: true } });
  let avisos = 0;
  for (const o of orgs) {
    const rows = await boletoRows(o.id);
    if (!rows.length) continue;
    const people = await prisma.user.findMany({ where: { organizationId: o.id, status: "ACTIVE", ...whereHasPermission(["finance.manage"]) }, select: { id: true } });
    if (!people.length) continue;
    for (const r of rows) {
      const already = await prisma.notification.findFirst({ where: { entity: "FinanceTransaction", entityId: r.id, title: BOLETO_TITLE }, select: { id: true } });
      if (already) continue;
      const saldo = (num(r.amount) - num(r.paidAmount)).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      await prisma.notification.createMany({
        data: people.map((p) => ({
          userId: p.id,
          type: NotificationType.FINANCE_DUE,
          title: BOLETO_TITLE,
          message: `${r.client?.name ?? r.description ?? "Parcela"} · ${saldo} · vence ${r.dueDay.split("-").reverse().join("/")}`,
          entity: "FinanceTransaction",
          entityId: r.id,
          link: LINK.financeDoc(r.id),
        })),
      });
      avisos++;
    }
  }
  return { avisos };
}

// POST /api/finance/old-debts/:id/agreement { installments, firstDue } -> dívida sem acordo passa a ter acordo
router.post(
  "/old-debts/:id/agreement",
  requirePermission("finance.manage"),
  asyncHandler(async (req, res) => {
    const input = z.object({ installments: z.coerce.number().int().min(1).max(240), firstDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o vencimento da primeira parcela") }).parse(req.body);
    const t = await prisma.financeTransaction.findFirst({ where: { id: req.params.id, organizationId: req.user!.organizationId, type: "DESPESA", category: OLD_DEBT_CATEGORY } });
    if (!t) throw new NotFoundError("Dívida não encontrada");
    if (t.status === "PAGO" || t.status === "CANCELADO") throw new BadRequestError("Esta dívida não está em aberto");
    const debt = readDebt(t.description);
    if (debt.agreement) throw new BadRequestError("Esta dívida já tem acordo: os pagamentos seguem as parcelas");
    let a: ReturnType<typeof agreementPlan>;
    try {
      a = agreementPlan(num(t.amount), num(t.paidAmount), input.installments, input.firstDue);
    } catch (e) {
      throw new BadRequestError((e as Error).message);
    }
    const creditor = creditorOf(t.description);
    const kind = ((Object.entries(DEBT_KINDS).find(([, label]) => label === debt.kind)?.[0] ?? "OUTRO") as DebtKind);
    // o texto antigo sem as parcelas ("— parcela 1/1") volta como descrição do acordo
    const text = debt.text.replace(/\s*— parcela \d+\/\d+$/, "") || null;
    const base = debtDescription(creditor, kind, true, text);
    const group = a.plan.length > 1 ? randomUUID() : null;
    const total = a.plan.length;
    const installment = (p: (typeof a.plan)[number]) => ({
      amount: new Prisma.Decimal(p.amount.toFixed(2)),
      dueDate: new Date(`${p.dueDay}T00:00:00Z`),
      description: total > 1 ? `${base} — parcela ${p.number}/${total}` : base,
      status: "PENDENTE" as const,
      installmentGroup: group,
      installmentNumber: total > 1 ? p.number : null,
      installmentTotal: total > 1 ? total : null,
    });
    // Com pagamento: o lançamento antigo fica com o que foi pago (PAGO) e o acordo vira parcelas novas.
    // Sem pagamento: o próprio lançamento vira a 1ª parcela, para não perder anexos e histórico.
    const rest = a.keepPaid ? a.plan : a.plan.slice(1);
    await prisma.$transaction([
      a.keepPaid
        ? prisma.financeTransaction.update({ where: { id: t.id }, data: { amount: new Prisma.Decimal(a.keepPaid.toFixed(2)), status: "PAGO" } })
        : prisma.financeTransaction.update({ where: { id: t.id }, data: installment(a.plan[0]) }),
      prisma.financeTransaction.createMany({
        data: rest.map((p) => ({
          organizationId: t.organizationId,
          type: "DESPESA" as const,
          category: OLD_DEBT_CATEGORY,
          ...installment(p),
          date: t.date,
          method: t.method,
          supplierId: t.supplierId,
          createdById: req.user!.id,
        })),
      }),
      prisma.auditLog.create({ data: { userId: req.user!.id, action: "FINANCE_OLD_DEBT_AGREEMENT", entity: "FinanceTransaction", entityId: t.id, details: { creditor, remaining: a.remaining, installments: a.plan.length, firstDue: input.firstDue } } }),
    ]);
    return ok(res, { created: a.plan.length }, a.plan.length > 1 ? `Acordo feito em ${a.plan.length} parcelas` : "Acordo feito");
  })
);

export default router;

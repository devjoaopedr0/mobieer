/**
 * Alerta de vencimento dos documentos financeiros.
 *
 * Roda uma vez por dia (Vercel Cron → /api/cron/daily). Avisa quem precisa ver:
 * o responsável pelo documento e quem tem permissão de financeiro. É um resumo
 * por pessoa por dia, não um aviso por documento.
 *
 * O status em si NÃO é gravado aqui — "vencido" e "próximo do vencimento" são
 * derivados na leitura (documents.service.ts), então a tela está certa mesmo se
 * este job atrasar ou não rodar. O job só existe para avisar.
 */
import { whereHasPermission } from "../../lib/user-roles";
import { FinanceStatus, NotificationType } from "@prisma/client";
import { prisma } from "../../prisma";
import { sendAutomation } from "../../lib/automations";
import {
  DEFAULT_ALERT_DAYS,
  type ReceivableMilestone,
  daysUntilDue,
  localDay,
  milestoneNotifiesClient,
  normalizeAlertDays,
  receivableMilestone,
  remainingBalance,
} from "./documents.service";
import { type DueItem, dueSummaryText } from "./due-summary.rules";
import { LINK } from "../notifications/links.rules";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const DUE_SUMMARY_TITLE = "Vencimentos do dia";

export async function runFinanceDueAlerts(now = new Date()) {
  const setting = await prisma.setting.findUnique({ where: { key: "financeAlertDays" } });
  const defaultDays = normalizeAlertDays(setting?.value, DEFAULT_ALERT_DAYS);

  // só o que está em aberto e tem vencimento; a janela larga evita varrer a tabela toda
  const docs = await prisma.financeTransaction.findMany({
    where: {
      status: { in: [FinanceStatus.PENDENTE, FinanceStatus.PARCIAL] },
      dueDate: { not: null, lte: new Date(now.getTime() + 15 * 86400000) },
    },
    select: {
      organizationId: true, type: true, amount: true, paidAmount: true,
      dueDate: true, alertDays: true, responsibleId: true,
    },
  });

  const byOrg = new Map<string, { item: DueItem; responsibleId: string | null }[]>();
  let vencidos = 0;
  let aVencer = 0;
  for (const d of docs) {
    const days = daysUntilDue(d.dueDate!, now);
    if (days > normalizeAlertDays(d.alertDays, defaultDays)) continue;
    if (days < 0) vencidos++;
    else aVencer++;
    const item: DueItem = { days, receivable: d.type === "RECEITA", balance: remainingBalance(Number(d.amount), Number(d.paidAmount)) };
    byOrg.set(d.organizationId, [...(byOrg.get(d.organizationId) ?? []), { item, responsibleId: d.responsibleId }]);
  }

  let notificados = 0;
  for (const [organizationId, rows] of byOrg) {
    const financeiro = await prisma.user.findMany({
      where: { organizationId, status: "ACTIVE", ...whereHasPermission(["finance.documents.read", "finance.read"]) },
      select: { id: true },
    });
    const all = new Set(financeiro.map((u) => u.id));
    // quem cuida do financeiro vê tudo; o responsável de fora, só os documentos dele
    const people = new Set([...all, ...rows.flatMap((r) => (r.responsibleId ? [r.responsibleId] : []))]);
    // o job pode rodar de novo no mesmo dia sem duplicar
    const sent = await prisma.notification.findMany({
      where: { userId: { in: [...people] }, title: DUE_SUMMARY_TITLE, createdAt: { gte: new Date(`${localDay(now)}T00:00:00-03:00`) } },
      select: { userId: true },
    });
    const done = new Set(sent.map((n) => n.userId));
    const data = [...people]
      .filter((userId) => !done.has(userId))
      .map((userId) => {
        const items = rows.filter((r) => all.has(userId) || r.responsibleId === userId).map((r) => r.item);
        const overdue = items.some((i) => i.days < 0);
        return {
          userId,
          type: overdue ? NotificationType.FINANCE_OVERDUE : NotificationType.FINANCE_DUE,
          title: DUE_SUMMARY_TITLE,
          message: dueSummaryText(items),
          link: LINK.financeDocs(overdue ? "VENCIDO" : "A_VENCER"),
        };
      });
    if (data.length) await prisma.notification.createMany({ data });
    notificados += data.length;
  }

  return { inspecionados: docs.length, vencidos, aVencer, notificados };
}

// ---------------------------------------------------------------------------
// Contas a receber: lembretes ao cliente e ao financeiro
// ---------------------------------------------------------------------------

const MILESTONE_EVENT = {
  LEMBRETE_3: "PAYMENT_REMINDER",
  VENCE_HOJE: "PAYMENT_DUE_TODAY",
  VENCIDO: "PAYMENT_OVERDUE",
} as const;

const MILESTONE_TITLE: Record<ReceivableMilestone, string> = {
  LEMBRETE_7: "Recebimento em 7 dias",
  LEMBRETE_3: "Recebimento em 3 dias — cliente avisado",
  VENCE_HOJE: "Recebimento vence hoje",
  VENCIDO: "Recebimento em atraso",
};

/**
 * Parcelas a receber de cliente: segue a cadência de receivableMilestone.
 * Nada é cobrado automaticamente e nenhuma baixa é feita — o job só avisa.
 */
export async function runReceivableReminders(now = new Date()) {
  const docs = await prisma.financeTransaction.findMany({
    where: {
      type: "RECEITA",
      status: { in: [FinanceStatus.PENDENTE, FinanceStatus.PARCIAL] },
      clientId: { not: null },
      dueDate: { not: null, gte: new Date(now.getTime() - 6 * 86400000), lte: new Date(now.getTime() + 8 * 86400000) },
    },
    select: {
      id: true, organizationId: true, clientId: true, category: true, amount: true, paidAmount: true,
      dueDate: true, responsibleId: true, project: { select: { code: true } },
    },
  });

  let clientes = 0;
  let internos = 0;
  for (const d of docs) {
    const milestone = receivableMilestone(daysUntilDue(d.dueDate!, now));
    if (!milestone) continue;
    const saldo = remainingBalance(Number(d.amount), Number(d.paidAmount));
    if (saldo <= 0) continue;

    // cliente: a deduplicação do sendAutomation garante um envio por marco
    if (milestoneNotifiesClient(milestone)) {
      const r = await sendAutomation(MILESTONE_EVENT[milestone as keyof typeof MILESTONE_EVENT], {
        organizationId: d.organizationId,
        clientId: d.clientId,
        vars: {
          "parcela.valor": brl(saldo),
          "parcela.vencimento": d.dueDate!.toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit" }),
          "projeto.codigo": d.project?.code ?? "",
        },
        dedupeKey: `receivable:${d.id}:${milestone}`,
      });
      if (r.status === "SENT" || r.status === "LOGGED") clientes++;
    }

    // interno: uma notificação por marco por documento
    const tag = `#${milestone}`;
    const ja = await prisma.notification.findFirst({
      where: { entity: "FinanceTransaction", entityId: d.id, message: { contains: tag } },
      select: { id: true },
    });
    if (ja) continue;
    const financeiro = await prisma.user.findMany({
      where: {
        organizationId: d.organizationId,
        status: "ACTIVE",
        ...whereHasPermission(["finance.documents.read", "finance.read"]),
      },
      select: { id: true },
    });
    const para = new Set([...financeiro.map((u) => u.id), ...(d.responsibleId ? [d.responsibleId] : [])]);
    if (!para.size) continue;
    await prisma.notification.createMany({
      data: [...para].map((userId) => ({
        userId,
        type: milestone === "VENCIDO" ? NotificationType.FINANCE_OVERDUE : NotificationType.FINANCE_DUE,
        title: MILESTONE_TITLE[milestone],
        message: `${d.category}${d.project ? ` · ${d.project.code}` : ""} · ${brl(saldo)} ${tag}`,
        entity: "FinanceTransaction",
        entityId: d.id,
        link: LINK.financeDoc(d.id),
      })),
    });
    internos++;
  }
  return { inspecionados: docs.length, clientesAvisados: clientes, avisosInternos: internos };
}

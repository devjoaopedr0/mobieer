/** Resumo diário de vencimentos no sino: um aviso por pessoa por dia. */
import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "../src/prisma";
import { runFinanceDueAlerts } from "../src/modules/finance/alerts.service";
import { dueSummaryText } from "../src/modules/finance/due-summary.rules";
import { allowedLink } from "../src/modules/notifications/links.rules";

const plain = (s: string) => s.replace(/\u00a0/g, " ");

test("texto separa pagar de receber e omite grupo vazio", () => {
  const text = plain(dueSummaryText([
    { days: -3, receivable: false, balance: 100 },
    { days: -1, receivable: false, balance: 200 },
    { days: -1, receivable: true, balance: 50 },
    { days: 2, receivable: false, balance: 10 },
  ]));
  assert.equal(text, "Vencidos: 2 a pagar (R$ 300,00) e 1 a receber (R$ 50,00) · Vencem nos próximos dias: 1 a pagar (R$ 10,00)");
});

test("um aviso por pessoa, sem repetir no mesmo dia; responsável de fora vê só o dele", async (t) => {
  const now = new Date("2026-12-25T11:50:00Z");
  const doc = (day: string, responsibleId: string | null = null) => ({
    organizationId: "o1", type: "DESPESA", amount: 100, paidAmount: 0, dueDate: new Date(`${day}T00:00:00Z`), alertDays: null, responsibleId,
  });
  const db = prisma as any;
  const saved: any[] = [];
  const original = { setting: db.setting, financeTransaction: db.financeTransaction, user: db.user, notification: db.notification };
  t.after(() => { for (const [k, v] of Object.entries(original)) Object.defineProperty(db, k, { value: v, configurable: true, writable: true }); });
  const put = (k: string, value: unknown) => Object.defineProperty(db, k, { value, configurable: true, writable: true });
  put("setting", { findUnique: async () => null });
  put("financeTransaction", { findMany: async () => [doc("2026-12-01"), doc("2026-12-24", "fora"), doc("2026-12-25"), doc("2027-01-08")] });
  put("user", { findMany: async () => [{ id: "fin1" }, { id: "fin2" }] });
  put("notification", {
    findMany: async ({ where }: any) => saved.filter((n) => where.userId.in.includes(n.userId) && n.title === where.title && n.createdAt >= where.createdAt.gte),
    createMany: async ({ data }: any) => { saved.push(...data.map((n: any) => ({ ...n, createdAt: now }))); },
  });

  const first = await runFinanceDueAlerts(now);
  assert.deepEqual([first.vencidos, first.aVencer, first.notificados], [2, 1, 3], "janeiro está fora da janela de aviso");
  await runFinanceDueAlerts(now);
  assert.equal(saved.length, 3, "rodar de novo no dia não duplica");
  const of = (id: string) => plain(saved.find((n) => n.userId === id).message);
  assert.equal(of("fin1"), "Vencidos: 2 a pagar (R$ 200,00) · Vencem hoje: 1 a pagar (R$ 100,00)");
  assert.equal(of("fora"), "Vencidos: 1 a pagar (R$ 100,00)");
  assert.equal(saved[0].link, "/financeiro?aba=documentos&situacao=VENCIDO");
  assert.equal(allowedLink(saved[0].link, ["finance.read"]), saved[0].link);
  await runFinanceDueAlerts(new Date("2026-12-26T11:50:00Z"));
  assert.equal(saved.length, 6, "no dia seguinte avisa de novo");
});

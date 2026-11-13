/**
 * Pagamento em mais de uma forma e refeito das parcelas em aberto de um
 * contrato aceito (pedido da loja, nov/2026).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PRICING, QuoteRuleError, computeQuote, paymentText, type QuoteInput } from "../src/modules/commercial/quote.rules";
import { planFinance, CATEGORY_CARD_FEE, CATEGORY_COMMISSION, CATEGORY_SALE, CATEGORY_TECHNICAL_RESERVE } from "../src/modules/commercial/quote.finance";
import { PaymentPartsError, planParts, planRepayment, readStoredParts, resliceCommissions, resolveParts, unassigned, validateParts, type FinanceRow } from "../src/modules/commercial/payment-parts.rules";
import { partLabel } from "../src/modules/templates/contract-order";

const PLANS = [{ id: "c10", name: "Cartão 10x", method: "CARTAO" as const, installments: 10, feePercent: 5, requiresDownPayment: false }];
const CFG = { ...DEFAULT_PRICING, defaultFreightPercent: 0, defaultTaxPercent: 0, financingPlans: PLANS };
const today = "2026-11-12";
const brl = (n: number) => `R$ ${n.toFixed(2)}`;

test("partes: o plano manda em forma, parcelas e taxa; PIX é parcela única", () => {
  const [pix, card, boleto] = resolveParts(
    [
      { method: "PIX", amount: 1000, installments: 5 },
      { method: "BOLETO", amount: 2000, planId: "c10" },
      { method: "BOLETO", amount: 3000, installments: 3, feePercent: 9 },
    ],
    PLANS
  );
  assert.deepEqual([pix.installments, pix.feePercent], [1, 0]);
  assert.deepEqual([card.method, card.installments, card.feePercent, card.planName], ["CARTAO", 10, 5, "Cartão 10x"]);
  assert.deepEqual([boleto.installments, boleto.feePercent], [3, 0]);
  assert.throws(() => resolveParts([{ method: "CARTAO", amount: 1, planId: "x" }], PLANS), PaymentPartsError);
});

test("partes precisam fechar no total, ter valor e não começar no passado", () => {
  const parts = resolveParts([{ method: "PIX", amount: 400 }, { method: "BOLETO", amount: 600, installments: 2 }], []);
  assert.equal(unassigned(parts, 1000), 0);
  validateParts(parts, 1000, today);
  assert.throws(() => validateParts(parts, 1200, today), /Faltam/);
  assert.throws(() => validateParts(parts, 900, today), /passam/);
  assert.throws(() => validateParts(resolveParts([{ method: "PIX", amount: 0 }], []), 0, today), PaymentPartsError);
  assert.throws(() => validateParts(resolveParts([{ method: "PIX", amount: 1000, firstDueDay: "2026-11-01" }], []), 1000, today), /já passou/);
});

test("recebíveis de cada parte: PIX no dia, boleto mês a mês, cartão com taxa, primeiro vencimento informado", () => {
  const parts = resolveParts(
    [
      { method: "PIX", amount: 1000 },
      { method: "BOLETO", amount: 900, installments: 3, firstDueDay: "2026-12-05" },
      { method: "CARTAO", amount: 1000, installments: 2, feePercent: 4 },
    ],
    []
  );
  const plan = planParts(parts, "Orçamento ORC-1", today);
  const sale = plan.filter((e) => e.category === CATEGORY_SALE);
  assert.deepEqual(sale.map((e) => [e.amount, e.dueDay]), [
    [1000, today],
    [300, "2026-12-05"], [300, "2027-01-05"], [300, "2027-02-05"],
    [500, "2026-12-12"], [500, "2027-01-12"],
  ]);
  assert.deepEqual(plan.filter((e) => e.category === CATEGORY_CARD_FEE).map((e) => e.amount), [20, 20]);
  assert.match(sale[1].description, /boleto 1\/3 \(forma 2\)/);
  assert.equal(partLabel(sale[1].description), "BOLETO 1/3");
  assert.equal(partLabel(sale[0].description), "PIX");
});

const quote = (parts: QuoteInput["payment"]["parts"]): QuoteInput => ({
  items: [{ room: "Cozinha", description: "x", unitCost: 5000 }],
  markup: 2,
  commissions: [{ name: "Ana", role: "VENDEDOR", percent: 0 }],
  payment: { method: "AVISTA", parts },
});

test("orçamento com partes: taxa de todas as partes no resultado; sem partes, como antes", () => {
  const um = computeQuote(quote(null), CFG);
  assert.equal(um.payment.parts, null);
  const dois = computeQuote(quote([{ method: "PIX", amount: 4000 }, { method: "CARTAO", amount: 6000, planId: "c10" }]), CFG);
  assert.equal(dois.total, 10000);
  assert.equal(dois.payment.financingFee, 300);
  assert.equal(dois.payment.unassigned, 0);
  assert.equal(dois.netRevenue, 9700);
  assert.equal(dois.result, Math.round((um.result - 300) * 100) / 100);
  assert.equal(paymentText(dois.payment, brl), "R$ 4000.00 no PIX + R$ 6000.00 em 10x de R$ 600.00 (Cartão 10x)");
  // falta distribuir: o cálculo mostra, quem salva barra
  assert.equal(computeQuote(quote([{ method: "PIX", amount: 1000 }]), CFG).payment.unassigned, 9000);
  assert.throws(() => computeQuote(quote([{ method: "CARTAO", amount: 1, planId: "nao-existe" }]), CFG), QuoteRuleError);
});

test("aceite com partes: o financeiro sai das partes, com as comissões conforme recebe", () => {
  const withCommission = (parts: QuoteInput["payment"]["parts"]) => ({ ...quote(parts), commissions: [{ name: "Ana", role: "VENDEDOR", percent: 3 }] });
  // a comissão entra no preço: as partes fecham no total com ela
  const total = computeQuote(withCommission(null), CFG).total;
  const c = computeQuote(withCommission([{ method: "PIX", amount: 4000 }, { method: "BOLETO", amount: Math.round((total - 4000) * 100) / 100, installments: 2 }]), CFG);
  assert.equal(c.payment.unassigned, 0);
  const plan = planFinance({ number: "ORC-1", version: 1, total: c.total, payment: { ...c.payment }, commissions: c.commissions }, today);
  const sale = plan.filter((e) => e.category === CATEGORY_SALE);
  assert.equal(sale.length, 3);
  assert.equal(Math.round(sale.reduce((s, e) => s + e.amount, 0) * 100), Math.round(c.total * 100));
  const com = plan.filter((e) => e.category === CATEGORY_COMMISSION);
  assert.equal(com.length, 3);
  assert.equal(Math.round(com.reduce((s, e) => s + e.amount, 0) * 100), Math.round(c.commissions[0].amount * 100));
});

const row = (o: Partial<FinanceRow> & { id: string; category: string; amount: number }): FinanceRow => ({
  type: o.category === CATEGORY_SALE ? "RECEITA" : "DESPESA", status: "PENDENTE", paidAmount: 0, description: null, method: null, payeeUserId: null, referrerId: null, ...o,
});

test("refazer parcelas: pago fica, em aberto sai; comissão em aberto mantém o valor sobre os recebíveis novos", () => {
  const rows = [
    row({ id: "e", category: CATEGORY_SALE, amount: 3000, status: "PAGO" }),
    row({ id: "p1", category: CATEGORY_SALE, amount: 3500 }),
    row({ id: "p2", category: CATEGORY_SALE, amount: 3500, paidAmount: 0 }),
    row({ id: "t1", category: CATEGORY_CARD_FEE, amount: 100 }),
    row({ id: "c0", category: CATEGORY_COMMISSION, amount: 90, status: "PAGO", description: "Orçamento ORC-1 — comissão Ana (3%) — 1/3", payeeUserId: "u1" }),
    row({ id: "c1", category: CATEGORY_COMMISSION, amount: 105, description: "Orçamento ORC-1 — comissão Ana (3%) — 2/3", payeeUserId: "u1" }),
    row({ id: "c2", category: CATEGORY_COMMISSION, amount: 105, description: "Orçamento ORC-1 — comissão Ana (3%) — 3/3", payeeUserId: "u1" }),
    row({ id: "r1", category: CATEGORY_TECHNICAL_RESERVE, amount: 140, description: "Orçamento ORC-1 — reserva técnica Bia (2%) — 2/2", referrerId: "a1" }),
    row({ id: "x", category: "Outra coisa", amount: 50 }),
  ];
  const parts = resolveParts([{ method: "PIX", amount: 2000 }, { method: "BOLETO", amount: 5000, installments: 5 }], []);
  const r = planRepayment({ total: 10000, rows, parts, ref: "Orçamento ORC-1", today });
  assert.equal(r.paidBefore, 3000);
  assert.equal(r.remaining, 7000);
  assert.deepEqual(r.removeIds.sort(), ["c1", "c2", "p1", "p2", "r1", "t1"]);
  const sale = r.create.filter((e) => e.category === CATEGORY_SALE);
  assert.equal(sale.length, 6);
  const ana = r.create.filter((e) => e.category === CATEGORY_COMMISSION);
  assert.equal(Math.round(ana.reduce((s, e) => s + e.amount, 0) * 100), 21000);
  assert.ok(ana.every((e) => e.payeeUserId === "u1" && /comissão Ana \(3%\) — \d\/6$/.test(e.description)));
  const rt = r.create.filter((e) => e.category === CATEGORY_TECHNICAL_RESERVE);
  assert.equal(Math.round(rt.reduce((s, e) => s + e.amount, 0) * 100), 14000);
  assert.ok(rt.every((e) => e.referrerId === "a1"));
  assert.equal(r.financingFee, 0);
});

test("refazer parcelas: precisa fechar no saldo; contrato todo pago ou sem financeiro não refaz", () => {
  const rows = [row({ id: "a", category: CATEGORY_SALE, amount: 4000, status: "PAGO" }), row({ id: "b", category: CATEGORY_SALE, amount: 6000 })];
  assert.throws(() => planRepayment({ total: 10000, rows, parts: resolveParts([{ method: "PIX", amount: 5000 }], []), ref: "x", today }), /Faltam/);
  assert.throws(() => planRepayment({ total: 10000, rows: [row({ id: "a", category: CATEGORY_SALE, amount: 10000, status: "PAGO" })], parts: resolveParts([{ method: "PIX", amount: 1 }], []), ref: "x", today }), /já foram pagas/);
  assert.throws(() => planRepayment({ total: 10000, rows: [], parts: resolveParts([{ method: "PIX", amount: 1 }], []), ref: "x", today }), /ainda não tem parcelas/);
});

test("comissão repartida: a soma fecha mesmo com centavos", () => {
  const out = resliceCommissions([{ category: CATEGORY_COMMISSION, label: "c", amount: 100, method: "Comissão", payeeUserId: null, referrerId: null }], [{ amount: 1, dueDay: today }, { amount: 1, dueDay: today }, { amount: 1, dueDay: today }], today);
  assert.deepEqual(out.map((e) => e.amount), [33.33, 33.33, 33.34]);
});

test("JSON gravado: lido com segurança", () => {
  assert.equal(readStoredParts(null), null);
  assert.equal(readStoredParts({ parts: [] }), null);
  assert.equal(readStoredParts({ parts: [{ method: "OUTRO", amount: 10 }] }), null);
  assert.deepEqual(readStoredParts({ parts: [{ method: "PIX", amount: "10.5" }], paidBefore: 3 }), { parts: [{ method: "PIX", amount: 10.5, installments: 1, feePercent: 0, planId: null, planName: null, firstDueDay: null }], paidBefore: 3 });
});

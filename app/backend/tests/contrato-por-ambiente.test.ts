/** Contrato por ambiente: a soma dos contratos tem de dar a venda, nos centavos. */
import assert from "node:assert/strict";
import test from "node:test";
import { allocate, conditionFrom, inScope, overlapBlock, overlaps, roomOrder, roomsMissing, roomsOf, splitInstallments } from "../src/modules/templates/contract-room.rules";
import { contractState } from "../src/modules/templates/contract-state.rules";
import type { ContractOrder } from "../src/modules/templates/contract-order";

const item = { line: "Essencial", deadline: "45 dias", corpo: "Branco", porta: "Freijó", puxador: "Perfil", obs: "" };
const order: ContractOrder = {
  quoteId: "q1", number: "ORC-1", clientId: "c1", projectId: "p1", seller: "Ana", soldAt: new Date("2026-12-20T12:00:00Z"),
  items: [
    { ...item, code: "AA", room: "Cozinha", total: 10000.01 },
    { ...item, code: "AB", room: "Lavanderia", total: 3333.33 },
    { ...item, code: "AC", room: " cozinha ", total: 500 },
    { ...item, code: "AD", room: "Suíte", total: 7777.77 },
  ],
  subtotal: 21611.11, discount: 1611.12, total: 19999.99, condition: "Entrada de R$ 6.000,00 + 6x de R$ 2.333,33", method: "PIX e boleto",
  installments: [{ label: "ENTRADA", due: null, amount: 6000 }, ...[1, 2, 3, 4, 5, 6].map((n) => ({ label: `PARC ${n}`, due: null, amount: n === 6 ? 2333.34 : 2333.33 }))],
  deliveryText: "", deliveryDays: 45, notes: ["Garantia"],
};
const c = (n: number) => Math.round(n * 100);
const sum = (l: number[]) => l.reduce((s, x) => s + c(x), 0);

test("ambientes: na ordem e sem repetir o que só muda no espaço ou na maiúscula", () => {
  assert.deepEqual(roomsOf(order.items), ["Cozinha", "Lavanderia", "Suíte"]);
});

test("os contratos somados dão o total, o desconto e cada parcela da venda", () => {
  const parts = roomsOf(order.items).map((r) => roomOrder(order, r)!);
  assert.equal(sum(parts.map((p) => p.total)), c(order.total));
  assert.equal(sum(parts.map((p) => p.discount)), c(order.discount));
  assert.equal(sum(parts.map((p) => p.subtotal)), c(order.subtotal));
  order.installments.forEach((inst, k) => assert.equal(sum(parts.map((p) => p.installments[k].amount)), c(inst.amount)));
  for (const p of parts) {
    assert.equal(sum(p.installments.map((i) => i.amount)), c(p.total));
    assert.equal(c(p.subtotal) - c(p.discount), c(p.total));
  }
  assert.deepEqual(parts[0].items.map((i) => i.code), ["AA", "AC"]);
  assert.equal(roomOrder(order, "Varanda"), null);
});

test("divisão fecha com qualquer valor", () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocate(100, [0, 0]), [100, 0]);
  for (let s = 1; s <= 200; s++) {
    const amounts = [s * 137, s * 71 + 1, s * 71, s * 71];
    const weights = [s * 13 + 1, 977, s];
    const rows = splitInstallments(amounts, weights);
    amounts.forEach((a, k) => assert.equal(rows.reduce((t, r) => t + r[k], 0), a));
    assert.deepEqual(rows.map((r) => r.reduce((t, x) => t + x, 0)), allocate(amounts.reduce((t, a) => t + a, 0), weights));
  }
});

test("condição com valores é reescrita; a combinada em palavras continua", () => {
  const p = roomOrder(order, "Lavanderia")!;
  assert.match(p.condition, /^Entrada: R\$ .* \+ Parcelas: 6x/);
  assert.doesNotMatch(p.condition, /6\.000,00/);
  assert.equal(roomOrder({ ...order, condition: "50% na assinatura e 50% na entrega" }, "Suíte")!.condition, "50% na assinatura e 50% na entrega");
  assert.equal(conditionFrom([{ label: "PIX", amount: 100 }, { label: "BOLETO 1/2", amount: 50 }, { label: "BOLETO 2/2", amount: 50 }]), "Pix: R$ 100,00 + Boleto: 2x de R$ 50,00");
});

test("cada contrato só enxerga o do mesmo ambiente e orçamento", () => {
  const cozinha = { room: "Cozinha", quoteNumber: "ORC-1" };
  assert.ok(inScope(cozinha, { room: "cozinha", quoteNumber: "ORC-1" }));
  assert.ok(!inScope(cozinha, { room: "Cozinha", quoteNumber: "ORC-2" }));
  assert.ok(!inScope(cozinha, null));
  assert.ok(inScope({ room: null, quoteNumber: null }, null));
});

test("inteiro e por ambiente não valem juntos; o assinado não sai de cena", () => {
  const whole = { room: null, quoteNumber: "ORC-1" };
  const room = { room: "Cozinha", quoteNumber: "ORC-1" };
  assert.ok(overlaps(whole, room, ["ORC-1"]));
  assert.ok(overlaps(room, null, ["ORC-1", "ORC-2"]));
  assert.ok(!overlaps(room, { room: "Suíte", quoteNumber: "ORC-1" }, ["ORC-1"]));
  assert.ok(!overlaps(whole, { ...room, quoteNumber: "ORC-9" }, ["ORC-9"]));
  assert.equal(overlapBlock([{ number: "377", room: null, signed: false }]), null);
  assert.match(overlapBlock([{ number: "377", room: null, signed: true }])!, /Nº 377/);
  assert.match(overlapBlock([{ number: "378", room: "Cozinha", signed: true }])!, /378 \(Cozinha\)/);
  assert.equal(contractState({ quoteStatus: "APPROVED", otherVersionAccepted: false, cancelledByHand: false, swapped: true }), "REPLACED");
});

test("a venda continua pendente até o último ambiente", () => {
  assert.deepEqual(roomsMissing(["Cozinha", "Suíte"], ["cozinha"]), ["Suíte"]);
  assert.deepEqual(roomsMissing(["Cozinha"], ["Cozinha"]), []);
});

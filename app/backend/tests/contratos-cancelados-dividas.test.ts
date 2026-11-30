/**
 * Situação dos contratos na aba Contratos; tipo, acordo e total pago das dívidas antigas.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { creditorOf, debtDescription, debtTotals, readDebt } from "../src/modules/finance/open-balances.rules";
import { contractState, directCancelBlock } from "../src/modules/templates/contract-state.rules";

test("situação do contrato acompanha o orçamento; sem orçamento, só muda cancelado à mão", () => {
  const f = { quoteStatus: "APPROVED" as string | null, otherVersionAccepted: false, cancelledByHand: false };
  assert.equal(contractState(f), "ACTIVE");
  assert.equal(contractState({ ...f, quoteStatus: "CANCELLED" }), "CANCELLED");
  assert.equal(contractState({ ...f, quoteStatus: "REJECTED" }), "CANCELLED");
  // a versão nova foi aceita: o contrato antigo foi trocado, a venda continua
  assert.equal(contractState({ ...f, quoteStatus: "CANCELLED", otherVersionAccepted: true }), "REPLACED");
  assert.equal(contractState({ ...f, quoteStatus: null }), "ACTIVE");
  assert.equal(contractState({ ...f, quoteStatus: null, cancelledByHand: true }), "CANCELLED");
});

test("cancelar direto na aba: só contrato ativo e sem venda aceita", () => {
  assert.equal(directCancelBlock("ACTIVE", null), null);
  assert.equal(directCancelBlock("ACTIVE", "SENT"), null);
  assert.match(directCancelBlock("ACTIVE", "APPROVED")!, /pelo orçamento/);
  assert.match(directCancelBlock("CANCELLED", null)!, /já não está ativo/);
});

test("dívida: tipo e acordo vão e voltam pela descrição, sem mudar o credor", () => {
  const d = debtDescription("Banco X", "EMPRESTIMO", true, "capital de giro");
  assert.equal(d, "Banco X — [Empréstimo · com acordo] — capital de giro");
  assert.equal(creditorOf(`${d} — parcela 2/12`), "Banco X");
  assert.deepEqual(readDebt(`${d} — parcela 2/12`), { kind: "Empréstimo", agreement: true, text: "capital de giro — parcela 2/12" });
  assert.deepEqual(readDebt(debtDescription("João", "EX_FUNCIONARIO", false, null)), { kind: "Ex-funcionário", agreement: false, text: "" });
  // dívida cadastrada antes: sem tipo nem acordo informados
  assert.deepEqual(readDebt("Fornecedor Y — compra antiga"), { kind: null, agreement: null, text: "compra antiga" });
  assert.deepEqual(readDebt(null), { kind: null, agreement: null, text: "" });
});

test("total já pago por credor: conta parcela quitada, pagamento parcial e quem já quitou tudo", () => {
  const t = debtTotals([
    { creditor: "A", amount: 100, paidAmount: 0, status: "PAGO" },
    { creditor: "A", amount: 100, paidAmount: 30.1, status: "PARCIAL" },
    { creditor: "A", amount: 100, paidAmount: 0, status: "PENDENTE" },
    { creditor: "B", amount: 50, paidAmount: 50, status: "PAGO" },
  ]);
  assert.deepEqual(t.get("A"), { total: 300, paid: 130.1 });
  assert.deepEqual(t.get("B"), { total: 50, paid: 50 });
});

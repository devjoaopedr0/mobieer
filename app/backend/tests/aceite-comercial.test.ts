/**
 * Aceite do orçamento pelo comercial; o que mexe em venda fechada, comissão ou
 * financeiro continua com o perfil de liberação.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { RELEASE_PERMISSION, acceptBlock } from "../src/modules/commercial/quote-accept.rules";

const comercial = ["commercial.read", "commercial.manage", "commercial.quotes.manage"];
const liberacao = [...comercial, RELEASE_PERMISSION];

test("comercial registra o aceite comum; outras mudanças de situação seguem livres", () => {
  assert.equal(acceptBlock(comercial, { accepting: true }), null);
  assert.equal(acceptBlock(comercial, {}), null);
});

test("comercial não desfaz, não troca venda fechada, não muda comissão nem pula o financeiro", () => {
  assert.match(acceptBlock(comercial, { leaving: true })!, /cancelar o contrato/);
  assert.match(acceptBlock(comercial, { accepting: true, replacesAccepted: true })!, /adendo/);
  assert.match(acceptBlock(comercial, { accepting: true, changesCommissions: true })!, /comissões/);
  assert.match(acceptBlock(comercial, { accepting: true, skipsFinance: true })!, /financeiro/);
});

test("o perfil de liberação pode tudo", () => {
  assert.equal(acceptBlock(liberacao, { leaving: true }), null);
  assert.equal(acceptBlock(liberacao, { accepting: true, replacesAccepted: true, changesCommissions: true, skipsFinance: true }), null);
});

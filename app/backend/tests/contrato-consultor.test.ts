/**
 * Consultor gera o contrato do próprio orçamento aceito, sem tocar no de outra venda.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { contractBlock, type ContractAccessFacts } from "../src/modules/templates/contract-access.rules";

const consultor = ["documents.read", "commercial.quotes.manage"];
const mine = { id: "q1", number: "ORC-1", mine: true };
const base: ContractAccessFacts = { generating: true, templateType: "CONTRATO", quoteId: "q1", accepted: [mine], current: null };

test("consultor gera o contrato do próprio orçamento aceito e refaz enquanto ninguém assinou", () => {
  assert.equal(contractBlock(consultor, base), null);
  assert.equal(contractBlock(consultor, { ...base, current: { quoteNumber: "ORC-1", quoteMine: true, signed: false } }), null);
  // texto salvo no editor, antes de gerar
  assert.equal(contractBlock(consultor, { accepted: [mine], current: null }), null);
});

test("consultor não usa outro modelo, orçamento de outra pessoa, não aceito, adendo ou de outro projeto", () => {
  assert.match(contractBlock(consultor, { ...base, templateType: "OUTRO" })!, /modelo de contrato/);
  assert.match(contractBlock(consultor, { ...base, accepted: [] })!, /próprio orçamento aceito/);
  assert.match(contractBlock(consultor, { ...base, accepted: [{ ...mine, mine: false }] })!, /próprio orçamento aceito/);
  // adendo e orçamento de outro projeto não entram na lista de aceitos deste alvo
  assert.match(contractBlock(consultor, { ...base, quoteId: "adendo" })!, /adendo não gera contrato/);
  assert.match(contractBlock(consultor, { ...base, quoteId: null })!, /Escolha o seu orçamento/);
});

test("consultor não substitui contrato assinado, de outra venda ou sem orçamento ligado", () => {
  assert.match(contractBlock(consultor, { ...base, accepted: [mine, { id: "q2", number: "ORC-2", mine: false }] })!, /venda de outra pessoa/);
  assert.match(contractBlock(consultor, { ...base, current: { quoteNumber: "ORC-1", quoteMine: true, signed: true } })!, /assinatura/);
  for (const current of [
    { quoteNumber: "ORC-2", quoteMine: false, signed: false },
    { quoteNumber: "ORC-0", quoteMine: true, signed: false },
    { quoteNumber: null, quoteMine: false, signed: false },
  ]) {
    assert.match(contractBlock(consultor, { ...base, current })!, /outra venda/);
    assert.match(contractBlock(consultor, { accepted: [mine], current })!, /outra venda/);
  }
});

test("duas vendas próprias sem projeto: uma não substitui o contrato da outra", () => {
  const two = [mine, { id: "q2", number: "ORC-2", mine: true }];
  const current = { quoteNumber: "ORC-1", quoteMine: true, signed: false };
  assert.equal(contractBlock(consultor, { ...base, accepted: two, current }), null);
  assert.match(contractBlock(consultor, { ...base, accepted: two, quoteId: "q2", current })!, /outra venda/);
});

test("quem gerencia documentos continua como antes; sem orçamento nem documento, barrado", () => {
  assert.equal(contractBlock(["documents.manage"], { ...base, templateType: "OUTRO", accepted: [], current: { quoteNumber: null, quoteMine: false, signed: true } }), null);
  assert.match(contractBlock(["documents.read"], base)!, /Sem permissão/);
});

/** Consultor só vê contrato da própria carteira; ADM e os outros setores veem todos. */
import assert from "node:assert/strict";
import test from "node:test";
import { canReadContractText, isOwnContract, onlyOwnContracts } from "../src/modules/templates/contract-visibility.rules";

const consultor = ["documents.read", "commercial.read", "commercial.quotes.manage"];
const none = { clientSellerId: null, clientAttendantId: null };

test("só o consultor fica preso à carteira", () => {
  assert.equal(onlyOwnContracts(consultor), true);
  assert.equal(onlyOwnContracts([...consultor, "clients.read.all"]), true); // ver clientes não abre contrato
  assert.equal(onlyOwnContracts([...consultor, "commercial.read.all"]), false); // ADM, Comercial
  assert.equal(onlyOwnContracts([...consultor, "documents.manage"]), false);
  assert.equal(onlyOwnContracts([...consultor, "finance.read"]), false); // consultor que também é do financeiro
  assert.equal(onlyOwnContracts(["documents.read"]), false); // produção, corte, montagem…
});

test("contrato é do vendedor atual do orçamento; sem orçamento, vale o cliente", () => {
  assert.equal(isOwnContract("ana", { ...none, quoteSellerId: "ana" }), true);
  // venda passada para outra pessoa: o cliente ainda está no nome da Ana, mas o contrato não
  assert.equal(isOwnContract("ana", { quoteSellerId: "rui", clientSellerId: "ana", clientAttendantId: "ana" }), false);
  assert.equal(isOwnContract("ana", { quoteSellerId: null, clientSellerId: "ana", clientAttendantId: null }), true);
  assert.equal(isOwnContract("ana", { quoteSellerId: null, clientSellerId: "rui", clientAttendantId: "ana" }), true);
  assert.equal(isOwnContract("ana", { ...none, quoteSellerId: null }), false);
});

test("texto salvo: contrato gerado e vendas aceitas têm de ser da pessoa", () => {
  const q = (sellerId: string, accepted = false) => ({ sellerId, accepted });
  const read = (f: Partial<Parameters<typeof canReadContractText>[1]>) => canReadContractText("ana", { contract: null, client: none, quotes: [], ...f });
  assert.equal(read({ quotes: [q("ana", true)] }), true);
  assert.equal(read({ quotes: [q("ana", true), q("rui", true)] }), false);
  assert.equal(read({ quotes: [q("ana", true)], contract: { ...none, quoteSellerId: "rui" } }), false);
  assert.equal(read({ quotes: [q("ana"), q("rui")] }), true); // ainda em negociação
  assert.equal(read({ quotes: [q("rui")] }), false);
  assert.equal(read({ client: { clientSellerId: "ana", clientAttendantId: null } }), true);
  assert.equal(read({}), false);
});

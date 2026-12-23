/** Contrato 382-2 (23/12/2026): saiu da versão cancelada do orçamento e com a data do texto antigo. */
import assert from "node:assert/strict";
import test from "node:test";
import { staleQuoteBlock } from "../src/modules/templates/contract-state.rules";
import { dueDay } from "../src/modules/templates/contract-order";
import { dateLong } from "../src/modules/templates/contract.service";

const q = (status: string) => ({ number: "ORC-00026", version: 1, status });

test("versão substituída não gera contrato e diz qual abrir", () => {
  const m = staleQuoteBlock(q("CANCELLED"), 2);
  assert.match(m!, /versão 1 .*ORC-00026.*substituída pela versão 2/);
});

test("orçamento cancelado ou recusado, sem outra versão aceita, também não", () => {
  assert.match(staleQuoteBlock(q("CANCELLED"), null)!, /cancelado/);
  assert.match(staleQuoteBlock(q("REJECTED"), null)!, /recusado/);
});

test("os demais seguem gerando, mesmo com versão nova ainda não aceita", () => {
  for (const s of ["DRAFT", "SENT", "NEGOTIATION", "APPROVED"]) assert.equal(staleQuoteBlock(q(s), null), null);
});

test("data por extenso é a de Fortaleza, não a do servidor em UTC", () => {
  assert.equal(dateLong(new Date("2026-12-24T01:30:00Z")), "23 de dezembro de 2026");
  assert.equal(dateLong(new Date("2027-01-01T02:59:00Z")), "31 de dezembro de 2026");
  assert.equal(dateLong(new Date("2027-01-01T03:00:00Z")), "1 de janeiro de 2027");
});

test("vencimento do contrato é o mesmo dia do financeiro", () => {
  const br = (d: Date | null) => d?.toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" });
  assert.equal(br(dueDay(new Date("2026-12-23T00:00:00.000Z"))), "23/12/2026");
  assert.equal(br(dueDay(new Date("2027-01-01T12:00:00.000Z"))), "01/01/2027");
  assert.equal(dueDay(null), null);
});

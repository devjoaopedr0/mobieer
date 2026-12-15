/** Numeração: número cancelado ou excluído fica com ele e nunca volta. */
import assert from "node:assert/strict";
import test from "node:test";
import { maxNumber } from "../src/modules/templates/contract-number";

test("a sequência olha o maior número já emitido, inclusive o cancelado no meio", () => {
  // 377 cancelado, 378 vivo, 379 excluído (só na auditoria)
  const emitidos = ["376", "377", "378", "379", "ORC-00042-A1"];
  assert.equal(maxNumber(emitidos), 379);
  assert.equal(maxNumber(emitidos) + 1, 380);
});

test("número de orçamento excluído não volta: audit entra junto dos vivos", () => {
  assert.equal(maxNumber(["ORC-00010", "ORC-00012", "ORC-00011"]), 12);
  assert.equal(maxNumber([null, undefined, "ORC-00009-A2"]), 9);
});

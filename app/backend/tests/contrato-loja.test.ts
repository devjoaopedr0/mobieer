/**
 * Contrato da loja: modelo padrão com os campos do sistema e quadros do orçamento.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONTRACT_BODY, MERGE_FIELDS, contractLines, renderContractBody, renderTemplate, splitHeaderFields } from "../src/modules/templates/contract.service";
import { installmentLabels } from "../src/modules/templates/contract-order";
import { templateKeys } from "../src/utils/template";

test("o modelo padrão só usa campos que o sistema preenche", () => {
  const known = new Set(MERGE_FIELDS.map((f) => f.key));
  assert.deepEqual(templateKeys(DEFAULT_CONTRACT_BODY).filter((k) => !known.has(k)), []);
});

test("os quadros ficam sozinhos na linha, para virar tabela no PDF", () => {
  const lines = DEFAULT_CONTRACT_BODY.split("\n").map((l) => l.trim());
  assert.ok(lines.includes("{{quadro.pedido}}"));
  assert.ok(lines.includes("{{quadro.pagamento}}"));
  const values = Object.fromEntries(MERGE_FIELDS.map((f) => [f.key, f.example]));
  assert.deepEqual(renderTemplate(DEFAULT_CONTRACT_BODY, values).missing, []);
});

test("cabeçalho: telefone, e-mail, vendedor e data em linhas separadas, também no modelo já salvo", () => {
  const values = { "cliente.telefone": "85 99999-0000", "cliente.email": "ana@exemplo.com", "venda.vendedor": "Bia", "venda.data": "23/11/2026" };
  const old = "Telefone / E-mail: {{cliente.telefone}} / {{cliente.email}}\r\nVendedor / Data: {{ venda.vendedor }} / {{ venda.data }}\r\n\r\n2. RESUMO";
  const expected = [["Telefone", "85 99999-0000"], ["E-mail", "ana@exemplo.com"], ["Vendedor", "Bia"], ["Data", "23/11/2026"]];
  for (const mark of [false, true]) {
    const { text } = renderContractBody(old, { values, flags: {} } as unknown as Parameters<typeof renderContractBody>[1], { mark });
    const fields = contractLines(text.replace(/\uE000\d+\uE001|\uE002/g, "")).flatMap((l) => (l.kind === "field" ? [[l.label, l.value]] : []));
    assert.deepEqual(fields, expected);
  }
  assert.ok(!/Telefone \/ E-mail|Vendedor \/ Data/.test(DEFAULT_CONTRACT_BODY));
  assert.equal(splitHeaderFields(DEFAULT_CONTRACT_BODY), DEFAULT_CONTRACT_BODY);
  // linha que a loja escreveu de outro jeito fica como está
  const custom = "Telefone / E-mail do fiador: {{cliente.telefone}}";
  assert.equal(splitHeaderFields(custom), custom);
});

test("parcelas saem como ENTRADA, PARC n e SALDO", () => {
  assert.deepEqual(
    installmentLabels([
      { isDown: true, installmentNumber: null },
      { isDown: false, installmentNumber: 1 },
      { isDown: false, installmentNumber: 2 },
    ]),
    ["ENTRADA", "PARC 1", "PARC 2"]
  );
  assert.deepEqual(installmentLabels([{ isDown: true, installmentNumber: null }, { isDown: false, installmentNumber: null }]), ["ENTRADA", "SALDO"]);
});

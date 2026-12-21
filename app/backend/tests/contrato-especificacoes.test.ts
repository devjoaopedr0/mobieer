/**
 * Contrato: a especificação de cada ambiente (a descrição escrita no
 * orçamento) sai no contrato, num quadro próprio depois dos acabamentos.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { contractDocPdf, contractHtml } from "../src/modules/templates/contract-doc";
import { brandDocument } from "../src/lib/brand-pdf";
import { BLOCK, drawOrderBlock, roomSpec, specRows, type ContractOrder } from "../src/modules/templates/contract-order";

const item = { line: "Essencial", deadline: "45 dias", corpo: "Branco", porta: "Freijó", puxador: "Perfil", obs: "" };
const order: ContractOrder = {
  quoteId: "q1", number: "ORC-1", clientId: "c1", projectId: null, seller: "Ana", soldAt: new Date("2026-12-20T12:00:00Z"),
  items: [
    { ...item, code: "AA", room: "Cozinha", total: 10000, description: "Armário alto com 4 portas · 2 gavetões" },
    { ...item, code: "AB", room: "Lavanderia", total: 3000, description: "" },
  ],
  subtotal: 13000, discount: 1000, total: 12000, condition: "À vista", method: "PIX", installments: [], deliveryText: "", deliveryDays: 45, notes: [],
};

test("especificação: a descrição do orçamento, sem repetir o nome do ambiente e numa linha só", () => {
  assert.equal(roomSpec("Cozinha", "Cozinha"), "");
  assert.equal(roomSpec("Cozinha", "  cozinha "), "");
  assert.equal(roomSpec("Cozinha", "Armário alto\n\n2 gavetões"), "Armário alto · 2 gavetões");
  assert.equal(roomSpec(null, null), "");
  assert.deepEqual(specRows(order), [["AA", "Cozinha", "Armário alto com 4 portas · 2 gavetões"]]);
});

test("o contrato no editor traz o quadro das especificações e os valores com desconto", () => {
  const html = contractHtml(`${BLOCK.pedido}`, order);
  assert.match(html, /<th>ESPECIFICAÇÃO DO AMBIENTE<\/th>/);
  assert.match(html, /<td>Armário alto com 4 portas · 2 gavetões<\/td>/);
  assert.doesNotMatch(html, /<td>Lavanderia<\/td><td><\/td>/);
  assert.match(html, /Desconto: - R\$ 1\.000,00/);
  assert.match(html, /VALOR TOTAL DO PEDIDO: R\$ 12\.000,00/);
  // sem nenhuma descrição, o quadro não aparece
  const none = contractHtml(`${BLOCK.pedido}`, { ...order, items: order.items.map((i) => ({ ...i, description: "" })) });
  assert.doesNotMatch(none, /ESPECIFICAÇÃO/);
});

test("o PDF direto do modelo também desenha as especificações", async () => {
  const { doc, done } = brandDocument();
  drawOrderBlock(doc, order);
  doc.end();
  const pdf = await done;
  assert.ok(pdf.length > 1000);
  const fromEditor = await contractDocPdf({ title: "Contrato", blocks: [{ t: "table", rows: [["ITEM", "AMBIENTE", "ESPECIFICAÇÃO DO AMBIENTE"], ...specRows(order)] }] });
  assert.ok(fromEditor.length > 1000);
});

/** Lista de compras em PDF: prévia conferida antes de virar requisição de insumos. */
import assert from "node:assert/strict";
import test from "node:test";
import type { PdfLine } from "../src/modules/promob/promob.pdf";
import { parseShoppingList } from "../src/modules/requisitions/shopping-list.rules";
import { createRequisitionSchema } from "../src/modules/requisitions/requisitions.schema";

const L = (s: string, y = 100, page = 1): PdfLine => ({ page, y, cells: s.split(/\s{2,}/).map((t, i) => ({ x: i * 120, s: t.trim() })) });

test("lista de compras: chapas, bordas e ferragens viram insumos com os tipos certos", () => {
  const rows = [
    L("LISTA DE COMPRAS"),
    L("CHAPAS"),
    L("CHAPA MDF BRANCO 15MM 2700 X 1800  4 UN"),
    L("BORDAS E FITAS"),
    L("FITA DE BORDA BRANCO 22MM  50 M"),
    L("FERRAGENS"),
    L("DOBRADICA 35MM  10 UN"),
    L("PUXADOR ACO INOX 96MM  8 UN"),
  ];
  const out = parseShoppingList(rows);
  assert.equal(out.items.length, 4);
  assert.deepEqual(out.groups, ["Chapas", "Bordas e fitas", "Ferragens"]);
  const [chapa, fita, dobradica, puxador] = out.items;
  assert.equal(chapa.supplyType, "INSUMO");
  assert.equal(chapa.quantity, 4);
  assert.equal(chapa.length, 2700);
  assert.equal(chapa.width, 1800);
  assert.equal(chapa.thickness, 15);
  assert.equal(chapa.material, "MDF");
  assert.ok(fita.supplyType === "INSUMO" && fita.edgeFinish && fita.quantity === 50);
  assert.equal(dobradica.supplyType, "FERRAGEM");
  assert.equal(puxador.supplyType, "PUXADOR");
});

test("medidas em metros viram milímetros; sem unidade a quantidade vem com aviso", () => {
  const out = parseShoppingList([L("CHAPAS"), L("CHAPA COMPENSADO 15MM 2,7 X 1,8  2")]);
  assert.equal(out.items[0].length, 2700);
  assert.equal(out.items[0].width, 1800);
  assert.equal(out.items[0].quantity, 2);
  assert.ok(out.items[0].warnings.some((w) => /presumida/i.test(w)));
});

test("cabeçalho, totais e linhas sem descrição não viram item", () => {
  const out = parseShoppingList([
    L("ITEM DESCRICAO QUANTIDADE UNIDADE"),
    L("TOTAL GERAL  250,00"),
    L("---"),
    L("COLATERAL 6  12 UN"),
  ]);
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].description, "COLATERAL 6");
});

test("sem itens reconhecidos devolve aviso, nunca item inventado", () => {
  const out = parseShoppingList([L("LISTA DE COMPRAS"), L("PAGINA 1")]);
  assert.equal(out.items.length, 0);
  assert.ok(out.warnings.some((w) => /Nenhum item/i.test(w)));
});

test("a prévia conferida é aceita pelo schema de requisição de insumos", () => {
  const out = parseShoppingList([L("CHAPAS"), L("CHAPA MDF 15MM 2700 X 1800  3 UN")]);
  const body = createRequisitionSchema.parse({ kind: "INSUMOS", projectId: "p1", submit: false, items: out.items });
  assert.equal(body.kind, "INSUMOS");
  assert.equal(body.items[0].supplyType, "INSUMO");
  assert.equal(body.items[0].length, 2700);
});

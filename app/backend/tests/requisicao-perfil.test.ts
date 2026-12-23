/** Perfil na requisição de peças: na folha, o tamanho vem logo depois do tipo (a linha corta no fim). */
import assert from "node:assert/strict";
import test from "node:test";
import { pieceText } from "../src/modules/requisitions/requisitions.pdf";

const base = { quantity: 1, material: "Prata", thickness: 18, length: 2400, width: null, edgeFinish: null, note: null };

test("perfil: tipo, tamanho, código e o texto livre por último", () => {
  assert.equal(pieceText({ ...base, supplyType: "PERFIL", description: "Perfil Cava — porta do closet", pieceCode: "PRA1" }), "Perfil Cava · C 2400 × E 18 mm · PRA1 · porta do closet");
  assert.equal(pieceText({ ...base, supplyType: "PERFIL", description: "Perfil Gola" }), "Perfil Gola · C 2400 × E 18 mm");
});

test("peça comum continua como era", () => {
  assert.equal(pieceText({ ...base, description: "BANDEIROLA", pieceCode: "PRA1" }), "PRA1 BANDEIROLA · C 2400 × E 18 mm");
});

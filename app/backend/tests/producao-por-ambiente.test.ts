/**
 * Produção por ambiente: a lista vem do orçamento aceito e das peças, e cada
 * ambiente tem situação, datas e peças prontas.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { roomDates, roomKey, roomPieces, roomsSummary, suggestedRooms } from "../src/modules/production/rooms.rules";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

test("ambientes: os do orçamento primeiro, depois os das peças, sem repetir por maiúscula, acento ou espaço", () => {
  assert.equal(roomKey("  Cozinha  Gourmet "), "cozinha gourmet");
  assert.equal(roomKey("Lavanderia"), roomKey("LAVANDERÍA"));
  assert.deepEqual(suggestedRooms(["Cozinha", "Suíte Master", null, ""], ["suite master", "Banheiro", "cozinha", "  "]), ["Cozinha", "Suíte Master", "Banheiro"]);
});

test("peças do ambiente: sem as canceladas, prontas = passaram por todos os setores", () => {
  const items = [
    { ambiente: "Cozinha", status: "DONE" },
    { ambiente: "cozinha", status: "IN_PROGRESS" },
    { ambiente: "Cozinha", status: "CANCELLED" },
    { ambiente: "Quarto", status: "DONE" },
    { ambiente: null, status: "DONE" },
  ];
  assert.deepEqual(roomPieces("Cozinha", items), { total: 2, done: 1 });
  assert.deepEqual(roomPieces("Sala", items), { total: 0, done: 0 });
});

test("datas: início na primeira vez em andamento, conclusão ao concluir; voltar a parado limpa", () => {
  const now = d("2026-12-22");
  const started = roomDates({ status: "PENDING", startedAt: null, completedAt: null }, "IN_PROGRESS", now);
  assert.deepEqual(started, { startedAt: now, completedAt: null });
  const done = roomDates({ status: "IN_PROGRESS", startedAt: d("2026-12-10"), completedAt: null }, "DONE", now);
  assert.deepEqual(done, { startedAt: d("2026-12-10"), completedAt: now });
  assert.deepEqual(roomDates({ status: "DONE", startedAt: d("2026-12-10"), completedAt: now }, "PENDING", now), { startedAt: null, completedAt: null });
});

test("resumo do pedido por situação", () => {
  assert.deepEqual(roomsSummary([{ status: "DONE" }, { status: "IN_PROGRESS" }, { status: "PENDING" }, { status: "PENDING" }]), { total: 4, pending: 2, inProgress: 1, done: 1 });
});

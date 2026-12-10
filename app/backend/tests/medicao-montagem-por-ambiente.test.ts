/**
 * Cobertura da medição por ambiente e prazo próprio de cada ambiente da
 * montagem.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { roomCoverage } from "../src/modules/fieldwork/room-coverage.rules";
import { assemblyRoomState, lateRoomNames, roomDeadline } from "../src/modules/agenda/assembly-room.rules";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
/** "agora" ao meio-dia em Fortaleza (15h UTC) */
const at = (s: string) => new Date(`${s}T15:00:00Z`);

test("cobertura: ambiente medido pelo vínculo, pelo nome e medida sem cadastro", () => {
  const r = roomCoverage(
    [
      { id: "r1", name: "Cozinha" },
      { id: "r2", name: "Sala" },
      { id: "r3", name: "Suíte" },
    ],
    [
      { roomId: "r1", name: "Cozinha", createdAt: d("2026-12-01") },
      { roomId: null, name: "sala", createdAt: d("2026-11-20"), doneAt: d("2026-11-21") },
      { roomId: null, name: "Lavabo", createdAt: d("2026-12-02") },
    ]
  );
  assert.deepEqual(r.rooms.map((x) => [x.name, x.measured]), [["Cozinha", true], ["Sala", true], ["Suíte", false], ["Lavabo", true]]);
  assert.deepEqual(r.missing, ["Suíte"]);
  assert.equal(r.measuredCount, 3);
  assert.equal(r.rooms[1].measuredAt?.toISOString().slice(0, 10), "2026-11-21");
});

test("cobertura: versão antiga, visita cancelada e medida repetida não contam duas vezes", () => {
  const r = roomCoverage(
    [{ id: "r1", name: "Cozinha" }],
    [
      { roomId: "r1", name: "Cozinha", supersededById: "v2", createdAt: d("2026-11-01") },
      { roomId: "r1", name: "Cozinha", supersededById: null, createdAt: d("2026-11-10") },
      { roomId: "r1", name: "Cozinha", visitStatus: "CANCELLED", createdAt: d("2026-11-09") },
    ]
  );
  assert.equal(r.measuredCount, 1);
  assert.equal(r.rooms[0].measuredAt?.toISOString().slice(0, 10), "2026-11-10");
});

test("ambiente da montagem: prazo especial manda e o atraso é por dia", () => {
  assert.equal(roomDeadline({ scheduledFor: d("2026-12-10"), dueAt: d("2026-12-15") })?.toISOString().slice(0, 10), "2026-12-15");
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: null, doneAt: null }, at("2026-12-10")), "HOJE");
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: null, doneAt: null }, at("2026-12-11")), "ATRASADO");
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: d("2026-12-15"), doneAt: null }, at("2026-12-12")), "PENDENTE");
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: d("2026-12-15"), doneAt: new Date() }, at("2026-12-20")), "CONCLUIDO");
});

test("ambientes atrasados da montagem saem pelo nome", () => {
  const rooms = [
    { name: "Cozinha", scheduledFor: d("2026-12-09"), dueAt: null, doneAt: null },
    { name: "Sala", scheduledFor: d("2026-12-11"), dueAt: null, doneAt: null },
    { name: "Suíte", scheduledFor: d("2026-12-01"), dueAt: null, doneAt: d("2026-12-02") },
  ];
  assert.deepEqual(lateRoomNames(rooms, at("2026-12-10")), ["Cozinha"]);
});

test("atraso do ambiente segue o dia de Fortaleza, não o do servidor", () => {
  // 10/12 às 23:30 em Fortaleza já é 11/12 em UTC: o ambiente de hoje ainda é "Hoje"
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: null, doneAt: null }, new Date("2026-12-11T02:30:00Z")), "HOJE");
  assert.equal(assemblyRoomState({ scheduledFor: d("2026-12-10"), dueAt: null, doneAt: null }, new Date("2026-12-11T03:30:00Z")), "ATRASADO");
});

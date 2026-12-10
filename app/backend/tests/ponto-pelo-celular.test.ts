/**
 * Regras do ponto batido pelo próprio colaborador: sequência do dia,
 * bloqueio de repetição e liberação individual.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { nextSelfPunchKind, selfPunchGap, selfTimeclockBlockReason } from "../src/modules/hr/self-timeclock.rules";

const at = (s: string) => new Date(`${s}Z`);

test("ponto pelo celular: tipo segue a ordem do dia e alterna depois da saída", () => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ timestamp: at(`2026-12-10T0${i}:00:00`), kind: "IN" as const }));
  assert.deepEqual(
    entries.map((_, i) => nextSelfPunchKind(entries.slice(0, i))),
    ["IN", "BREAK_OUT", "BREAK_IN", "OUT", "IN", "OUT", "IN", "OUT"]
  );
});

test("ponto pelo celular: clique repetido é bloqueado por poucos minutos", () => {
  const entries = [{ timestamp: at("2026-12-10T11:00:00"), kind: "IN" as const }];
  const blocked = selfPunchGap(at("2026-12-10T11:01:00"), entries);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.waitMinutes, 1);
  assert.equal(blocked.retryAt?.toISOString(), "2026-12-10T11:02:00.000Z");

  assert.equal(selfPunchGap(at("2026-12-10T11:02:00"), entries).allowed, true);
  assert.equal(selfPunchGap(at("2026-12-10T11:10:00"), entries).allowed, true);
});

test("ponto pelo celular: marcação futura não libera outra batida antes da hora", () => {
  const entries = [{ timestamp: at("2026-12-10T12:00:00"), kind: "IN" as const }];
  assert.equal(selfPunchGap(at("2026-12-10T11:59:00"), entries).allowed, false);
});

test("ponto pelo celular: só libera ficha ativa e liberada pelo RH", () => {
  assert.equal(
    selfTimeclockBlockReason({ status: "ACTIVE", selfTimeclockEnabled: true, terminatedAt: null }),
    null
  );
  assert.match(
    selfTimeclockBlockReason({ status: "ACTIVE", selfTimeclockEnabled: false, terminatedAt: null }) ?? "",
    /não foi liberado/
  );
  assert.match(
    selfTimeclockBlockReason({ status: "ON_LEAVE", selfTimeclockEnabled: true, terminatedAt: null }) ?? "",
    /não está ativa/
  );
  assert.match(
    selfTimeclockBlockReason({ status: "ACTIVE", selfTimeclockEnabled: true, terminatedAt: at("2026-12-01T00:00:00") }) ?? "",
    /desligada/
  );
});

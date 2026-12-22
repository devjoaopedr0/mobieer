/**
 * Produção por ambiente: a loja muitas vezes faz um ambiente de cada vez
 * (cozinha primeiro, depois os quartos). Cada ambiente do pedido tem a própria
 * situação e a etapa em que está; as peças contam pelo campo "ambiente".
 * Regras puras, sem banco.
 */
import { FRONT_STATUSES, FRONT_STATUS_LABEL, frontDates, frontDaysLate, type FrontStatus } from "./fronts.rules";

export const ROOM_STATUSES = FRONT_STATUSES;
export type RoomStatus = FrontStatus;
export const ROOM_STATUS_LABEL = FRONT_STATUS_LABEL;
export const roomDates = frontDates;
export const roomDaysLate = frontDaysLate;

/** Nome comparável: "Cozinha ", "cozinha" e "COZINHA" são o mesmo ambiente. */
export const roomKey = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Ambientes do pedido: os do orçamento aceito primeiro (na ordem dele), depois os que só aparecem nas peças. */
export function suggestedRooms(quoteRooms: (string | null | undefined)[], itemRooms: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of [...quoteRooms, ...itemRooms]) {
    const name = (r ?? "").replace(/\s+/g, " ").trim();
    const k = roomKey(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(name.slice(0, 120));
  }
  return out;
}

/** Peças do ambiente: total (sem as canceladas) e quantas já passaram por todos os setores. */
export function roomPieces(room: string, items: { ambiente: string | null; status: string }[]) {
  const k = roomKey(room);
  const mine = items.filter((i) => i.status !== "CANCELLED" && roomKey(i.ambiente) === k);
  return { total: mine.length, done: mine.filter((i) => i.status === "DONE").length };
}

/** Resumo do pedido: quantos ambientes em cada situação. */
export function roomsSummary(rooms: { status: string }[]) {
  const count = (s: RoomStatus) => rooms.filter((r) => r.status === s).length;
  return { total: rooms.length, pending: count("PENDING"), inProgress: count("IN_PROGRESS"), done: count("DONE") };
}

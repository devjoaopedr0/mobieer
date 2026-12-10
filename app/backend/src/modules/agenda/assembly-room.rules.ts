/**
 * Situação de cada ambiente de uma montagem. O ambiente tem data prevista e
 * prazo especial próprios; sem prazo especial, vale a data prevista. O atraso
 * é por dia: venceu ontem = atrasado hoje, mesmo que a montagem inteira ainda
 * esteja dentro do prazo.
 */

export type AssemblyRoomState = "PENDENTE" | "HOJE" | "ATRASADO" | "CONCLUIDO";

export const ASSEMBLY_ROOM_LABEL: Record<AssemblyRoomState, string> = {
  PENDENTE: "Previsto",
  HOJE: "Hoje",
  ATRASADO: "Atrasado",
  CONCLUIDO: "Concluído",
};

export type RoomDeadline = {
  scheduledFor: Date | null;
  dueAt: Date | null;
  doneAt: Date | null;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Data que manda no atraso: prazo especial; se não houver, a data prevista. */
export const roomDeadline = (r: Pick<RoomDeadline, "scheduledFor" | "dueAt">) => r.dueAt ?? r.scheduledFor;

export function assemblyRoomState(room: RoomDeadline, now: Date): AssemblyRoomState {
  if (room.doneAt) return "CONCLUIDO";
  const deadline = roomDeadline(room);
  if (!deadline) return "PENDENTE";
  const today = startOfDay(now);
  if (today > startOfDay(deadline)) return "ATRASADO";
  if (today === startOfDay(room.scheduledFor ?? deadline)) return "HOJE";
  return "PENDENTE";
}

/** Nomes dos ambientes atrasados de uma montagem (para o alerta da linha). */
export function lateRoomNames(rooms: (RoomDeadline & { name: string })[], now: Date) {
  return rooms.filter((r) => assemblyRoomState(r, now) === "ATRASADO").map((r) => r.name);
}

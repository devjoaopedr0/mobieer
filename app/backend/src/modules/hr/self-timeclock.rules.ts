/**
 * Regras do ponto batido pelo próprio colaborador no celular.
 *
 * O tipo da marcação é decidido pelo servidor, na ordem do dia (entrada,
 * intervalo, volta e saída), como na importação do relógio. O cliente não
 * escolhe o tipo: isso evita uma batida fora de sequência por engano.
 */
import type { TimeEntryKind } from "@prisma/client";

export const SELF_PUNCH_MIN_GAP_MINUTES = 2;

const FIRST_PUNCHES: TimeEntryKind[] = ["IN", "BREAK_OUT", "BREAK_IN", "OUT"];

export type SelfPunchEntry = { timestamp: Date; kind: TimeEntryKind };

/** Próximo tipo: entrada, saída do intervalo, volta e saída; depois alterna entrada/saída. */
export function nextSelfPunchKind(entries: SelfPunchEntry[]): TimeEntryKind {
  const count = entries.length;
  if (count < FIRST_PUNCHES.length) return FIRST_PUNCHES[count];
  return count % 2 === 0 ? "IN" : "OUT";
}

/** Motivo para o colaborador não poder bater ponto agora (null = liberado). */
export function selfTimeclockBlockReason(employee: {
  status: string;
  selfTimeclockEnabled: boolean;
  terminatedAt: Date | null;
}): string | null {
  if (employee.terminatedAt) return "Sua ficha está desligada. Fale com o RH.";
  if (employee.status !== "ACTIVE") return "Sua ficha não está ativa. Fale com o RH.";
  if (!employee.selfTimeclockEnabled) return "O ponto pelo celular ainda não foi liberado pelo RH.";
  return null;
}

/** Impede batidas repetidas em poucos minutos (clique duplo, internet instável etc.). */
export function selfPunchGap(
  now: Date,
  entries: SelfPunchEntry[],
  minGapMinutes = SELF_PUNCH_MIN_GAP_MINUTES
): { allowed: boolean; waitMinutes: number; lastAt: Date | null; retryAt: Date | null } {
  if (entries.length === 0) return { allowed: true, waitMinutes: 0, lastAt: null, retryAt: null };
  const last = entries.reduce((a, b) => (a.timestamp.getTime() >= b.timestamp.getTime() ? a : b));
  const requiredMs = Math.max(0, minGapMinutes) * 60000;
  const elapsedMs = now.getTime() - last.timestamp.getTime();
  if (elapsedMs >= requiredMs) return { allowed: true, waitMinutes: 0, lastAt: last.timestamp, retryAt: null };
  const remainingMs = requiredMs - elapsedMs;
  return {
    allowed: false,
    waitMinutes: Math.max(1, Math.ceil(remainingMs / 60000)),
    lastAt: last.timestamp,
    retryAt: new Date(now.getTime() + remainingMs),
  };
}

/**
 * Cobertura da medição por ambiente. A medida é registrada em
 * MeasurementRoom (ligada ao ProjectRoom quando veio do cadastro); aqui só
 * comparamos o que o projeto tem com o que já foi medido, sem inventar
 * ambiente que não existe.
 */

export type CoverageRoom = { id: string | null; name: string };

export type MeasurementRoomLike = {
  roomId: string | null;
  name: string;
  /** versão atual: supersededById nulo */
  supersededById?: string | null;
  /** status da visita de medição (CANCELLED não conta) */
  visitStatus?: string;
  visitId?: string;
  doneAt?: Date | null;
  createdAt?: Date | null;
};

export type RoomCoverageItem = {
  id: string | null;
  name: string;
  measured: boolean;
  measuredAt: Date | null;
  visitId: string | null;
};

const normalize = (name: string) => name.trim().toLowerCase();

/**
 * Para cada ambiente do projeto, diz se já tem medida. Casa primeiro pelo
 * vínculo (roomId) e, quando a medida foi digitada à mão, pelo nome.
 */
export function roomCoverage(projectRooms: CoverageRoom[], measures: MeasurementRoomLike[]) {
  const current = measures.filter((m) => !m.supersededById && m.visitStatus !== "CANCELLED");
  const used = new Set<number>();

  const rooms: RoomCoverageItem[] = projectRooms.map((room) => {
    const index = current.findIndex((m, i) => {
      if (used.has(i)) return false;
      return room.id ? m.roomId === room.id : normalize(m.name) === normalize(room.name);
    });
    // medida antiga sem vínculo: aceita pelo nome também quando o ambiente tem id
    const fallback = index < 0
      ? current.findIndex((m, i) => !used.has(i) && normalize(m.name) === normalize(room.name))
      : index;
    const found = fallback >= 0 ? fallback : -1;
    if (found >= 0) used.add(found);
    const m = found >= 0 ? current[found] : null;
    return {
      id: room.id,
      name: room.name,
      measured: Boolean(m),
      measuredAt: m?.doneAt ?? m?.createdAt ?? null,
      visitId: m?.visitId ?? null,
    };
  });

  // medidas que não têm ambiente cadastrado também aparecem (não somem da tela)
  const extra: RoomCoverageItem[] = current
    .map((m, i) => ({ m, i }))
    .filter(({ i }) => !used.has(i))
    .map(({ m }) => ({ id: m.roomId, name: m.name, measured: true, measuredAt: m.doneAt ?? m.createdAt ?? null, visitId: m.visitId ?? null }));

  const all = [...rooms, ...extra];
  const missing = all.filter((r) => !r.measured).map((r) => r.name);
  return {
    rooms: all,
    measuredCount: all.filter((r) => r.measured).length,
    missingCount: missing.length,
    missing,
  };
}

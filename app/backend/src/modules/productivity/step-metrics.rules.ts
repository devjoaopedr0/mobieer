/**
 * Produção por etapa no mês: quantas peças passaram pelo corte, pela fita de
 * borda, pela furação… e quem fez. Junta as duas formas de apontar: a leitura
 * do setor no chão de fábrica e o roteiro da peça (etapa marcada como feita).
 */

export type StepDone = {
  /** chave da etapa: o setor (CORTE, FITA_BORDA…) ou o nome da etapa do roteiro */
  key: string;
  label: string;
  /** ordem de exibição (a do processo) */
  order: number;
  itemId: string;
  /** unidades da peça (quantidade da linha) */
  units: number;
  person: string | null;
};

export type StepMetric = {
  key: string;
  label: string;
  /** peças (linhas) concluídas na etapa */
  pieces: number;
  /** unidades: a quantidade de cada peça somada */
  units: number;
  people: { name: string; pieces: number; units: number }[];
};

/** Nome normalizado: "02 Corte" e "corte" do roteiro caem na mesma linha que o setor Corte. */
export const stepKeyOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^\d+\s*[-.)]?\s*/, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");

export function stepMetrics(rows: StepDone[]): StepMetric[] {
  const by = new Map<string, { m: StepMetric; order: number; seen: Set<string>; people: Map<string, { name: string; pieces: number; units: number; seen: Set<string> }> }>();
  for (const r of rows) {
    const g = by.get(r.key) ?? { m: { key: r.key, label: r.label, pieces: 0, units: 0, people: [] }, order: r.order, seen: new Set<string>(), people: new Map() };
    g.order = Math.min(g.order, r.order);
    // a mesma peça apontada duas vezes na mesma etapa (setor e roteiro) conta uma vez
    if (!g.seen.has(r.itemId)) {
      g.seen.add(r.itemId);
      g.m.pieces++;
      g.m.units += r.units;
    }
    const name = r.person ?? "Sem nome";
    const p = g.people.get(name) ?? { name, pieces: 0, units: 0, seen: new Set<string>() };
    if (!p.seen.has(r.itemId)) {
      p.seen.add(r.itemId);
      p.pieces++;
      p.units += r.units;
    }
    g.people.set(name, p);
    by.set(r.key, g);
  }
  return [...by.values()]
    .sort((a, b) => a.order - b.order || a.m.label.localeCompare(b.m.label))
    .map((g) => ({ ...g.m, people: [...g.people.values()].map(({ seen: _s, ...p }) => p).sort((a, b) => b.pieces - a.pieces) }));
}

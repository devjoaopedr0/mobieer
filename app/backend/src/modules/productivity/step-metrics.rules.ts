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
  /** quanto a peça mede nesta etapa (m² no corte, metros na fita); null = sem medida; ausente = etapa sem medida */
  measure?: number | null;
};

export type StepMetric = {
  key: string;
  label: string;
  /** peças (linhas) concluídas na etapa */
  pieces: number;
  /** unidades: a quantidade de cada peça somada */
  units: number;
  /** m² cortados ou metros de fita; null nas etapas que não se medem assim */
  measure: { unit: "m²" | "m"; total: number; missing: number } | null;
  people: { name: string; pieces: number; units: number }[];
};

/** Unidade de medida de cada setor (só corte e fita de borda têm). */
export const STEP_UNIT: Record<string, "m²" | "m"> = { CORTE: "m²", FITA_BORDA: "m" };

/** Acima disto (mm) o segundo número é largura; até aqui, só pode ser espessura ("700 × 15 mm"). */
const MAX_THICKNESS_MM = 40;

/** Área em m² (peça × quantidade) a partir do texto da etiqueta: "720 × 560 × 15 mm". */
export function areaFromMeasures(medidas: string | null | undefined, units: number): number | null {
  const dims = (medidas ?? "").replace(/mm\s*$/i, "").split(/[×xX]/).map((v) => v.trim());
  if ((dims.length !== 2 && dims.length !== 3) || !dims.every((v) => /^\d+(?:[.,]\d+)?$/.test(v))) return null;
  const [a, b] = dims.map((v) => Number(v.replace(",", ".")));
  if (!(a > 0 && b > 0) || (dims.length === 2 && b <= MAX_THICKNESS_MM)) return null;
  return (a * b * units) / 1_000_000;
}

type EdgePiece = { descricao?: string | null; referencia?: string | null; ambiente?: string | null; medidas?: string | null; fita?: string | null };
const edgeKey = (p: EdgePiece) =>
  [p.referencia, p.descricao, p.ambiente, p.medidas, p.fita].map((v) => (v ?? "").trim().toLowerCase()).join("|");

/**
 * Metros de fita por unidade das peças de uma importação do Promob. Peças
 * iguais (mesma descrição, ambiente, medidas e fita) usam a média entre elas.
 */
export function edgeIndex(pieces: (EdgePiece & { quantidade?: number | null; fitaM?: number | null })[]) {
  const by = new Map<string, { meters: number; units: number }>();
  for (const p of pieces) {
    if (typeof p.fitaM !== "number") continue;
    const cur = by.get(edgeKey(p)) ?? { meters: 0, units: 0 };
    cur.meters += p.fitaM;
    cur.units += p.quantidade || 1;
    by.set(edgeKey(p), cur);
  }
  return (item: EdgePiece, units: number): number | null => {
    const hit = by.get(edgeKey(item));
    return hit ? (hit.meters / hit.units) * units : null;
  };
}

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
    const g = by.get(r.key) ?? { m: { key: r.key, label: r.label, pieces: 0, units: 0, measure: STEP_UNIT[r.key] ? { unit: STEP_UNIT[r.key], total: 0, missing: 0 } : null, people: [] }, order: r.order, seen: new Set<string>(), people: new Map() };
    g.order = Math.min(g.order, r.order);
    // a mesma peça apontada duas vezes na mesma etapa (setor e roteiro) conta uma vez
    if (!g.seen.has(r.itemId)) {
      g.seen.add(r.itemId);
      g.m.pieces++;
      g.m.units += r.units;
      if (g.m.measure) {
        if (r.measure == null) g.m.measure.missing++;
        else g.m.measure.total += r.measure;
      }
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
    .map((g) => ({ ...g.m, measure: g.m.measure && { ...g.m.measure, total: Math.round(g.m.measure.total * 100) / 100 }, people: [...g.people.values()].map(({ seen: _s, ...p }) => p).sort((a, b) => b.pieces - a.pieces) }));
}

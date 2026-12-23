import type { DocBlock } from "@/components/contract-editor";

/** Datas do contrato: mudam todo dia, então não contam como "mudou no sistema". */
export const DATE_FIELDS = new Set(["contrato.data", "contrato.dataExtenso"]);

/** Texto salvo reaberto: a data passa a ser a de hoje, menos a que alguém escreveu à mão. */
export function withToday(doc: DocBlock[], values: Record<string, string>): DocBlock[] {
  return doc.map((b) => {
    if (b.t === "table") return b;
    return {
      ...b,
      runs: b.runs.map((r) => {
        const now = r.f && DATE_FIELDS.has(r.f) ? values[r.f] : undefined;
        return !now || r.text !== (r.v ?? "") ? r : { ...r, text: now, v: now };
      }),
    };
  });
}

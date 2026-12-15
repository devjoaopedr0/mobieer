/**
 * Lista de compras ("ListaCompra") em PDF -> itens de uma requisição de
 * insumos. Regras puras, sem banco e sem PDF: recebe as linhas posicionadas
 * extraídas por `extractPdfLines` e devolve uma prévia editável.
 *
 * A extração de PDF não alinha as colunas, então nada é salvo automaticamente:
 * a prévia volta com o texto original de cada linha e avisos do que não foi
 * possível reconhecer. A confirmação acontece na tela de requisição.
 */
import { Unit } from "@prisma/client";
import type { PdfLine } from "../promob/promob.pdf";
import { SUPPLY_TYPES } from "./requisitions.schema";

export type ShoppingListItem = {
  description: string;
  supplyType: (typeof SUPPLY_TYPES)[number];
  quantity: number;
  unit: Unit;
  material: string | null;
  length: number | null;
  width: number | null;
  thickness: number | null;
  edgeFinish: string | null;
  room: string | null;
  note: string | null;
  observation: string | null;
};

export type ShoppingListPreviewItem = ShoppingListItem & {
  /** texto original da linha, para conferir o que a máquina entendeu */
  raw: string;
  page: number;
  line: number;
  warnings: string[];
};

export type ShoppingListPreview = {
  items: ShoppingListPreviewItem[];
  warnings: string[];
  groups: string[];
  lines: number;
};

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/²/g, "2").toLowerCase().replace(/\s+/g, " ").trim();

const lineText = (l: PdfLine) => l.cells.map((c) => c.s).join(" ").replace(/\s+/g, " ").trim();

/** Número brasileiro ou americano: 1.800, 1,8, 2700. */
function num(s: string | undefined | null): number | null {
  if (!s) return null;
  const clean = s.replace(/\s/g, "").replace(",", ".");
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

/** Medidas abaixo de 30 são metros (2,7 x 1,8); acima, milímetros (2700 x 1800). */
function toMm(n: number | null): number | null {
  if (n == null || n <= 0) return null;
  const mm = n <= 30 ? Math.round(n * 1000) : Math.round(n);
  return mm > 0 && mm <= 100000 ? mm : null;
}

const GROUP_WORDS: { test: RegExp; type: ShoppingListItem["supplyType"]; label: string }[] = [
  { test: /^(chapas?|pain[eé]is|mdf|mdp|compensados?|osb)\b/, type: "INSUMO", label: "Chapas" },
  { test: /^(bordas?|fitas?|tiras?)\b/, type: "INSUMO", label: "Bordas e fitas" },
  { test: /^(ferragens?)\b/, type: "FERRAGEM", label: "Ferragens" },
  { test: /^(acess[oó]rios?)\b/, type: "ACESSORIOS", label: "Acessórios" },
  { test: /^(puxadores?|alcas?)\b/, type: "PUXADOR", label: "Puxadores" },
  { test: /^(metalon|perfis?|tubos?)\b/, type: "METALON", label: "Metalon e perfis" },
  { test: /^(vidros?|espelhos?)\b/, type: "VIDRO", label: "Vidros e espelhos" },
  { test: /^(insumos?|materiais)\b/, type: "INSUMO", label: "Insumos" },
];

const TYPE_WORDS: { test: RegExp; type: ShoppingListItem["supplyType"] }[] = [
  { test: /\bpuxad|\balca\b|\balcao\b/, type: "PUXADOR" },
  { test: /\bdobradi|\bcorredi|\btrilho|\bparafus|\bferragem|\bchumbador|\bsuporte\b/, type: "FERRAGEM" },
  { test: /\bfita\s+de\s+borda|\bborda\b|\babs\b|\bpvc\s+de\s+borda/, type: "INSUMO" },
  { test: /\bmdf\b|\bmdp\b|\bcompensad|\bosb\b|\bchapa\b|\blaminad|\bmadeira\b|\bmelamin/, type: "INSUMO" },
  { test: /\bvidro\b|\bespelho\b/, type: "VIDRO" },
  { test: /\bmetalon\b|\bperfil\b|\btubo\b/, type: "METALON" },
  { test: /\b(acessorio|torneira|pia|maçaneta|macaneta|fechadura)\b/, type: "ACESSORIOS" },
];

const HEADER_WORDS = /\b(descricao|quantidade|qtd|unidade|un|valor|preco|item|referencia|dimensoes|total|subtotal|lista\s+de\s+compras|lista\s+compra|data|cliente|obra|pagina)\b/;

function classify(group: ShoppingListItem["supplyType"] | null, text: string): ShoppingListItem["supplyType"] {
  const specific = TYPE_WORDS.find((w) => w.test.test(text))?.type ?? null;
  // puxador/vidro/metalon têm tipo próprio mesmo quando vêm depois de um
  // cabeçalho genérico ("Ferragens", "Insumos")
  if (specific && ["PUXADOR", "VIDRO", "METALON"].includes(specific)) return specific;
  return group ?? specific ?? "OUTRO";
}

function groupOf(text: string): { type: ShoppingListItem["supplyType"] | null; label: string | null } {
  const g = GROUP_WORDS.find((w) => w.test.test(text));
  return g ? { type: g.type, label: g.label } : { type: null, label: null };
}

function quantityOf(text: string, warnings: string[]): { quantity: number; unit: Unit; raw: string | null } {
  // Medidas não são quantidade: tirá-las evita confundir "2,7 X 1,8" com "2,7 UN".
  const semMedidas = text
    .replace(/\d{1,6}(?:[.,]\d{1,4})?\s*[xX×]\s*\d{1,6}(?:[.,]\d{1,4})?/g, " ")
    .replace(/\d{1,6}(?:[.,]\d{1,4})?\s*mm\b/gi, " ");
  // "4 UN", "50 M", "0,5 M2", "2 CX", "12 PCS" — a unidade vem junto do número.
  const m = semMedidas.match(/(?:^|\s)(\d{1,6}(?:[.,]\d{1,4})?)\s*(m2|m²|un|pcs?|pc|rol|rolo|cx|caixa|pct|kg|l|m)\b/i);
  let q = m ? num(m[1]) : null;
  let unitRaw = m?.[2]?.toUpperCase().replace("²", "2") ?? null;
  let inferredRaw: string | null = null;
  if (q == null) {
    // sem unidade explícita: primeiro número que sobrou (a coluna de quantidade)
    const first = semMedidas.match(/(?:^|\s)(\d{1,6}(?:[.,]\d{1,4})?)(?:\s|$)/);
    q = first ? num(first[1]) : null;
    inferredRaw = first ? first[1] : null;
    if (q != null) warnings.push("Quantidade presumida do primeiro número da linha — confira");
  }
  if (q == null || q <= 0) {
    warnings.push("Sem quantidade legível — preencha 1 se estiver certo");
    q = 1;
  }
  if (q > 100000) {
    warnings.push("Quantidade muito alta — confira");
    q = 100000;
  }
  if (!Number.isInteger(q)) {
    const rounded = Math.ceil(q);
    warnings.push(`Quantidade ${q} arredondada para ${rounded} (o pedido usa inteiros)`);
    q = rounded;
  }
  const unit: Unit =
    unitRaw === "M" || unitRaw === "M2" || unitRaw === "ROL" || unitRaw === "ROLO"
      ? Unit.METER
      : unitRaw === "CX" || unitRaw === "CAIXA"
        ? Unit.BOX
        : unitRaw === "PCT"
          ? Unit.PACKAGE
          : unitRaw === "KG"
            ? Unit.KILO
            : unitRaw === "L"
              ? Unit.LITER
              : Unit.UNIT;
  return { quantity: q, unit, raw: m ? `${m[1]} ${m[2]}` : inferredRaw };
}

function dimensionsOf(text: string): { length: number | null; width: number | null; thickness: number | null } {
  const pair = text.match(/(\d{1,6}(?:[.,]\d{1,3})?)\s*[xX×]\s*(\d{1,6}(?:[.,]\d{1,3})?)/);
  const esp = text.match(/(?:espessura|esp\.?|\be\b)\s*[:=]?\s*(\d{1,4}(?:[.,]\d{1,3})?)\s*mm?/i) ?? text.match(/(\d{1,4}(?:[.,]\d{1,3})?)\s*mm\b/i);
  return {
    length: toMm(num(pair?.[1])),
    width: toMm(num(pair?.[2])),
    thickness: num(esp?.[1]) != null && num(esp![1])! > 0 && num(esp![1])! <= 10000 ? num(esp![1]) : null,
  };
}

function materialOf(text: string): string | null {
  const upper = text.toUpperCase();
  const known = ["MDF", "MDP", "OSB", "COMPENSADO", "LAMINADO", "MELAMINA", "PINUS", "EUCALIPTO", "VIDRO", "ESPELHO", "ALUMINIO", "ACO", "INOX", "PVC", "ACRILICO"];
  return known.find((k) => upper.includes(k)) ?? null;
}

function roomOf(text: string): string | null {
  const m = text.match(/\bambiente\s*[:=]\s*([^|,;]{2,60})/i) ?? text.match(/^([a-zà-ÿ ]{3,40})\s*[-:]\s*.{3,}/i);
  return m ? m[1].trim().slice(0, 120) : null;
}

function cleanDescription(raw: string, qtyRaw: string | null): string {
  let s = raw.replace(/\s+/g, " ").trim();
  if (qtyRaw) {
    const escaped = qtyRaw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(escaped, "i"), " ");
  }
  s = s.replace(/^[\s,:;\-|]+/, "").replace(/\s{2,}/g, " ").trim();
  return s.slice(0, 500);
}

/**
 * Converte as linhas posicionadas do PDF em itens para conferência.
 * Linhas de cabeçalho, grupos e totais não viram item; o texto original
 * acompanha cada linha reconhecida e os avisos explicam o que foi presumido.
 */
export function parseShoppingList(lines: PdfLine[]): ShoppingListPreview {
  const warnings: string[] = [];
  const groups: string[] = [];
  const items: ShoppingListPreviewItem[] = [];
  let group: ShoppingListItem["supplyType"] | null = null;
  let groupLabel: string | null = null;

  lines.forEach((l, index) => {
    const raw = lineText(l);
    const text = norm(raw);
    if (!text || text.length < 3) return;
    const g = groupOf(text);
    if (g.type && !/\d/.test(text)) {
      group = g.type;
      groupLabel = g.label;
      if (!groups.includes(g.label!)) groups.push(g.label!);
      return;
    }
    // cabeçalho/rodapé: palavras de cabeçalho com no máximo números de página
    const foraCabecalho = text.replace(new RegExp(HEADER_WORDS.source, "gi"), " ").replace(/[\d\W_]+/g, "");
    if (HEADER_WORDS.test(text) && !foraCabecalho) return;
    if (/^(total|subtotal|total\s+geral)\b/.test(text)) return;

    const itemWarnings: string[] = [];
    const qty = quantityOf(text, itemWarnings);
    const type = classify(group, text);
    const dims = type === "INSUMO" || type === "VIDRO" || type === "METALON" ? dimensionsOf(text) : { length: null, width: null, thickness: null };
    const description = cleanDescription(raw, qty.raw);
    if (description.length < 2) {
      if (raw.trim()) warnings.push(`Linha ${index + 1} ignorada: sem descrição aproveitável`);
      return;
    }
    const isEdge = /\bborda\b|\bfita\b/.test(text) || groupLabel?.startsWith("Bordas");
    items.push({
      description,
      supplyType: type,
      quantity: qty.quantity,
      unit: isEdge && qty.unit === Unit.UNIT ? Unit.METER : qty.unit,
      material: materialOf(text),
      ...dims,
      edgeFinish: isEdge ? description.slice(0, 200) : null,
      room: roomOf(raw),
      note: null,
      observation: itemWarnings.length ? itemWarnings.join(" ") : null,
      raw: raw.slice(0, 600),
      page: l.page,
      line: index + 1,
      warnings: itemWarnings,
    });
  });

  if (!items.length) warnings.push("Nenhum item foi reconhecido. Confira se o PDF tem texto selecionável e é uma lista de compras.");
  return { items: items.slice(0, 200), warnings, groups, lines: lines.length };
}

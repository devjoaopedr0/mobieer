/**
 * Contrato por ambiente (pedido da loja, 22/12/2026): a venda com mais de um
 * ambiente pode sair num contrato só, como sempre, ou num contrato para cada
 * ambiente. Aqui fica a parte de cada ambiente no pedido, no desconto e nas
 * parcelas: somando os contratos, dá exatamente o orçamento. Regras puras.
 */
import type { ContractOrder } from "./contract-order";

/** "  Cozinha  Gourmet" e "cozinha gourmet" são o mesmo ambiente. */
export const roomKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Ambientes do pedido, na ordem; linhas com o mesmo nome ficam no mesmo contrato. */
export function roomsOf(items: { room: string }[]): string[] {
  const seen = new Map<string, string>();
  for (const it of items) if (!seen.has(roomKey(it.room))) seen.set(roomKey(it.room), it.room.trim());
  return [...seen.values()];
}

const cents = (n: number) => Math.round(n * 100);

/** Divide `total` (centavos) pelos pesos; as sobras do arredondamento vão para as maiores frações. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!(sum > 0)) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map((x) => Math.floor(x + 1e-9));
  let left = total - out.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => ({ i, f: x - out[i] })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left -= 1) out[order[k].i] += 1;
  return out;
}

/** Parcelas de cada ambiente: cada linha fecha no total do ambiente e cada coluna na parcela da venda. */
export function splitInstallments(amounts: number[], weights: number[]): number[][] {
  const sum = amounts.reduce((s, a) => s + a, 0);
  const targets = allocate(sum, weights);
  const rows = targets.slice(0, -1).map((target) => {
    let run = 0;
    let given = 0;
    return amounts.map((a) => {
      run += a;
      const upTo = sum > 0 ? Math.round((target * run) / sum) : 0;
      const part = upTo - given;
      given = upTo;
      return part;
    });
  });
  // o último ambiente fica com o que falta para completar cada parcela
  rows.push(amounts.map((a, k) => a - rows.reduce((s, r) => s + r[k], 0)));
  return rows;
}

const brl = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const GROUP: Record<string, string> = { ENTRADA: "Entrada", PARC: "Parcelas", SALDO: "Saldo" };

/** "Entrada: R$ 300,00 + Parcelas: 5x de R$ 140,00", a partir das parcelas do ambiente. */
export function conditionFrom(installments: { label: string; amount: number }[]): string {
  const groups = new Map<string, number[]>();
  for (const p of installments) {
    const name = p.label.replace(/\s*\d+(\/\d+)?$/, "").trim();
    groups.set(name, [...(groups.get(name) ?? []), p.amount]);
  }
  return [...groups]
    .map(([name, list]) => {
      const label = GROUP[name] ?? name.charAt(0) + name.slice(1).toLowerCase();
      if (list.length === 1) return `${label}: ${brl(list[0])}`;
      const same = list.every((v) => cents(v) === cents(list[0]));
      return same ? `${label}: ${list.length}x de ${brl(list[0])}` : `${label}: ${list.length}x, somando ${brl(list.reduce((s, v) => s + cents(v), 0) / 100)}`;
    })
    .join(" + ");
}

/** O pedido só com este ambiente, ou null quando ele não está no orçamento. */
export function roomOrder(o: ContractOrder, room: string): ContractOrder | null {
  const rooms = roomsOf(o.items);
  const at = rooms.findIndex((r) => roomKey(r) === roomKey(room));
  if (at < 0) return null;
  const weights = rooms.map((r) => o.items.filter((it) => roomKey(it.room) === roomKey(r)).reduce((s, it) => s + cents(it.total), 0));
  const total = allocate(cents(o.total), weights)[at];
  const parts = splitInstallments(o.installments.map((p) => cents(p.amount)), weights)[at];
  const installments = o.installments.map((p, i) => ({ ...p, amount: parts[i] / 100 })).filter((p) => p.amount > 0);
  return {
    ...o,
    items: o.items.filter((it) => roomKey(it.room) === roomKey(room)),
    subtotal: weights[at] / 100,
    discount: Math.max(0, weights[at] - total) / 100,
    total: total / 100,
    installments,
    // condição com valores é a da venda inteira: reescreve com os do ambiente ("50% na entrega" continua valendo)
    condition: installments.length && /R\$|\d,\d{2}(?!\d)/.test(o.condition) ? conditionFrom(installments) : o.condition,
  };
}

export type ContractScope = { room: string; quoteNumber: string } | null;

/** O contrato é deste escopo? null = o contrato com todos os ambientes. */
export function inScope(doc: { room: string | null; quoteNumber: string | null }, scope: ContractScope): boolean {
  if (!scope) return !doc.room;
  return !!doc.room && roomKey(doc.room) === roomKey(scope.room) && doc.quoteNumber === scope.quoteNumber;
}

/**
 * A mesma venda não vale em dois contratos: o contrato por ambiente tira o
 * inteiro, e o inteiro tira os por ambiente. `quoteNumbers`: orçamentos deste
 * contrato (vários projetos juntos têm mais de um).
 */
export function overlaps(doc: { room: string | null; quoteNumber: string | null }, scope: ContractScope, quoteNumbers: string[]): boolean {
  if (!!doc.room === !!scope) return false;
  // contrato antigo, sem orçamento no registro: é o do mesmo cliente e projeto
  return doc.quoteNumber ? quoteNumbers.includes(doc.quoteNumber) : !doc.room;
}

/** Motivo para não gerar: um contrato que sairia de cena já foi assinado. */
export function overlapBlock(others: { number: string | null; room: string | null; signed: boolean }[]): string | null {
  const signed = others.filter((d) => d.signed);
  if (!signed.length) return null;
  const list = signed.map((d) => `Nº ${d.number ?? "—"}${d.room ? ` (${d.room})` : ""}`).join(", ");
  return signed[0].room
    ? `Já há contrato por ambiente assinado: ${list}. Continue gerando um contrato por ambiente.`
    : `O contrato com todos os ambientes já tem assinatura: ${list}. Não dá para separar por ambiente.`;
}

/** Ambientes da venda que ainda não têm contrato. */
export const roomsMissing = (rooms: string[], done: string[]) => rooms.filter((r) => !done.some((d) => roomKey(d) === roomKey(r)));

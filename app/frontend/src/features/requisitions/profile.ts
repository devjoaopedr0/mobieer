/**
 * Perfil na requisição de peças (pedido da Jéssica, 22/12/2026). O tipo vai no
 * começo da descrição ("Perfil Cava — porta do aéreo"): sai igual na folha
 * impressa, no painel de corte e no detalhe.
 */
export const PROFILE_KINDS = [
  "Facetado", "Cava", "Gola", "Cabideiro Vesto", "Cabideiro simples",
  "Trilho único superior", "Trilho único inferior", "Trilho duplo superior", "Trilho duplo inferior",
];
export const PROFILE_COLORS = ["Prata", "Champanhe", "Dourado", "Branco", "Preto"];

export const profileDescription = (kind: string, text: string) => [`Perfil ${kind}`, text.trim()].filter(Boolean).join(" — ");

/** Volta o tipo e o texto livre; descrição fora do padrão fica inteira no texto. */
export function parseProfile(description: string): { kind: string; text: string } {
  const kind = PROFILE_KINDS.find((k) => description === `Perfil ${k}` || description.startsWith(`Perfil ${k} — `));
  return kind ? { kind, text: description.slice(`Perfil ${kind}`.length).replace(/^ — /, "") } : { kind: "", text: description };
}

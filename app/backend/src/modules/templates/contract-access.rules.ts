/**
 * Quem pode gerar ou editar o contrato (decisão da loja, nov/2026): quem
 * gerencia documentos, como antes; e quem faz orçamentos (consultor), só o do
 * próprio orçamento aceito, sem tocar no contrato de outra venda.
 */
export type ContractAccessFacts = {
  /** modelo do tipo CONTRATO; vazio quando a ação é só no texto salvo */
  templateType?: string | null;
  /** orçamentos aceitos (sem adendo) deste cliente e projeto */
  accepted: { id: string; number: string; mine: boolean }[];
  /** orçamento pedido na geração; vazio quando a ação é só no texto salvo */
  quoteId?: string | null;
  generating?: boolean;
  /** contrato atual deste cliente e projeto: o orçamento de onde saiu e se já tem assinatura */
  current: { quoteNumber: string | null; quoteMine: boolean; signed: boolean } | null;
};

/** Motivo para barrar, ou null quando pode. */
export function contractBlock(permissions: string[], f: ContractAccessFacts): string | null {
  if (permissions.includes("documents.manage")) return null;
  if (!permissions.includes("commercial.quotes.manage")) return "Sem permissão para gerar ou editar contrato";
  if (f.generating && f.templateType !== "CONTRATO") return "Você só pode gerar documento com modelo de contrato";
  if (!f.accepted.some((q) => q.mine)) return "Você só pode gerar ou editar o contrato do seu próprio orçamento aceito";
  if (f.generating && !f.accepted.some((q) => q.mine && q.id === f.quoteId)) return "Escolha o seu orçamento aceito deste cliente e projeto (adendo não gera contrato)";
  if (f.accepted.some((q) => !q.mine)) return "Este cliente e projeto têm venda de outra pessoa: peça o contrato ao Comercial";
  if (!f.current) return null;
  if (f.current.signed) return "O contrato atual já tem assinatura: peça a alteração ao Comercial";
  const number = f.generating ? f.accepted.find((q) => q.id === f.quoteId)?.number : null;
  const sameSale = f.current.quoteMine && f.accepted.some((q) => q.number === f.current!.quoteNumber) && (!number || number === f.current.quoteNumber);
  return sameSale ? null : "Já existe contrato de outra venda para este cliente e projeto, e ele seria substituído: peça ao Comercial";
}

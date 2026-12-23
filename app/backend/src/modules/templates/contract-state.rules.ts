/**
 * Situação do contrato na aba Contratos. Ela acompanha o orçamento de origem;
 * contrato sem orçamento só sai de "ativo" quando alguém o cancela na aba.
 */
export type ContractState = "ACTIVE" | "REPLACED" | "CANCELLED";

export function contractState(f: {
  /** situação do orçamento de origem; null quando não há */
  quoteStatus: string | null;
  /** outra versão do mesmo orçamento está aceita */
  otherVersionAccepted: boolean;
  /** cancelado direto na aba Contratos */
  cancelledByHand: boolean;
  /** trocado: o contrato inteiro virou um por ambiente, ou o contrário */
  swapped?: boolean;
}): ContractState {
  if (f.cancelledByHand) return "CANCELLED";
  if (f.swapped) return "REPLACED";
  if (f.quoteStatus !== "CANCELLED" && f.quoteStatus !== "REJECTED") return "ACTIVE";
  return f.otherVersionAccepted ? "REPLACED" : "CANCELLED";
}

/**
 * Motivo para não gerar contrato deste orçamento, ou null quando pode. A tela
 * só oferece o contrato no orçamento aceito, mas uma página aberta antes de a
 * versão nova ser aceita ainda aponta para a antiga, com valores que não valem.
 */
export function staleQuoteBlock(q: { number: string; version: number; status: string }, acceptedVersion: number | null): string | null {
  if (q.status !== "CANCELLED" && q.status !== "REJECTED") return null;
  if (acceptedVersion != null) return `A versão ${q.version} do orçamento ${q.number} foi substituída pela versão ${acceptedVersion}, que é a aceita. Abra a versão ${acceptedVersion} e gere o contrato por ela.`;
  return `O orçamento ${q.number} está ${q.status === "CANCELLED" ? "cancelado" : "recusado"}: não dá para gerar contrato dele.`;
}

/** Motivo para não cancelar direto na aba, ou null quando pode. */
export function directCancelBlock(state: ContractState, quoteStatus: string | null): string | null {
  if (state !== "ACTIVE") return "Este contrato já não está ativo";
  // com venda aceita, cancelar só o documento deixaria as parcelas no financeiro
  if (quoteStatus === "APPROVED") return "Este contrato tem venda aceita: cancele pelo orçamento, para tirar as parcelas do financeiro";
  return null;
}

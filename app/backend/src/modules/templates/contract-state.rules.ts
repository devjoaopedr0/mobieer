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

/** Motivo para não cancelar direto na aba, ou null quando pode. */
export function directCancelBlock(state: ContractState, quoteStatus: string | null): string | null {
  if (state !== "ACTIVE") return "Este contrato já não está ativo";
  // com venda aceita, cancelar só o documento deixaria as parcelas no financeiro
  if (quoteStatus === "APPROVED") return "Este contrato tem venda aceita: cancele pelo orçamento, para tirar as parcelas do financeiro";
  return null;
}

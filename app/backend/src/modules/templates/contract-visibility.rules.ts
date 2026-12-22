/**
 * Quem vê qual contrato (decisão da loja, 22/12/2026): o consultor só os da
 * própria carteira; ADM, Comercial e os demais setores, todos.
 */

export type ContractOwner = {
  /** vendedor do orçamento de onde o contrato saiu; null = contrato sem orçamento ligado */
  quoteSellerId: string | null;
  /** consultor e responsável pelo atendimento do cliente */
  clientSellerId: string | null;
  clientAttendantId: string | null;
};

/**
 * Só fica preso à carteira quem vende (faz orçamento) sem ver a equipe toda.
 * Quem gerencia documentos ou é do financeiro lê contrato pelo trabalho dele.
 */
export const onlyOwnContracts = (permissions: string[]) =>
  permissions.includes("commercial.quotes.manage") &&
  !["commercial.read.all", "documents.manage", "finance.read"].some((p) => permissions.includes(p));

/**
 * A venda manda: se o contrato saiu de um orçamento, é do vendedor atual dele
 * (trocou o vendedor, o contrato vai junto). Sem orçamento, vale a carteira do cliente.
 */
export const isOwnContract = (userId: string, o: ContractOwner) =>
  o.quoteSellerId ? o.quoteSellerId === userId : o.clientSellerId === userId || o.clientAttendantId === userId;

/**
 * Texto salvo no editor, que é um por cliente e projeto: o contrato já gerado
 * e as vendas aceitas têm de ser da pessoa; sem nenhum dos dois, basta ter
 * orçamento dela ou o cliente estar na carteira.
 */
export function canReadContractText(userId: string, f: { contract: ContractOwner | null; client: Omit<ContractOwner, "quoteSellerId">; quotes: { sellerId: string; accepted: boolean }[] }) {
  if (f.contract && !isOwnContract(userId, f.contract)) return false;
  const accepted = f.quotes.filter((q) => q.accepted);
  if (accepted.length) return accepted.every((q) => q.sellerId === userId);
  return !!f.contract || f.quotes.some((q) => q.sellerId === userId) || isOwnContract(userId, { ...f.client, quoteSellerId: null });
}

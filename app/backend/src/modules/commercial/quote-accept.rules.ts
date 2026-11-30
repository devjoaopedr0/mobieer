/**
 * Quem pode registrar o aceite do cliente (decisão da loja, nov/2026): o
 * comercial registra sozinho, desde que a pontuação não esteja pendente nem
 * recusada. O que mexe em venda fechada, em comissão ou deixa a venda fora do
 * financeiro continua só com o perfil de liberação (commercial.quotes.accept).
 */
export const RELEASE_PERMISSION = "commercial.quotes.accept";

export type AcceptAction = {
  /** tira o orçamento de "aceito" (cancelar, desfazer) */
  leaving?: boolean;
  /** registra o aceite agora */
  accepting?: boolean;
  /** há outra versão aceita, que seria cancelada por este aceite */
  replacesAccepted?: boolean;
  /** manda comissões novas ou muda o valor de uma comissão */
  changesCommissions?: boolean;
  /** aceita sem lançar no financeiro */
  skipsFinance?: boolean;
};

/** Motivo para barrar a ação, ou null quando pode. */
export function acceptBlock(permissions: string[], a: AcceptAction): string | null {
  if (permissions.includes(RELEASE_PERMISSION)) return null;
  if (a.leaving) return "Só o responsável pela liberação pode desfazer o aceite ou cancelar o contrato";
  if (!a.accepting) return null;
  if (a.replacesAccepted) return "Este aceite cancela a versão que o cliente já fechou: só o responsável pela liberação pode registrar. Para acrescentar ambientes, use o adendo";
  if (a.changesCommissions) return "Só o responsável pela liberação pode mudar comissões no aceite";
  if (a.skipsFinance) return "Só o responsável pela liberação pode registrar o aceite sem lançar no financeiro";
  return null;
}

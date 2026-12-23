/**
 * De qual ambiente e de qual orçamento é cada contrato. Fica no registro da
 * geração (CONTRACT_GENERATED), como o orçamento já ficava: sem coluna nova.
 */
import { prisma } from "../../prisma";
import { inScope, overlaps, type ContractScope } from "./contract-room.rules";

export type ContractInfo = {
  /** nome do ambiente; null = contrato com todos os ambientes */
  room: string | null;
  quoteId: string | null;
  quoteNumber: string | null;
  cancelled: boolean;
  /** trocado pelo contrato inteiro ou pelos contratos por ambiente */
  replaced: boolean;
};

export async function contractInfo(ids: string[]): Promise<Map<string, ContractInfo>> {
  if (!ids.length) return new Map();
  const logs = await prisma.auditLog.findMany({
    where: { action: { in: ["CONTRACT_GENERATED", "CONTRACT_CANCELLED", "CONTRACT_REPLACED"] }, entityId: { in: ids } },
    orderBy: { createdAt: "asc" },
    select: { action: true, entityId: true, details: true },
  });
  const made = new Map(logs.filter((l) => l.action === "CONTRACT_GENERATED").map((l) => [l.entityId, (l.details ?? {}) as { quoteId?: string | null; room?: string | null }]));
  const marked = (action: string) => new Set(logs.filter((l) => l.action === action).map((l) => l.entityId));
  const cancelled = marked("CONTRACT_CANCELLED");
  const replaced = marked("CONTRACT_REPLACED");
  const quoteIds = [...new Set([...made.values()].map((d) => d.quoteId).filter((x): x is string => !!x))];
  const quotes = quoteIds.length ? await prisma.commercialQuote.findMany({ where: { id: { in: quoteIds } }, select: { id: true, number: true } }) : [];
  const numberOf = new Map(quotes.map((q) => [q.id, q.number]));
  return new Map(
    ids.map((id) => {
      const d = made.get(id);
      return [id, { room: d?.room || null, quoteId: d?.quoteId ?? null, quoteNumber: numberOf.get(d?.quoteId ?? "") ?? null, cancelled: cancelled.has(id), replaced: replaced.has(id) }];
    })
  );
}

type Target = { organizationId: string; clientId: string; projectId: string | null };

/** Contratos atuais (sem os substituídos por revisão) deste cliente e projeto, do mais novo ao mais antigo. */
async function currentContracts(t: Target) {
  const docs = await prisma.projectDocument.findMany({
    where: { ...t, type: "CONTRATO", supersededBy: { none: {} } },
    orderBy: { createdAt: "desc" },
    select: { id: true, number: true, signatureStatus: true, _count: { select: { signatures: true } } },
  });
  const info = await contractInfo(docs.map((d) => d.id));
  return docs.map((d) => ({ id: d.id, number: d.number, signed: d.signatureStatus === "SIGNED" || d._count.signatures > 0, ...info.get(d.id)! }));
}

/** O contrato atual deste escopo: o inteiro (null) ou o do ambiente. */
export async function currentContract(t: Target, scope: ContractScope) {
  return (await currentContracts(t)).find((d) => inScope(d, scope)) ?? null;
}

/** Contratos da mesma venda que este tira de cena. */
export async function overlappingContracts(t: Target, scope: ContractScope, quoteNumbers: string[]) {
  return (await currentContracts(t)).filter((d) => !d.cancelled && !d.replaced && overlaps(d, scope, quoteNumbers));
}

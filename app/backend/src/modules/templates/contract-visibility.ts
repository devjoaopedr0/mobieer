/** Busca no banco de quem é cada contrato e barra o que está fora da carteira (contract-visibility.rules). */
import { prisma } from "../../prisma";
import { ForbiddenError } from "../../utils/ApiError";
import { currentContract } from "./contract-room";
import type { ContractScope } from "./contract-room.rules";
import { canReadContractText, isOwnContract, onlyOwnContracts, type ContractOwner } from "./contract-visibility.rules";

type VisibilityUser = { id: string; organizationId: string; permissions: string[] };

const DENIED = "Este contrato não está na sua carteira";

/** De quem é cada contrato: o vendedor do orçamento fica no registro da geração. */
async function contractOwners(organizationId: string, ids: string[]): Promise<Map<string, ContractOwner>> {
  if (!ids.length) return new Map();
  const [docs, logs] = await Promise.all([
    prisma.projectDocument.findMany({ where: { id: { in: ids }, organizationId }, select: { id: true, client: { select: { sellerId: true, attendantId: true } } } }),
    prisma.auditLog.findMany({ where: { action: "CONTRACT_GENERATED", entityId: { in: ids } }, orderBy: { createdAt: "asc" }, select: { entityId: true, details: true } }),
  ]);
  const quoteOf = new Map(logs.map((l) => [l.entityId, ((l.details ?? {}) as { quoteId?: string | null }).quoteId ?? null]));
  const quoteIds = [...new Set([...quoteOf.values()].filter((x): x is string => !!x))];
  const quotes = quoteIds.length ? await prisma.commercialQuote.findMany({ where: { id: { in: quoteIds }, organizationId }, select: { id: true, sellerId: true } }) : [];
  const sellerOf = new Map(quotes.map((q) => [q.id, q.sellerId]));
  return new Map(
    docs.map((d) => [
      d.id,
      { quoteSellerId: sellerOf.get(quoteOf.get(d.id) ?? "") ?? null, clientSellerId: d.client?.sellerId ?? null, clientAttendantId: d.client?.attendantId ?? null },
    ])
  );
}

/** Tira da lista os contratos de fora da carteira; os outros tipos de documento passam. */
export async function visibleDocuments<T extends { id: string; type: string }>(user: VisibilityUser, docs: T[]): Promise<T[]> {
  if (!onlyOwnContracts(user.permissions)) return docs;
  const owners = await contractOwners(user.organizationId, docs.filter((d) => d.type === "CONTRATO").map((d) => d.id));
  return docs.filter((d) => {
    if (d.type !== "CONTRATO") return true;
    const o = owners.get(d.id);
    return !!o && isOwnContract(user.id, o);
  });
}

export async function assertDocumentVisible(user: VisibilityUser, doc: { id: string; type: string }) {
  if (!(await visibleDocuments(user, [doc])).length) throw new ForbiddenError(DENIED);
}

/** Texto salvo do contrato deste cliente e projeto. */
export async function assertContractTextVisible(user: VisibilityUser, target: { clientId: string; projectId?: string | null; scope?: ContractScope }) {
  if (!onlyOwnContracts(user.permissions)) return;
  const where = { organizationId: user.organizationId, clientId: target.clientId, projectId: target.projectId ?? null };
  const [client, quotes, doc] = await Promise.all([
    prisma.client.findFirst({ where: { id: target.clientId, organizationId: user.organizationId }, select: { sellerId: true, attendantId: true } }),
    prisma.commercialQuote.findMany({ where: { ...where, kind: "PADRAO", status: { not: "CANCELLED" } }, select: { sellerId: true, status: true } }),
    currentContract(where, target.scope ?? null),
  ]);
  const contract = doc ? (await contractOwners(user.organizationId, [doc.id])).get(doc.id) ?? null : null;
  const ok = canReadContractText(user.id, {
    contract,
    client: { clientSellerId: client?.sellerId ?? null, clientAttendantId: client?.attendantId ?? null },
    quotes: quotes.map((q) => ({ sellerId: q.sellerId, accepted: q.status === "APPROVED" })),
  });
  if (!ok) throw new ForbiddenError(DENIED);
}

/** Prévia: todos os orçamentos que entram nela têm de ser da pessoa; sem orçamento, o cliente. */
export async function assertPreviewVisible(user: VisibilityUser, clientId: string, quoteIds: string[]) {
  if (!onlyOwnContracts(user.permissions)) return;
  if (quoteIds.length) {
    const others = await prisma.commercialQuote.count({ where: { id: { in: quoteIds }, organizationId: user.organizationId, sellerId: { not: user.id } } });
    if (others) throw new ForbiddenError(DENIED);
    return;
  }
  const mine = await prisma.client.count({ where: { id: clientId, organizationId: user.organizationId, OR: [{ sellerId: user.id }, { attendantId: user.id }] } });
  if (!mine) throw new ForbiddenError(DENIED);
}

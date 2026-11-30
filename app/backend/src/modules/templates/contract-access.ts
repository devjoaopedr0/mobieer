/** Busca no banco o que a regra de acesso ao contrato precisa (contract-access.rules). */
import { prisma } from "../../prisma";
import { ForbiddenError } from "../../utils/ApiError";
import { contractBlock } from "./contract-access.rules";

type AccessUser = { id: string; organizationId: string; permissions: string[] };
type Target = { clientId: string; projectId?: string | null };

/** Barra quem não pode gerar (`generate`) ou mexer no texto do contrato deste cliente/projeto. */
export async function assertContractAccess(user: AccessUser, target: Target, generate?: { quoteId?: string | null; templateType: string }) {
  // quem gerencia documentos segue como antes, sem consulta a mais
  if (user.permissions.includes("documents.manage")) return;
  const organizationId = user.organizationId;
  const projectId = target.projectId ?? null;
  const isMine = (sellerId: string) => sellerId === user.id || user.permissions.includes("commercial.read.all");

  const [quotes, doc] = await Promise.all([
    prisma.commercialQuote.findMany({
      where: { organizationId, clientId: target.clientId, projectId, status: "APPROVED", kind: "PADRAO" },
      select: { id: true, number: true, sellerId: true },
    }),
    prisma.projectDocument.findFirst({
      where: { organizationId, type: "CONTRATO", clientId: target.clientId, projectId, supersededBy: { none: {} } },
      orderBy: { createdAt: "desc" },
      select: { id: true, signatureStatus: true, _count: { select: { signatures: true } } },
    }),
  ]);

  let current: Parameters<typeof contractBlock>[1]["current"] = null;
  if (doc) {
    // o orçamento de cada contrato fica no registro da geração
    const log = await prisma.auditLog.findFirst({ where: { action: "CONTRACT_GENERATED", entityId: doc.id }, orderBy: { createdAt: "desc" }, select: { details: true } });
    const quoteId = ((log?.details ?? {}) as { quoteId?: string | null }).quoteId ?? null;
    const from = quoteId ? await prisma.commercialQuote.findFirst({ where: { id: quoteId, organizationId }, select: { number: true, sellerId: true } }) : null;
    current = { quoteNumber: from?.number ?? null, quoteMine: !!from && isMine(from.sellerId), signed: doc.signatureStatus === "SIGNED" || doc._count.signatures > 0 };
  }

  const blocked = contractBlock(user.permissions, {
    templateType: generate?.templateType,
    quoteId: generate?.quoteId,
    generating: !!generate,
    accepted: quotes.map((q) => ({ id: q.id, number: q.number, mine: isMine(q.sellerId) })),
    current,
  });
  if (blocked) throw new ForbiddenError(blocked);
}

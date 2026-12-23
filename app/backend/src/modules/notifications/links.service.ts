import { prisma } from "../../prisma";
import { LINK, allowedLink, targetOf, type CodeKind, type LinkSource, type Target } from "./links.rules";

type Viewer = { organizationId: string; permissions: string[] };
type Found = { id: string; code: string };

/** Acha os registros dos avisos antigos pelo código, só da organização de quem lê. */
const FIND: Record<CodeKind, (codes: string[], organizationId: string) => Promise<Found[]>> = {
  project: (codes, organizationId) => prisma.project.findMany({ where: { organizationId, code: { in: codes } }, select: { id: true, code: true } }),
  // o mesmo número pode ter várias versões: a última da lista (mais nova) vale
  quote: async (codes, organizationId) =>
    (await prisma.commercialQuote.findMany({ where: { organizationId, number: { in: codes } }, orderBy: { createdAt: "asc" }, select: { id: true, number: true } })).map(byNumber),
  assistance: async (codes, organizationId) =>
    (await prisma.assistanceTicket.findMany({ where: { organizationId, number: { in: codes } }, select: { id: true, number: true } })).map(byNumber),
  partRequest: async (codes, organizationId) =>
    (await prisma.partRequest.findMany({ where: { organizationId, number: { in: codes } }, select: { id: true, number: true } })).map(byNumber),
  purchaseRequest: async (codes, organizationId) =>
    (await prisma.purchaseRequest.findMany({ where: { organizationId, number: { in: codes } }, select: { id: true, number: true } })).map(byNumber),
  purchaseOrder: async (codes, organizationId) =>
    (await prisma.purchaseOrder.findMany({ where: { organizationId, number: { in: codes } }, select: { id: true, number: true } })).map(byNumber),
};
const byNumber = (r: { id: string; number: string }): Found => ({ id: r.id, code: r.number });

/** Preenche `link` com o destino do clique, para quem está lendo. */
export async function withLinks<T extends LinkSource>(items: T[], viewer: Viewer): Promise<(T & { link: string | null })[]> {
  const targets = items.map(targetOf);
  const codes = new Map<CodeKind, Set<string>>();
  for (const t of targets) if (t && "kind" in t) codes.set(t.kind, (codes.get(t.kind) ?? new Set()).add(t.code));

  const ids = new Map<string, string>();
  await Promise.all(
    [...codes].map(async ([kind, set]) => {
      // sem o registro o aviso ainda leva à tela da lista: o sino não pode falhar por isso
      const rows = await FIND[kind]([...set], viewer.organizationId).catch(() => [] as Found[]);
      for (const r of rows) ids.set(`${kind}:${r.code}`, r.id);
    })
  );

  const resolve = (t: Target | null) => {
    if (!t) return null;
    if ("link" in t) return t.link;
    const id = ids.get(`${t.kind}:${t.code}`);
    if (!id) return t.fallback;
    return t.kind === "project" ? LINK.project(id, t.tab) : LINK[t.kind](id);
  };
  return items.map((n, i) => ({ ...n, link: allowedLink(resolve(targets[i]), viewer.permissions) }));
}

/**
 * Para onde o clique em cada aviso do sino leva. Os avisos novos gravam o
 * destino em `Notification.link`; os antigos (sem link) têm o destino deduzido
 * pelo título e pelo código citado no texto.
 */
const q = (v: string) => encodeURIComponent(v);

/** Endereços das telas, num lugar só. Mudou a rota no app, muda aqui. */
export const LINK = {
  project: (id: string, tab?: string) => `/clientes-projetos/${q(id)}${tab ? `?aba=${tab}` : ""}`,
  quote: (id: string) => `/comercial/orcamentos/${q(id)}`,
  commercial: (tab: string) => `/comercial?aba=${tab}`,
  assistance: (id: string) => `/assistencias?abrir=${q(id)}`,
  partRequest: (id: string) => `/solicitacao-pecas?abrir=${q(id)}`,
  purchaseRequest: (id: string) => `/compras?aba=solicitacoes&solicitacao=${q(id)}`,
  purchaseOrder: (id: string) => `/compras?aba=pedidos&pedido=${q(id)}`,
  financeDoc: (id: string) => `/financeiro?aba=documentos&documento=${q(id)}`,
  financeDocs: (situation: "VENCIDO" | "A_VENCER") => `/financeiro?aba=documentos&situacao=${situation}`,
  financeRequests: "/financeiro?aba=solicitacoes",
  myFinanceRequests: "/solicitacoes-financeiras",
  agendaEvent: (id: string) => `/agenda?compromisso=${q(id)}`,
  clientChat: (clientId: string) => `/chat/clientes?cliente=${q(clientId)}`,
  task: (boardId: string, taskId: string) => `/organizacao/${q(boardId)}?tarefa=${q(taskId)}`,
  myTasks: "/minhas-tarefas",
  inventory: (id: string) => `/inventario/${q(id)}`,
  inventories: "/inventario",
  product: (id: string) => `/produtos/${q(id)}`,
  measurements: "/medicoes",
  contractors: (tab: string) => `/montadores?aba=${tab}`,
  contractorArea: "/montador",
  hr: (tab: string) => `/rh?aba=${tab}`,
  users: "/usuarios",
  audit: "/auditoria",
} as const;

export type LinkSource = {
  type: string;
  title: string;
  message?: string | null;
  link?: string | null;
  entity?: string | null;
  entityId?: string | null;
  productId?: string | null;
};

/** Registro citado no aviso antigo, que ainda precisa ser achado pelo código. */
export type CodeKind = "project" | "quote" | "assistance" | "partRequest" | "purchaseRequest" | "purchaseOrder";
export type Target = { link: string } | { kind: CodeKind; code: string; tab?: string; fallback: string };

const CODE: Record<CodeKind, RegExp> = {
  project: /\bPRJ-\d+/,
  quote: /\bORC-\d+(?:-A\d+)?/,
  assistance: /\bAST-\d+/,
  partRequest: /\bSOL-\d+/,
  purchaseRequest: /\bSC-\d+/,
  purchaseOrder: /\bPC-\d+/,
};

/** Título → aba do projeto. A primeira que casar vale. */
const PROJECT_TABS: [RegExp, string | undefined][] = [
  [/^(Garantia perto do fim|Manutenção preventiva)/, "posvenda"],
  [/^Ficha de eletrodomésticos/, "ficha"],
  [/^(Medição concluída|Venda futura)/, "medicao"],
  [/^Prazo do projeto técnico/, "projeto"],
  [/^Projeto técnico/, "aprovacao"],
  [/^Orçamento do Promob recebido/, "promob"],
  [/^(Etapa de produção|Produção|Prazo de etapa próximo|Pedido liberado para saída|Previsão de entrega)/, "producao"],
  [/^Você é responsável por/, undefined],
];

/** Avisos que levam a uma tela, sem registro específico no texto. */
const SCREENS: [RegExp, string][] = [
  [/^Medição (agendada|solicitada)|^Cliente (confirmou a medição|pediu outra data para a medição)/, LINK.measurements],
  [/^Novo briefing recebido|^Novo lead na fila/, LINK.commercial("leads")],
  [/^Clientes transferidos para você/, LINK.commercial("carteira")],
  [/^Usuário bloqueado/, LINK.users],
  [/^Novo cômodo para montar|^Cômodo (aprovado|precisa de ajuste)/, LINK.contractorArea],
  [/^Cômodo montado/, LINK.contractors("comodos")],
  [/^Requisição OS-/, LINK.contractors("requisicoes")],
  [/^Solicitação de (pagamento|recebimento)/, LINK.financeRequests],
  [/^Solicitação (aprovada|recusada)$/, LINK.myFinanceRequests],
  [/^(Documento (financeiro sob|quitado)|Pagamento parcial registrado|Comprovante enviado pelo cliente)/, "/financeiro?aba=documentos"],
  [/^Aviso de feriado/, LINK.hr("feriados")],
  [/^Férias aprovadas/, LINK.hr("vacations")],
  [/^Alertas de férias/, LINK.hr("alerts")],
  [/^Inventário/, LINK.inventories],
  [/^Mensagem de .+ no portal$/, "/chat/clientes"],
  [/^(Nova tarefa atribuída|Tarefa (concluída|mudou de etapa|atrasada)|Prazo próximo)$/, LINK.myTasks],
  [/^Erro (no sistema|em uma tela)/, LINK.audit],
];

/** Destino do aviso, sem olhar permissão. Null = aviso que não aponta para nada. */
export function targetOf(n: LinkSource): Target | null {
  // endereço antigo dos avisos financeiros, que nunca existiu no app
  const legacy = n.link?.match(/^\/financeiro\/documentos\/([^/?#]+)$/);
  if (legacy) return { link: LINK.financeDoc(decodeURIComponent(legacy[1])) };
  if (n.entity === "FinanceTransaction" && n.entityId) return { link: LINK.financeDoc(n.entityId) };
  if (n.entity === "AgendaEvent" && n.entityId) return { link: LINK.agendaEvent(n.entityId) };
  if (n.link) return { link: n.link };
  if (n.productId) return { link: LINK.product(n.productId) };
  if (n.type === "AGENDA") return { link: "/agenda" };

  const text = `${n.title} ${n.message ?? ""}`;
  const byCode = (kind: CodeKind, fallback: string, tab?: string): Target => {
    const code = text.match(CODE[kind])?.[0];
    return code ? { kind, code, tab, fallback } : { link: fallback };
  };

  // "do Promob" cita orçamento e projeto: o orçamento é o assunto
  if (/^Orçamento ORC-|^Você passou a ser o vendedor|^Comissão já paga na troca/.test(n.title)) return byCode("quote", LINK.commercial("orcamentos"));
  if (/assistência|^Visita de hoje sem confirmação/i.test(n.title)) return byCode("assistance", "/assistencias");
  if (/^Solicitação SOL-|^Nova solicitação de peças/.test(n.title)) return byCode("partRequest", "/solicitacao-pecas");
  if (/^Solicitação de compra|^Compra aprovada para cotação/.test(n.title)) return byCode("purchaseRequest", "/compras?aba=solicitacoes");
  if (/^Entrega de compra atrasada|^Material de compra recebido/.test(n.title)) return byCode("purchaseOrder", "/compras?aba=pedidos");
  for (const [re, tab] of PROJECT_TABS) if (re.test(n.title)) return byCode("project", "/clientes-projetos", tab);
  for (const [re, link] of SCREENS) if (re.test(n.title)) return { link };
  return null;
}

/** Permissão que cada tela pede, igual ao router do app. O mais específico primeiro. */
const NEEDS: [string, string][] = [
  ["/chat/clientes", "organization.read"],
  ["/chat", "chat.use"],
  ["/clientes-projetos", "organization.read"],
  ["/clientes", "commercial.read"],
  ["/comercial", "commercial.read"],
  ["/assistencias", "organization.read"],
  ["/solicitacao-pecas", "parts.read"],
  ["/compras", "purchases.read"],
  ["/financeiro", "finance.read"],
  ["/solicitacoes-financeiras", "finance.request"],
  ["/agenda", "agenda.read"],
  ["/organizacao", "organization.read"],
  ["/minhas-tarefas", "organization.read"],
  ["/semana", "organization.read"],
  ["/medicoes", "organization.read"],
  ["/inventario", "inventory.read"],
  ["/produtos", "products.read"],
  ["/montadores", "hr.read"],
  ["/montador", "contractors.self"],
  ["/rh", "hr.read"],
  ["/usuarios", "users.read"],
  ["/auditoria", "audit.read"],
];

/**
 * O link só sai se a pessoa abre a tela; senão o clique apenas marca como
 * lido, em vez de levar a um "Acesso restrito". Só rota interna passa.
 */
export function allowedLink(link: string | null, permissions: string[]): string | null {
  if (!link || !/^\/(?![/\\])/.test(link)) return null;
  const path = link.split(/[?#]/)[0];
  const need = NEEDS.find(([p]) => path === p || path.startsWith(`${p}/`));
  return !need || permissions.includes(need[1]) ? link : null;
}

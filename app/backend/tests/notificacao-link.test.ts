import assert from "node:assert/strict";
import { test } from "node:test";
import { LINK, allowedLink, targetOf } from "../src/modules/notifications/links.rules";

const n = (title: string, message = "", extra = {}) => ({ type: "INFO", title, message, ...extra });

test("aviso com link gravado leva a ele", () => {
  assert.deepEqual(targetOf(n("Semana da Mobieer", "", { link: "/semana" })), { link: "/semana" });
});

test("link financeiro antigo, de rota que não existe, vira a tela do documento", () => {
  assert.deepEqual(targetOf(n("Recebimento em atraso", "", { link: "/financeiro/documentos/abc" })), { link: "/financeiro?aba=documentos&documento=abc" });
  assert.deepEqual(targetOf(n("Boleto a emitir", "", { link: "/financeiro", entity: "FinanceTransaction", entityId: "d1" })), { link: LINK.financeDoc("d1") });
});

test("avisos antigos: acha o registro pelo código do texto", () => {
  const casos: [string, string, string, string, string?][] = [
    ["Produção — etapa avançada", 'PRJ-0012 — Casa: agora em "Corte".', "project", "PRJ-0012", "producao"],
    ["Prazo do projeto técnico", "PRJ-0003 — Ap: o projeto técnico vence em 10/12/2026.", "project", "PRJ-0003", "projeto"],
    ["Projeto técnico aprovado", "PRJ-0003 — Ap: o cliente aprovou.", "project", "PRJ-0003", "aprovacao"],
    ["Prazo de etapa próximo", 'PRJ-0004 — X: a etapa "Corte" vence hoje.', "project", "PRJ-0004", "producao"],
    ["Orçamento ORC-00012-A2 liberado", "Fulano liberou", "quote", "ORC-00012-A2"],
    ["Orçamento ORC-00020 criado do Promob", "Projeto PRJ-0001: confira a margem", "quote", "ORC-00020"],
    ["Visita de hoje sem confirmação", "AST-00007 — Ana: visita hoje", "assistance", "AST-00007"],
    ["Solicitação SOL-00005: Pronta", "Porta", "partRequest", "SOL-00005"],
    ["Compra aprovada para cotação", "SC-00009 foi aprovada", "purchaseRequest", "SC-00009"],
    ["Material de compra recebido", "PC-00002: Recebido.", "purchaseOrder", "PC-00002"],
  ];
  for (const [title, message, kind, code, tab] of casos) {
    const t = targetOf(n(title, message));
    assert.ok(t && "kind" in t, title);
    assert.equal(t.kind, kind, title);
    assert.equal(t.code, code, title);
    assert.equal(t.tab, tab, title);
  }
});

test("sem código no texto cai na lista da tela", () => {
  assert.deepEqual(targetOf(n("Orçamento do Promob recebido", "arquivo x")), { link: "/clientes-projetos" });
  assert.deepEqual(targetOf(n("Novo lead na fila", "Ana")), { link: "/comercial?aba=leads" });
  assert.deepEqual(targetOf(n("Prazo próximo", "Ligar")), { link: "/minhas-tarefas" });
  assert.deepEqual(targetOf(n("Solicitação aprovada", "Frete")), { link: "/solicitacoes-financeiras" });
  assert.deepEqual(targetOf(n("Produto sem estoque", "MDF", { productId: "p1" })), { link: "/produtos/p1" });
  assert.equal(targetOf(n("Aviso qualquer")), null);
});

test("só entrega link que a pessoa pode abrir", () => {
  assert.equal(allowedLink(LINK.financeDoc("d"), ["organization.read"]), null);
  assert.equal(allowedLink(LINK.financeDoc("d"), ["finance.read"]), LINK.financeDoc("d"));
  // prefixos parecidos não se confundem
  assert.equal(allowedLink("/montadores?aba=comodos", ["contractors.self"]), null);
  assert.equal(allowedLink("/montador", ["contractors.self"]), "/montador");
  assert.equal(allowedLink("/clientes-projetos/1", ["commercial.read"]), null);
  assert.equal(allowedLink("/chat/clientes?cliente=1", ["chat.use"]), null);
});

test("endereço de fora do app não passa", () => {
  for (const l of ["https://exemplo.com", "//exemplo.com", "/\\exemplo.com", "javascript:alert(1)"]) assert.equal(allowedLink(l, []), null);
});

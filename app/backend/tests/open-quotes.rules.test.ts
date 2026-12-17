/**
 * Painel de orçamentos em aberto: faixas de idade, lista para ligar e
 * taxa de fechamento/valor perdido. Regras puras, sem banco.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ageBucket, openQuotesList, quoteAgeDays, quotesSummary, type OpenQuoteInput, type QuoteRow } from "../src/modules/overview/indicators.rules";

const NOW = new Date("2026-12-17T12:00:00Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

const row = (over: Partial<OpenQuoteInput> = {}): OpenQuoteInput => ({
  id: "q1",
  number: "001",
  version: 1,
  client: "Cliente",
  status: "SENT",
  total: 1000,
  createdAt: daysAgo(10),
  sentAt: daysAgo(9),
  approvedAt: null,
  updatedAt: daysAgo(9),
  validUntil: null,
  seller: "Ana",
  nextAction: null,
  nextActionAt: null,
  ...over,
});

test("idade e faixa: 7/8, 15/16 e 30/31 dias caem na faixa correta", () => {
  for (const [days, key] of [[0, "ATE_7"], [7, "ATE_7"], [8, "ATE_15"], [15, "ATE_15"], [16, "ATE_30"], [30, "ATE_30"], [31, "MAIS_30"]] as const) {
    const age = quoteAgeDays(row({ sentAt: daysAgo(days) }), NOW);
    assert.equal(age, days);
    assert.equal(ageBucket(age), key);
  }
  // sem envio, a idade parte da criação
  assert.equal(quoteAgeDays(row({ sentAt: null, createdAt: daysAgo(12) }), NOW), 12);
});

test("lista traz só enviados sem resposta, mais antigos primeiro, com retorno combinado", () => {
  const rows = [
    row({ id: "novo", status: "VIEWED", total: 500, sentAt: daysAgo(2), nextAction: "Ligar", nextActionAt: new Date(NOW.getTime() + DAY) }),
    row({ id: "antigo", status: "NEGOTIATION", total: 2000, sentAt: daysAgo(40) }),
    row({ id: "aceito", status: "APPROVED", total: 3000, sentAt: daysAgo(50) }),
    row({ id: "recusado", status: "REJECTED", total: 400, sentAt: daysAgo(20) }),
    row({ id: "rascunho", status: "DRAFT", total: 100, sentAt: null }),
  ];
  const list = openQuotesList(rows, NOW, daysAgo(60), daysAgo(0));

  assert.deepEqual(list.map((q) => q.id), ["antigo", "novo"]);
  assert.deepEqual(openQuotesList(rows, NOW, daysAgo(30), daysAgo(0)).map((q) => q.id), ["novo"]);
  assert.equal(list[0].ageDays, 40);
  assert.equal(list[0].bucket, "MAIS_30");
  assert.equal(list[0].nextReturn, null);
  assert.equal(list[1].bucket, "ATE_7");
  assert.equal(list[1].nextReturn?.toISOString(), new Date(NOW.getTime() + DAY).toISOString());
});

test("taxa de fechamento ignora os em aberto e valor perdido é o total dos recusados", () => {
  const rows: QuoteRow[] = [
    row({ id: "a", status: "SENT", total: 1000, sentAt: daysAgo(7) }),
    row({ id: "b", status: "SENT", total: 2000, sentAt: daysAgo(35) }),
    // aberto antigo, de fora do período: continua contando como em aberto hoje
    row({ id: "c", status: "NEGOTIATION", total: 4000, sentAt: daysAgo(100) }),
    row({ id: "d", status: "APPROVED", total: 3000, sentAt: daysAgo(20), approvedAt: daysAgo(1) }),
    row({ id: "e", status: "REJECTED", total: 500, sentAt: daysAgo(15), updatedAt: daysAgo(2) }),
  ];
  const s = quotesSummary(rows, daysAgo(30), daysAgo(0), NOW);

  assert.equal(s.open.count, 3);
  assert.equal(s.open.total, 7000);
  assert.deepEqual(s.open.aging.map((a) => [a.key, a.count, a.total]), [
    ["ATE_7", 1, 1000],
    ["ATE_15", 0, 0],
    ["ATE_30", 0, 0],
    ["MAIS_30", 2, 6000],
  ]);
  assert.equal(s.closingRatePct, 50); // 1 aceito ÷ (1 aceito + 1 recusado)
  assert.equal(s.rejected.total, 500);
  assert.deepEqual(s.open.bySeller.map((x) => [x.seller, x.count, x.total]), [["Ana", 3, 7000]]);
});

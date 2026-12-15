/** Margem de erro e mão de obra por ambiente, aplicadas antes do mark-up. */
import assert from "node:assert/strict";
import test from "node:test";
import { computeQuote, DEFAULT_PRICING, normalizePricing, type PricingConfig, type QuoteInput } from "../src/modules/commercial/quote.rules";

const base: QuoteInput = {
  markup: 1.67,
  commissions: [],
  payment: { method: "AVISTA" },
  items: [{ room: "Cozinha", description: "Módulos", unitCost: 600, quantity: 1 }],
};
const cfg: PricingConfig = { ...DEFAULT_PRICING, defaultFreightPercent: 0, defaultTaxPercent: 0, minScore: 0 };

test("custo sem mão de obra: margem e mão de obra entram antes do mark-up", () => {
  const calc = computeQuote({ ...base, items: [{ ...base.items[0], errorMarginPercent: 5, laborPercent: 10 }] }, cfg);
  assert.equal(calc.costTotal, 600); // o custo gravado continua sem a mão de obra
  assert.equal(calc.laborTotal, 60);
  assert.equal(calc.errorMarginTotal, 33); // 5% de (600 + 60)
  assert.equal(calc.items[0].pricedCost, 693);
  assert.equal(calc.subtotal, 1157.31); // 693 × 1,67
  assert.equal(calc.items[0].laborCost, 60);
  assert.equal(calc.items[0].errorMarginCost, 33);
});

test("sem percentuais nos ambientes, nada muda e os totais ficam zerados", () => {
  const calc = computeQuote(base, cfg);
  assert.equal(calc.subtotal, 1002);
  assert.equal(calc.laborTotal, 0);
  assert.equal(calc.errorMarginTotal, 0);
});

test("o padrão da loja vale quando o ambiente não informa os percentuais", () => {
  const withDefaults = { ...cfg, defaultErrorMarginPercent: 2, defaultLaborPercent: 8 };
  const calc = computeQuote(base, withDefaults);
  assert.equal(calc.laborTotal, 48);
  assert.equal(calc.errorMarginTotal, 12.96);
  assert.equal(calc.items[0].errorMarginPercent, 2);
  assert.equal(calc.items[0].laborPercent, 8);
  // o valor digitado no ambiente vale mais que o padrão
  const overridden = computeQuote({ ...base, items: [{ ...base.items[0], errorMarginPercent: 0, laborPercent: 0 }] }, withDefaults);
  assert.equal(overridden.subtotal, 1002);
});

test("configuração antiga e valores inválidos saneados sem perder os padrões", () => {
  assert.equal(normalizePricing(null).defaultLaborPercent, 0);
  const cfg2 = normalizePricing({ defaultErrorMarginPercent: 3, defaultLaborPercent: 7 });
  assert.equal(cfg2.defaultErrorMarginPercent, 3);
  assert.equal(cfg2.defaultLaborPercent, 7);
  assert.equal(normalizePricing({ defaultLaborPercent: -1 }).defaultLaborPercent, 0);
});

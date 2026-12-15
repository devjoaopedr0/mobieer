-- Margem de erro e mão de obra por ambiente: dois percentuais sobre o custo,
-- aplicados antes do mark-up. O custo gravado continua sem a mão de obra.
ALTER TABLE "CommercialQuote" ADD COLUMN     "errorMarginTotal" DECIMAL(14, 2) NOT NULL DEFAULT 0,
ADD COLUMN     "laborTotal" DECIMAL(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE "CommercialQuoteItem" ADD COLUMN     "errorMarginPercent" DECIMAL(5, 2),
ADD COLUMN     "laborPercent" DECIMAL(5, 2);

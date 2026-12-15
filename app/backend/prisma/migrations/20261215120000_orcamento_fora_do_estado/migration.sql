-- Obra fora do estado: por enquanto só a marcação no orçamento (não muda preço nem prazo).
ALTER TABLE "CommercialQuote" ADD COLUMN "outOfState" BOOLEAN NOT NULL DEFAULT false;

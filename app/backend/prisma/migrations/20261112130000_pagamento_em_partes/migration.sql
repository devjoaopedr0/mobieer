-- Pagamento do orçamento em mais de uma forma (PIX + cartão + boleto…) e refeito das parcelas em aberto.
-- Aditiva: orçamento existente continua com uma forma só (coluna vazia).
ALTER TABLE "CommercialQuote" ADD COLUMN "paymentParts" JSONB;

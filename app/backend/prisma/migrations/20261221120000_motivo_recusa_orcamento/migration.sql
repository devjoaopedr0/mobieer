-- Cliente recusou o orçamento: quando, o motivo (o mesmo das oportunidades perdidas) e o detalhe.
-- AlterTable
ALTER TABLE "CommercialQuote" ADD COLUMN     "lostReason" TEXT,
ADD COLUMN     "lostReasonCode" "LostReason",
ADD COLUMN     "rejectedAt" TIMESTAMP(3);


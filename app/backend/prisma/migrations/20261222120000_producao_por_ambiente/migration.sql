-- Produção por ambiente: cada ambiente do pedido com situação, etapa, prazo e observação.
-- CreateTable
CREATE TABLE "ProductionRoom" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "room" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "step" "ProductionStepKey",
    "dueAt" TIMESTAMP(3),
    "notes" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionRoom_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionRoom_orderId_room_key" ON "ProductionRoom"("orderId", "room");

-- AddForeignKey
ALTER TABLE "ProductionRoom" ADD CONSTRAINT "ProductionRoom_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;


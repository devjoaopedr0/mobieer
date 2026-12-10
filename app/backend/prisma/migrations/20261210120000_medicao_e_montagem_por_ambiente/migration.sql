-- Ambientes por visita de medição e por montagem agendada.
-- Aditiva: as tabelas existentes não mudam; os vínculos antigos continuam
-- funcionando (medição pela medida do ambiente e montagem pelo texto do evento).

-- CreateTable
CREATE TABLE "MeasurementVisitRoom" (
    "id" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "roomId" TEXT,
    "name" TEXT NOT NULL,
    "scheduledAt" DATE,
    "dueAt" DATE,
    "doneAt" TIMESTAMP(3),
    "notes" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MeasurementVisitRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgendaEventRoom" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "roomId" TEXT,
    "name" TEXT NOT NULL,
    "scheduledFor" DATE,
    "dueAt" DATE,
    "doneAt" TIMESTAMP(3),
    "notes" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AgendaEventRoom_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MeasurementVisitRoom_visitId_position_idx" ON "MeasurementVisitRoom"("visitId", "position");

-- CreateIndex
CREATE INDEX "MeasurementVisitRoom_roomId_idx" ON "MeasurementVisitRoom"("roomId");

-- CreateIndex
CREATE INDEX "AgendaEventRoom_eventId_position_idx" ON "AgendaEventRoom"("eventId", "position");

-- CreateIndex
CREATE INDEX "AgendaEventRoom_roomId_idx" ON "AgendaEventRoom"("roomId");

-- AddForeignKey
ALTER TABLE "MeasurementVisitRoom" ADD CONSTRAINT "MeasurementVisitRoom_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "MeasurementVisit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeasurementVisitRoom" ADD CONSTRAINT "MeasurementVisitRoom_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "ProjectRoom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgendaEventRoom" ADD CONSTRAINT "AgendaEventRoom_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AgendaEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgendaEventRoom" ADD CONSTRAINT "AgendaEventRoom_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "ProjectRoom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

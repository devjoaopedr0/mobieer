-- AlterEnum
ALTER TYPE "InspectionPendencyKind" ADD VALUE 'COMPRA_SERVICO';

-- AlterTable
ALTER TABLE "InstallationDiaryEntry" ADD COLUMN     "expectedFinishAt" DATE,
ADD COLUMN     "materialsEta" DATE,
ADD COLUMN     "materialsNeeded" TEXT,
ADD COLUMN     "materialsRequestedTo" TEXT,
ADD COLUMN     "nextServices" TEXT,
ADD COLUMN     "nextVisitAt" DATE,
ADD COLUMN     "roomsChecked" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "team" TEXT,
ADD COLUMN     "visitDate" DATE,
ADD COLUMN     "visitStatus" TEXT;

-- AlterTable
ALTER TABLE "InspectionPendency" ADD COLUMN     "dueDate" DATE,
ADD COLUMN     "material" TEXT,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "quantity" TEXT,
ADD COLUMN     "responsible" TEXT,
ADD COLUMN     "serviceType" TEXT,
ADD COLUMN     "stage" TEXT;


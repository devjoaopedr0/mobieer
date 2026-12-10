-- Ponto pelo celular: origem própria, localização consentida e liberação
-- individual do colaborador (além da permissão do perfil).

ALTER TYPE "TimeEntrySource" ADD VALUE IF NOT EXISTS 'MOBILE';

ALTER TABLE "Employee"
  ADD COLUMN "selfTimeclockEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TimeEntry"
  ADD COLUMN "latitude" DOUBLE PRECISION,
  ADD COLUMN "longitude" DOUBLE PRECISION,
  ADD COLUMN "accuracy" INTEGER,
  ADD COLUMN "locationConsent" BOOLEAN NOT NULL DEFAULT false;

INSERT INTO "Permission" ("id", "code", "label", "module") VALUES
  ('perm_hr_timeclock_self', 'hr.timeclock.self', 'Bater o próprio ponto pelo celular', 'RH')
ON CONFLICT ("code") DO NOTHING;

-- A permissão só abre a área "Meu ponto"; a marcação continua travada até o
-- RH liberar o colaborador individualmente.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE p."code" = 'hr.timeclock.self'
  AND r."name" <> 'MONTADOR'
ON CONFLICT DO NOTHING;

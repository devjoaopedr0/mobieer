import { Router } from "express";
import { z } from "zod";
import { MeasurementStatus, Prisma } from "@prisma/client";
import { authenticate } from "../../middlewares/auth";
import { requirePermission } from "../../middlewares/rbac";
import { prisma } from "../../prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { BadRequestError, NotFoundError } from "../../utils/ApiError";
import { ok } from "../../utils/response";
import { MEASUREMENT_PERIODS, decodeDrawingDataUrl, serializeVisit, techProjectDueDate, visitInclude } from "./measurements.service";
import { roomCoverage } from "../fieldwork/room-coverage.rules";
import { fmtVisit, sendAutomation } from "../../lib/automations";
import { storage, buildStorageKey } from "../../lib/storage";
import { uploadDocument } from "../../middlewares/upload";
import { pipeToResponse } from "../../utils/stream";
import { enumQuery } from "../../utils/query";

import { scheduleChanged } from "./measurements.rules";
import { LINK } from "../notifications/links.rules";
const router = Router();
router.use(authenticate);

const nn = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

async function ensureProject(id: string, organizationId: string) {
  const p = await prisma.project.findFirst({ where: { id, organizationId }, select: { id: true, managerId: true, code: true, name: true } });
  if (!p) throw new NotFoundError("Projeto não encontrado");
  return p;
}
async function ensureVisit(id: string, organizationId: string) {
  const v = await prisma.measurementVisit.findFirst({ where: { id, organizationId }, include: visitInclude });
  if (!v) throw new NotFoundError("Medição não encontrada");
  return v;
}
async function notify(userId: string | null | undefined, title: string, message: string, link: string) {
  if (!userId) return;
  await prisma.notification.create({ data: { type: "INFO", title, message, userId, link } });
}

// ---------------------------------------------------------------------------
// Ambientes da visita de medição
// ---------------------------------------------------------------------------

const visitRoomInput = z.object({
  roomId: z.string().min(1).optional().nullable(),
  name: z.string().trim().min(1).max(120),
  scheduledAt: z.coerce.date().optional().nullable(),
  dueAt: z.coerce.date().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});
type VisitRoomInput = z.infer<typeof visitRoomInput>;

/** Confere que os ambientes são do projeto e devolve as linhas para gravar. */
async function resolveVisitRooms(projectId: string, rooms: VisitRoomInput[]) {
  const ids = [...new Set(rooms.map((r) => r.roomId).filter((id): id is string => Boolean(id)))];
  const found = ids.length
    ? await prisma.projectRoom.findMany({ where: { id: { in: ids }, projectId }, select: { id: true, name: true } })
    : [];
  if (found.length !== ids.length) throw new BadRequestError("Ambiente não é deste projeto");
  const byId = new Map(found.map((r) => [r.id, r.name]));
  const seen = new Set<string>();
  return rooms.map((r, position) => {
    const name = r.roomId ? byId.get(r.roomId)! : r.name.trim();
    const key = r.roomId ? `id:${r.roomId}` : `name:${name.toLowerCase()}`;
    if (seen.has(key)) throw new BadRequestError("Ambiente repetido na medição");
    seen.add(key);
    return {
      roomId: r.roomId ?? null,
      name,
      scheduledAt: r.scheduledAt ?? null,
      dueAt: r.dueAt ?? null,
      notes: nn(r.notes),
      position,
    };
  });
}

/**
 * Impede duas visitas abertas para o mesmo ambiente. Visita antiga sem
 * ambientes informados continua bloqueando o projeto inteiro, como antes.
 */
async function openVisitConflict(projectId: string, rooms: VisitRoomInput[], ignoreId?: string) {
  const open = await prisma.measurementVisit.findMany({
    where: {
      projectId,
      status: { in: ["REQUESTED", "SCHEDULED"] },
      ...(ignoreId ? { id: { not: ignoreId } } : {}),
    },
    select: { id: true, visitRooms: { select: { roomId: true, name: true } } },
  });
  if (!open.length) return null;
  if (!rooms.length) return open[0];
  const askedIds = new Set(rooms.map((r) => r.roomId).filter(Boolean));
  const askedNames = new Set(rooms.map((r) => r.name.trim().toLowerCase()));
  for (const visit of open) {
    if (!visit.visitRooms.length) return visit;
    const clash = visit.visitRooms.some(
      (r) => (r.roomId && askedIds.has(r.roomId)) || askedNames.has(r.name.trim().toLowerCase())
    );
    if (clash) return visit;
  }
  return null;
}

const clashMessage = "Já existe uma medição em aberto para este ambiente";

// GET /api/measurements?status=&projectId=
router.get(
  "/",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    const rows = await prisma.measurementVisit.findMany({
      where: {
        organizationId: req.user!.organizationId,
        ...(req.query.status ? { status: enumQuery(req.query.status, MeasurementStatus, "status") } : {}),
        ...(req.query.projectId ? { projectId: String(req.query.projectId) } : {}),
      },
      include: visitInclude,
      orderBy: [{ status: "asc" }, { scheduledAt: "asc" }, { createdAt: "desc" }],
    });
    return ok(res, rows.map(serializeVisit));
  })
);

// GET /api/measurements/projects/:projectId  -> histórico do projeto (mais recente primeiro)
router.get(
  "/projects/:projectId",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    await ensureProject(req.params.projectId, req.user!.organizationId);
    const rows = await prisma.measurementVisit.findMany({
      where: { projectId: req.params.projectId, organizationId: req.user!.organizationId },
      include: visitInclude,
      orderBy: { createdAt: "desc" },
    });
    return ok(res, rows.map(serializeVisit));
  })
);

// GET /api/measurements/projects/:projectId/rooms  -> ambientes e o que já foi medido
router.get(
  "/projects/:projectId/rooms",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    const project = await ensureProject(req.params.projectId, req.user!.organizationId);
    const [projectRooms, measures, quote] = await Promise.all([
      prisma.projectRoom.findMany({ where: { projectId: project.id }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, name: true } }),
      prisma.measurementRoom.findMany({
        where: { supersededById: null, measurement: { projectId: project.id, status: { not: "CANCELLED" } } },
        select: { roomId: true, name: true, createdAt: true, supersededById: true, measurement: { select: { id: true, status: true, doneAt: true } } },
      }),
      prisma.commercialQuote.findFirst({
        where: { projectId: project.id, status: "APPROVED", kind: "PADRAO" },
        orderBy: { approvedAt: "desc" },
        select: { items: { select: { room: true }, orderBy: { position: "asc" } } },
      }),
    ]);
    // ambientes do contrato que ainda não foram cadastrados no projeto entram como faltantes
    const known = new Set(projectRooms.map((r) => r.name.trim().toLowerCase()));
    const contractRooms = [...new Set((quote?.items ?? []).map((i) => i.room?.trim()).filter((r): r is string => Boolean(r)))]
      .filter((name) => !known.has(name.toLowerCase()))
      .map((name) => ({ id: null, name }));
    const coverage = roomCoverage(
      [...projectRooms, ...contractRooms],
      measures.map((m) => ({
        roomId: m.roomId,
        name: m.name,
        supersededById: m.supersededById,
        visitId: m.measurement.id,
        visitStatus: m.measurement.status,
        doneAt: m.measurement.doneAt,
        createdAt: m.createdAt,
      }))
    );
    return ok(res, { ...coverage, projectRooms });
  })
);

// POST /api/measurements/projects/:projectId  -> equipe cria/agenda direto
router.post(
  "/projects/:projectId",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const project = await ensureProject(req.params.projectId, req.user!.organizationId);
    const input = z
      .object({
        scheduledAt: z.coerce.date().optional().nullable(),
        technicianId: z.string().min(1).optional().nullable(),
        preferredDates: z.array(z.string().trim().max(20)).max(5).optional(),
        preferredPeriod: z.enum(MEASUREMENT_PERIODS).optional().nullable(),
        clientNotes: z.string().trim().max(2000).optional().nullable().or(z.literal("")),
        teamNotes: z.string().trim().max(2000).optional().nullable().or(z.literal("")),
        rooms: z.array(visitRoomInput).max(60).optional(),
      })
      .parse(req.body);

    const roomRows = await resolveVisitRooms(
      project.id,
      (input.rooms ?? []).map((r) => ({ ...r, scheduledAt: r.scheduledAt ?? input.scheduledAt ?? null }))
    );
    const open = await openVisitConflict(project.id, input.rooms ?? []);
    if (open) throw new BadRequestError(clashMessage);

    if (input.technicianId) {
      const t = await prisma.user.findFirst({ where: { id: input.technicianId, organizationId: req.user!.organizationId }, select: { id: true } });
      if (!t) throw new BadRequestError("Técnico inválido");
    }

    // a data da visita pode vir do primeiro ambiente agendado
    const firstRoomDate = roomRows.map((r) => r.scheduledAt).filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const scheduledAt = input.scheduledAt ?? firstRoomDate;

    const visit = await prisma.measurementVisit.create({
      data: {
        organizationId: req.user!.organizationId,
        projectId: project.id,
        status: scheduledAt ? "SCHEDULED" : "REQUESTED",
        preferredDates: input.preferredDates ?? [],
        preferredPeriod: input.preferredPeriod ?? null,
        clientNotes: nn(input.clientNotes),
        scheduledAt,
        technicianId: input.technicianId ?? null,
        teamNotes: nn(input.teamNotes),
        ...(roomRows.length ? { visitRooms: { create: roomRows } } : {}),
      },
      include: visitInclude,
    });
    if (visit.technicianId && visit.scheduledAt) {
      await notify(visit.technicianId, "Medição agendada", `${project.code} — ${project.name}: medição em ${visit.scheduledAt.toLocaleDateString("pt-BR")}.`, LINK.measurements);
    }
    // criada pela equipe (sem pedido do cliente no portal): fica registrado quem criou
    await prisma.auditLog.create({
      data: { userId: req.user!.id, action: "MEASUREMENT_CREATED_MANUALLY", entity: "MeasurementVisit", entityId: visit.id, details: { projectId: project.id, code: project.code, scheduledAt: visit.scheduledAt } },
    });
    // já nasceu com data: o cliente recebe o mesmo aviso de quando a equipe agenda depois
    if (visit.scheduledAt) {
      void sendAutomation("MEASUREMENT_SCHEDULED", {
        organizationId: req.user!.organizationId,
        clientId: visit.project?.clientId,
        vars: { "projeto.codigo": project.code, "projeto.nome": project.name, "medicao.data": fmtVisit(visit.scheduledAt) },
        dedupeKey: `measurement-scheduled:${visit.id}:${visit.scheduledAt.toISOString()}`,
      });
    }
    return ok(res, serializeVisit(visit), "Medição criada");
  })
);

// PATCH /api/measurements/:id  -> confirmar data/técnico, notas, cancelar/reabrir
router.patch(
  "/:id",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const cur = await ensureVisit(req.params.id, req.user!.organizationId);
    const input = z
      .object({
        scheduledAt: z.coerce.date().optional().nullable(),
        technicianId: z.string().min(1).optional().nullable(),
        teamNotes: z.string().trim().max(2000).optional().nullable().or(z.literal("")),
        action: z.enum(["schedule", "cancel", "reopen"]).optional(),
        rooms: z.array(visitRoomInput).max(60).optional(),
      })
      .parse(req.body);

    if (input.technicianId) {
      const t = await prisma.user.findFirst({ where: { id: input.technicianId, organizationId: req.user!.organizationId }, select: { id: true } });
      if (!t) throw new BadRequestError("Técnico inválido");
    }

    const roomRows = input.rooms === undefined
      ? null
      : await resolveVisitRooms(cur.projectId, input.rooms.map((r) => ({ ...r, scheduledAt: r.scheduledAt ?? input.scheduledAt ?? null })));
    if (input.rooms !== undefined) {
      const open = await openVisitConflict(cur.projectId, input.rooms, cur.id);
      if (open) throw new BadRequestError(clashMessage);
    }

    const data: Prisma.MeasurementVisitUpdateInput = {
      scheduledAt: input.scheduledAt === undefined ? undefined : input.scheduledAt,
      teamNotes: input.teamNotes === undefined ? undefined : nn(input.teamNotes),
      ...(roomRows ? { visitRooms: { deleteMany: {}, create: roomRows } } : {}),
      technician:
        input.technicianId === undefined
          ? undefined
          : input.technicianId
            ? { connect: { id: input.technicianId } }
            : { disconnect: true },
    };
    // remarcou: o cliente precisa confirmar de novo
    if (scheduleChanged(cur.scheduledAt, input.scheduledAt)) {
      data.clientConfirmedAt = null;
      data.rescheduleRequestedAt = null;
    }
    if (input.action === "cancel") data.status = "CANCELLED";
    if (input.action === "reopen") data.status = "REQUESTED";
    if (input.action === "schedule" || (input.scheduledAt && cur.status === "REQUESTED")) {
      const when = input.scheduledAt ?? cur.scheduledAt;
      if (!when) throw new BadRequestError("Informe a data para agendar");
      data.status = "SCHEDULED";
    }

    const visit = await prisma.measurementVisit.update({ where: { id: cur.id }, data, include: visitInclude });

    const nowScheduled = visit.status === "SCHEDULED" && (cur.status !== "SCHEDULED" || +(cur.scheduledAt ?? 0) !== +(visit.scheduledAt ?? 0));
    if (nowScheduled && visit.technicianId && visit.scheduledAt) {
      await notify(visit.technicianId, "Medição agendada", `${visit.project?.code} — ${visit.project?.name}: medição em ${visit.scheduledAt.toLocaleDateString("pt-BR")}.`, LINK.measurements);
    }
    if (nowScheduled && visit.scheduledAt) {
      void sendAutomation("MEASUREMENT_SCHEDULED", {
        organizationId: req.user!.organizationId,
        clientId: visit.project?.clientId,
        vars: {
          "projeto.codigo": visit.project?.code ?? "",
          "projeto.nome": visit.project?.name ?? "",
          "medicao.data": fmtVisit(visit.scheduledAt),
        },
        dedupeKey: `measurement-scheduled:${visit.id}:${visit.scheduledAt.toISOString()}`,
      });
    }
    return ok(res, serializeVisit(visit), "Medição atualizada");
  })
);

// POST /api/measurements/:id/done  -> conclui e dispara o prazo de 12 dias
router.post(
  "/:id/done",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const cur = await ensureVisit(req.params.id, req.user!.organizationId);
    if (cur.status === "DONE") throw new BadRequestError("Medição já concluída");
    if (cur.status === "CANCELLED") throw new BadRequestError("Medição cancelada");
    const input = z.object({ doneAt: z.coerce.date().optional(), teamNotes: z.string().trim().max(2000).optional().nullable().or(z.literal("")) }).parse(req.body);

    const doneAt = input.doneAt ?? new Date();
    const dueAt = techProjectDueDate(doneAt);
    const visit = await prisma.measurementVisit.update({
      where: { id: cur.id },
      data: {
        status: "DONE",
        doneAt,
        techProjectDueAt: dueAt,
        scheduledAt: cur.scheduledAt ?? doneAt,
        teamNotes: input.teamNotes === undefined ? undefined : nn(input.teamNotes),
      },
      include: visitInclude,
    });
    // os ambientes previstos nesta visita ficam concluídos junto com ela
    await prisma.measurementVisitRoom.updateMany({ where: { visitId: cur.id, doneAt: null }, data: { doneAt } });
    await notify(
      visit.project?.managerId,
      "Medição concluída",
      `${visit.project?.code} — ${visit.project?.name}: medição concluída. Prazo do projeto técnico: ${dueAt.toLocaleDateString("pt-BR")}.`,
      LINK.project(visit.projectId, "medicao")
    );
    return ok(res, serializeVisit(visit), "Medição concluída");
  })
);

// ---------------- Anexos e desenho da medição ----------------
// Dois tipos: FILE (foto/documento enviado) e DRAWING (desenho feito à mão no
// tablet — o canvas manda um PNG em dataURL). O desenho pode ser reaberto e
// salvo por cima, então tem PUT.

const attachmentInclude = { createdBy: { select: { id: true, name: true } } } as const;

const serializeAttachment = (a: {
  id: string; visitId: string; kind: string; title: string; fileName: string; mimeType: string;
  sizeBytes: number; notes: string | null; createdAt: Date; updatedAt: Date;
  createdBy: { id: string; name: string } | null;
}) => ({
  id: a.id,
  visitId: a.visitId,
  kind: a.kind,
  title: a.title,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  notes: a.notes,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
  createdBy: a.createdBy,
  downloadUrl: `/api/measurements/attachments/${a.id}/download`,
});


// GET /api/measurements/:id/attachments?kind=FILE|DRAWING
router.get(
  "/:id/attachments",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    await ensureVisit(req.params.id, req.user!.organizationId);
    const kind = req.query.kind ? String(req.query.kind).toUpperCase() : null;
    if (kind && kind !== "FILE" && kind !== "DRAWING") throw new BadRequestError("Tipo inválido");
    const rows = await prisma.measurementAttachment.findMany({
      where: { visitId: req.params.id, organizationId: req.user!.organizationId, ...(kind ? { kind: kind as never } : {}) },
      include: attachmentInclude,
      orderBy: { createdAt: "desc" },
    });
    return ok(res, rows.map(serializeAttachment));
  })
);

// POST /api/measurements/:id/attachments  (multipart: file + title?, notes?)
router.post(
  "/:id/attachments",
  requirePermission("organization.manage"),
  uploadDocument.single("file"),
  asyncHandler(async (req, res) => {
    const visit = await ensureVisit(req.params.id, req.user!.organizationId);
    if (!req.file) throw new BadRequestError("Arquivo é obrigatório");
    const input = z
      .object({ title: z.string().trim().max(200).optional().nullable(), notes: z.string().trim().max(2000).optional().nullable() })
      .parse(req.body);

    const key = buildStorageKey(`measurements/${visit.id}`, req.file.originalname);
    await storage.put(key, req.file.buffer, req.file.mimetype);
    const row = await prisma.measurementAttachment.create({
      data: {
        organizationId: req.user!.organizationId,
        visitId: visit.id,
        kind: "FILE",
        title: nn(input.title) ?? req.file.originalname,
        storageKey: key,
        fileName: req.file.originalname,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        notes: nn(input.notes),
        createdById: req.user!.id,
      },
      include: attachmentInclude,
    });
    return ok(res, serializeAttachment(row), "Anexo enviado");
  })
);

// POST /api/measurements/:id/drawings  { dataUrl, title?, notes? }
router.post(
  "/:id/drawings",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const visit = await ensureVisit(req.params.id, req.user!.organizationId);
    const input = z
      .object({
        dataUrl: z.string().min(32),
        title: z.string().trim().max(200).optional().nullable(),
        notes: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(req.body);

    const { buffer, mimeType } = decodeDrawingDataUrl(input.dataUrl);
    const fileName = `desenho-${Date.now()}.${mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg"}`;
    const key = buildStorageKey(`measurements/${visit.id}`, fileName);
    await storage.put(key, buffer, mimeType);

    const row = await prisma.measurementAttachment.create({
      data: {
        organizationId: req.user!.organizationId,
        visitId: visit.id,
        kind: "DRAWING",
        title: nn(input.title) ?? "Desenho da medição",
        storageKey: key,
        fileName,
        mimeType,
        sizeBytes: buffer.byteLength,
        notes: nn(input.notes),
        createdById: req.user!.id,
      },
      include: attachmentInclude,
    });
    return ok(res, serializeAttachment(row), "Desenho salvo");
  })
);

// PUT /api/measurements/drawings/:attachmentId  { dataUrl, title?, notes? }
// Regravar o desenho por cima (continuar de onde parou no tablet).
router.put(
  "/drawings/:attachmentId",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const cur = await prisma.measurementAttachment.findFirst({
      where: { id: req.params.attachmentId, organizationId: req.user!.organizationId, kind: "DRAWING" },
    });
    if (!cur) throw new NotFoundError("Desenho não encontrado");
    const input = z
      .object({
        dataUrl: z.string().min(32),
        title: z.string().trim().max(200).optional().nullable(),
        notes: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(req.body);

    const { buffer, mimeType } = decodeDrawingDataUrl(input.dataUrl);
    await storage.put(cur.storageKey, buffer, mimeType);
    const row = await prisma.measurementAttachment.update({
      where: { id: cur.id },
      data: {
        mimeType,
        sizeBytes: buffer.byteLength,
        title: input.title === undefined ? undefined : (nn(input.title) ?? cur.title),
        notes: input.notes === undefined ? undefined : nn(input.notes),
      },
      include: attachmentInclude,
    });
    return ok(res, serializeAttachment(row), "Desenho atualizado");
  })
);

// GET /api/measurements/attachments/:attachmentId/download
router.get(
  "/attachments/:attachmentId/download",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    const a = await prisma.measurementAttachment.findFirst({
      where: { id: req.params.attachmentId, organizationId: req.user!.organizationId },
    });
    if (!a) throw new NotFoundError("Anexo não encontrado");
    const signed = await storage.getSignedUrl(a.storageKey, a.fileName);
    if (signed) return res.redirect(signed);
    const stream = await storage.getStream(a.storageKey);
    res.setHeader("Content-Type", a.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(a.fileName)}"`);
    return pipeToResponse(stream, res);
  })
);

// DELETE /api/measurements/attachments/:attachmentId
router.delete(
  "/attachments/:attachmentId",
  requirePermission("organization.manage"),
  asyncHandler(async (req, res) => {
    const a = await prisma.measurementAttachment.findFirst({
      where: { id: req.params.attachmentId, organizationId: req.user!.organizationId },
    });
    if (!a) throw new NotFoundError("Anexo não encontrado");
    await storage.remove(a.storageKey).catch(() => undefined);
    await prisma.measurementAttachment.delete({ where: { id: a.id } });
    return ok(res, { id: a.id }, "Anexo removido");
  })
);

export default router;

/**
 * Produção por ambiente: /api/production/projects/:projectId/rooms
 *
 *   GET           os ambientes do pedido; na primeira vez entram os do orçamento aceito e das
 *                 peças, depois os novos aparecem como sugestão (o que a pessoa tirou não volta)
 *   POST          acrescenta um ambiente pelo nome
 *   PUT  /:id     situação, etapa em que está, prazo e observação
 *   DELETE /:id   tira o ambiente da lista
 */
import { Router } from "express";
import { z } from "zod";
import { ProductionStepKey } from "@prisma/client";
import { authenticate } from "../../middlewares/auth";
import { requireAnyPermission, requirePermission } from "../../middlewares/rbac";
import { prisma } from "../../prisma";
import { projectScope } from "../../lib/scope";
import { asyncHandler } from "../../utils/asyncHandler";
import { BadRequestError, NotFoundError } from "../../utils/ApiError";
import { ok } from "../../utils/response";
import { getOrCreateOrder } from "./production.service";
import { STEP_LABEL, STEP_ORDER } from "./steps.rules";
import { ROOM_STATUSES, ROOM_STATUS_LABEL, roomDates, roomDaysLate, roomKey, roomPieces, roomsSummary, suggestedRooms, type RoomStatus } from "./rooms.rules";

const router = Router();
router.use(authenticate);
const canEdit = requireAnyPermission(["organization.manage", "production.steps"]);

async function orderOf(projectId: string, user: Express.Request["user"]) {
  const project = await prisma.project.findFirst({ where: { id: projectId, ...projectScope(user!) }, select: { id: true } });
  if (!project) throw new NotFoundError("Projeto não encontrado");
  return getOrCreateOrder(project.id, user!.organizationId, user!.id);
}

type Row = { id: string; room: string; position: number; status: string; step: ProductionStepKey | null; dueAt: Date | null; notes: string | null; startedAt: Date | null; completedAt: Date | null };
const serialize = (r: Row, items: { ambiente: string | null; status: string }[], now = new Date()) => ({
  id: r.id,
  room: r.room,
  status: r.status,
  statusLabel: ROOM_STATUS_LABEL[r.status as RoomStatus] ?? r.status,
  step: r.step,
  stepLabel: r.step ? STEP_LABEL[r.step] : null,
  dueAt: r.dueAt,
  notes: r.notes,
  startedAt: r.startedAt,
  completedAt: r.completedAt,
  daysLate: roomDaysLate(r.dueAt, r.status, now),
  pieces: roomPieces(r.room, items),
});

router.get(
  "/projects/:projectId/rooms",
  requirePermission("organization.read"),
  asyncHandler(async (req, res) => {
    const order = await orderOf(req.params.projectId, req.user);
    const [quotes, items, existing] = await Promise.all([
      prisma.commercialQuote.findMany({
        where: { projectId: req.params.projectId, organizationId: req.user!.organizationId, status: "APPROVED" },
        orderBy: { approvedAt: "asc" },
        select: { items: { where: { included: true }, orderBy: { position: "asc" }, select: { room: true, description: true } } },
      }),
      prisma.productionItem.findMany({ where: { orderId: order.id }, select: { ambiente: true, status: true } }),
      prisma.productionRoom.findMany({ where: { orderId: order.id }, select: { room: true, position: true } }),
    ]);
    const known = new Set(existing.map((r) => roomKey(r.room)));
    const missing = suggestedRooms(quotes.flatMap((q) => q.items.map((i) => i.room || i.description)), items.map((i) => i.ambiente)).filter((r) => !known.has(roomKey(r)));
    // primeira vez: a lista começa com os ambientes do orçamento aceito e das peças
    if (!existing.length && missing.length) {
      await prisma.productionRoom.createMany({ data: missing.map((room, i) => ({ orderId: order.id, room, position: i })), skipDuplicates: true });
    }
    const rows = await prisma.productionRoom.findMany({ where: { orderId: order.id }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
    const now = new Date();
    return ok(res, {
      rooms: rows.map((r) => serialize(r, items, now)),
      summary: roomsSummary(rows),
      // ambientes do orçamento ou das peças que não estão na lista (adendo, peça nova, ou tirados à mão)
      suggested: existing.length ? missing : [],
      statuses: ROOM_STATUSES.map((s) => ({ code: s, label: ROOM_STATUS_LABEL[s] })),
      steps: STEP_ORDER.map((s) => ({ code: s, label: STEP_LABEL[s] })),
    });
  })
);

router.post(
  "/projects/:projectId/rooms",
  canEdit,
  asyncHandler(async (req, res) => {
    const { room } = z.object({ room: z.string().trim().min(1, "Diga o nome do ambiente").max(120) }).parse(req.body);
    const order = await orderOf(req.params.projectId, req.user);
    const rows = await prisma.productionRoom.findMany({ where: { orderId: order.id }, select: { room: true, position: true } });
    if (rows.some((r) => roomKey(r.room) === roomKey(room))) throw new BadRequestError(`O ambiente "${room}" já está no pedido`);
    const saved = await prisma.productionRoom.create({ data: { orderId: order.id, room, position: rows.reduce((m, r) => Math.max(m, r.position + 1), 0) } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "PRODUCTION_ROOM_ADDED", entity: "ProductionRoom", entityId: saved.id, details: { room } } });
    return ok(res, { id: saved.id }, `${room} acrescentado ao pedido`);
  })
);

router.put(
  "/projects/:projectId/rooms/:id",
  canEdit,
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        status: z.enum(ROOM_STATUSES).optional(),
        step: z.nativeEnum(ProductionStepKey).nullable().optional(),
        dueAt: z.coerce.date().nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      })
      .parse(req.body);
    const order = await orderOf(req.params.projectId, req.user);
    const cur = await prisma.productionRoom.findFirst({ where: { id: req.params.id, orderId: order.id } });
    if (!cur) throw new NotFoundError("Ambiente não encontrado neste pedido");
    // escolher a etapa de um ambiente parado já o põe em andamento
    const status: RoomStatus = input.status ?? (input.step && cur.status === "PENDING" ? "IN_PROGRESS" : (cur.status as RoomStatus));
    const saved = await prisma.productionRoom.update({
      where: { id: cur.id },
      data: { status, ...roomDates(cur, status, new Date()), step: input.step, dueAt: input.dueAt, notes: input.notes === undefined ? undefined : input.notes || null },
    });
    await prisma.auditLog.create({
      data: { userId: req.user!.id, action: "PRODUCTION_ROOM_UPDATED", entity: "ProductionRoom", entityId: cur.id, details: { room: cur.room, from: cur.status, to: status, step: saved.step } },
    });
    return ok(res, { id: saved.id }, `${cur.room}: ${ROOM_STATUS_LABEL[status].toLowerCase()}${saved.step ? ` · ${STEP_LABEL[saved.step]}` : ""}`);
  })
);

router.delete(
  "/projects/:projectId/rooms/:id",
  canEdit,
  asyncHandler(async (req, res) => {
    const order = await orderOf(req.params.projectId, req.user);
    const cur = await prisma.productionRoom.findFirst({ where: { id: req.params.id, orderId: order.id } });
    if (!cur) throw new NotFoundError("Ambiente não encontrado neste pedido");
    await prisma.productionRoom.delete({ where: { id: cur.id } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "PRODUCTION_ROOM_REMOVED", entity: "ProductionRoom", entityId: cur.id, details: { room: cur.room, status: cur.status } } });
    return ok(res, null, `${cur.room} retirado da lista`);
  })
);

export default router;

import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import { requirePermission } from "../../middlewares/rbac";
import { uploadDataFile } from "../../middlewares/upload";
import { prisma } from "../../prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../utils/ApiError";
import { ok } from "../../utils/response";
import { acceptLocation } from "../fieldwork/fieldwork.service";
import { SELF_PUNCH_MIN_GAP_MINUTES, nextSelfPunchKind, selfPunchGap, selfTimeclockBlockReason } from "./self-timeclock.rules";
import { DEFAULT_SCHEDULE, chosenWithOtherNumber, clockLinkConflicts, duplicatedClockChoices, normalizeClockNumber, parseSchedule, summarizeTeamMonth, buildMirror, parseWorkWeeks, clockDisplayName, computeHourBank, fortalezaDay, parsePunchTime, inferKinds, looksLikeSamePerson, matchClockPeople, monthsBetween, parseTimeClockFile } from "./timeclock.service";
import { nextRegistration } from "./hr.service";
import { holidaysForYear } from "./holidays.service";

const router = Router();
router.use(authenticate);

async function ensureEmployee(id: string, organizationId: string) {
  const e = await prisma.employee.findFirst({ where: { id, organizationId } });
  if (!e) throw new NotFoundError("Colaborador não encontrado");
  return e;
}

const WORKWEEK_KEY = "hr.timeclock.workweeks";

/** Jornadas por colaborador e feriados (sem ponto facultativo) dos meses pedidos. */
async function clockContext(organizationId: string, months: string[]) {
  const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
  const [row, lists] = await Promise.all([
    prisma.setting.findUnique({ where: { key: WORKWEEK_KEY } }),
    Promise.all(years.map((y) => holidaysForYear(organizationId, y))),
  ]);
  return { weeks: parseWorkWeeks(row?.value), holidays: new Set(lists.flat().filter((h) => !h.optional).map((h) => h.date)) };
}

// GET /api/hr/timeclock/entries?employeeId&from&to
router.get(
  "/entries",
  requirePermission("hr.read"),
  asyncHandler(async (req, res) => {
    const employeeId = String(req.query.employeeId ?? "").trim();
    if (!employeeId) throw new BadRequestError("employeeId é obrigatório");
    await ensureEmployee(employeeId, req.user!.organizationId);
    const where: { employeeId: string; timestamp?: { gte?: Date; lte?: Date } } = { employeeId };
    if (req.query.from || req.query.to) {
      where.timestamp = {};
      if (req.query.from) where.timestamp.gte = new Date(String(req.query.from));
      if (req.query.to) where.timestamp.lte = new Date(String(req.query.to));
    }
    const rows = await prisma.timeEntry.findMany({ where, orderBy: { timestamp: "asc" } });
    return ok(res, rows);
  })
);

// GET /api/hr/timeclock/mirror?employeeId&month=YYYY-MM  -> espelho de ponto
router.get(
  "/mirror",
  requirePermission("hr.read"),
  asyncHandler(async (req, res) => {
    const employeeId = String(req.query.employeeId ?? "").trim();
    const month = String(req.query.month ?? "").trim();
    if (!employeeId || !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestError("Informe employeeId e month (YYYY-MM)");
    const employee = await ensureEmployee(employeeId, req.user!.organizationId);
    const [y, m] = month.split("-").map(Number);
    // margem de um dia de cada lado e o mês pelo dia da loja: a batida das 22h do dia 31
    // fica no dia 31 (em UTC ela já é do mês seguinte e sumia do espelho)
    const entries = (
      await prisma.timeEntry.findMany({
        where: { employeeId, timestamp: { gte: new Date(Date.UTC(y, m - 1, 0)), lt: new Date(Date.UTC(y, m, 2)) } },
        select: { timestamp: true, kind: true },
        orderBy: { timestamp: "asc" },
      })
    ).filter((e) => fortalezaDay(e.timestamp).startsWith(month));
    const ctx = await clockContext(req.user!.organizationId, [month]);
    const mirror = buildMirror(entries, month, employee.weeklyHours, { week: ctx.weeks[employee.id], holidays: ctx.holidays });
    return ok(res, {
      employee: { id: employee.id, fullName: employee.fullName, registration: employee.registration, weeklyHours: employee.weeklyHours, week: ctx.weeks[employee.id] ?? null },
      month,
      ...mirror,
    });
  })
);

const SCHEDULE_KEY = "hr.timeclock.schedule";

// GET /api/hr/timeclock/team-summary?month=YYYY-MM -> a equipe inteira no mês: quem deve, quem tem crédito, atrasos
router.get(
  "/team-summary",
  requirePermission("hr.read"),
  asyncHandler(async (req, res) => {
    const today = fortalezaDay(new Date());
    const month = /^\d{4}-\d{2}$/.test(String(req.query.month ?? "")) ? String(req.query.month) : today.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const schedule = parseSchedule((await prisma.setting.findUnique({ where: { key: SCHEDULE_KEY } }))?.value);
    const employees = await prisma.employee.findMany({
      where: { organizationId: req.user!.organizationId, admittedAt: { lt: new Date(Date.UTC(y, m, 1)) }, OR: [{ terminatedAt: null }, { terminatedAt: { gte: new Date(Date.UTC(y, m - 1, 1)) } }] },
      select: { id: true, fullName: true, registration: true, weeklyHours: true, status: true, admittedAt: true, terminatedAt: true },
      orderBy: { fullName: "asc" },
    });
    // margem de um dia de cada lado: a batida é guardada em UTC e o dia é o da loja
    const entries = await prisma.timeEntry.findMany({
      where: { organizationId: req.user!.organizationId, timestamp: { gte: new Date(Date.UTC(y, m - 1, 0)), lt: new Date(Date.UTC(y, m, 2)) } },
      select: { employeeId: true, timestamp: true, kind: true },
      orderBy: { timestamp: "asc" },
    });
    const lastDay = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
    const ctx = await clockContext(req.user!.organizationId, [month]);
    // lançamentos do banco de horas (ajuste, compensação, pagamento) do mês: entram no saldo,
    // como no Banco de horas; antes o resumo da equipe ignorava o que o RH acertou à mão
    const adjustments = await prisma.hourBankAdjustment.findMany({
      where: { organizationId: req.user!.organizationId, date: { gte: new Date(`${month}-01T00:00:00Z`), lte: new Date(`${lastDay}T00:00:00Z`) } },
      select: { employeeId: true, minutes: true },
    });
    const rows = employees.map((e) => {
      const mine = entries.filter((x) => x.employeeId === e.id && fortalezaDay(x.timestamp).startsWith(month));
      const end = e.terminatedAt ? fortalezaDay(e.terminatedAt) : lastDay;
      const row = summarizeTeamMonth(buildMirror(mine, month, e.weeklyHours, { week: ctx.weeks[e.id], holidays: ctx.holidays }).days, { from: fortalezaDay(e.admittedAt), to: [today, lastDay, end].sort()[0], schedule });
      const adjustmentMinutes = adjustments.filter((a) => a.employeeId === e.id).reduce((sum, a) => sum + a.minutes, 0);
      return {
        employee: { id: e.id, fullName: e.fullName, registration: e.registration, status: e.status, weeklyHours: e.weeklyHours, terminatedAt: e.terminatedAt, week: ctx.weeks[e.id] ?? null },
        ...row,
        adjustmentMinutes,
        balanceMinutes: row.balanceMinutes + adjustmentMinutes,
      };
    });
    return ok(res, { month, today, schedule, rows });
  })
);

/** Janela de um dia da loja, com um dia de margem para o fuso de Fortaleza. */
function selfDayWhere(employeeId: string, day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return {
    employeeId,
    timestamp: { gte: new Date(Date.UTC(y, m - 1, d - 1)), lt: new Date(Date.UTC(y, m - 1, d + 1)) },
  };
}

async function selfDayEntries(employeeId: string, day: string) {
  const rows = await prisma.timeEntry.findMany({
    where: selfDayWhere(employeeId, day),
    orderBy: { timestamp: "asc" },
  });
  return rows.filter((e) => fortalezaDay(e.timestamp) === day);
}

const serializeSelfEntry = (e: {
  id: string;
  timestamp: Date;
  kind: string;
  source: string;
  note: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  locationConsent: boolean;
}) => ({
  id: e.id,
  timestamp: e.timestamp.toISOString(),
  kind: e.kind,
  source: e.source,
  note: e.note,
  location:
    e.latitude != null && e.longitude != null
      ? { lat: e.latitude, lng: e.longitude, accuracy: e.accuracy }
      : null,
  locationConsent: e.locationConsent,
});

const selfEmployeeSelect = {
  id: true,
  fullName: true,
  registration: true,
  status: true,
  terminatedAt: true,
  selfTimeclockEnabled: true,
  weeklyHours: true,
} as const;

const selfPunchSchema = z.object({
  consent: z.boolean().optional(),
  lat: z.number().finite().nullable().optional(),
  lng: z.number().finite().nullable().optional(),
  accuracy: z.number().finite().nullable().optional(),
});

// GET /api/hr/timeclock/me -> situação do próprio ponto hoje
router.get(
  "/me",
  requirePermission("hr.timeclock.self"),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findFirst({
      where: { organizationId: req.user!.organizationId, userId: req.user!.id },
      select: selfEmployeeSelect,
    });
    if (!employee) {
      return ok(res, {
        employee: null,
        serverNow: new Date().toISOString(),
        day: fortalezaDay(new Date()),
        entries: [],
        nextKind: "IN" as const,
        canPunch: false,
        blockReason: "Seu usuário não está vinculado a uma ficha de colaborador. Fale com o RH.",
        retryAt: null,
        minGapMinutes: SELF_PUNCH_MIN_GAP_MINUTES,
      });
    }
    const now = new Date();
    const day = fortalezaDay(now);
    const entries = await selfDayEntries(employee.id, day);
    const blockReason = selfTimeclockBlockReason(employee);
    const gap = selfPunchGap(now, entries);
    return ok(res, {
      employee,
      serverNow: now.toISOString(),
      day,
      entries: entries.map(serializeSelfEntry),
      nextKind: nextSelfPunchKind(entries),
      canPunch: !blockReason && gap.allowed,
      blockReason: blockReason ?? (gap.allowed ? null : `Aguarde ${gap.waitMinutes} minuto(s) para bater outro ponto.`),
      retryAt: gap.retryAt?.toISOString() ?? null,
      minGapMinutes: SELF_PUNCH_MIN_GAP_MINUTES,
    });
  })
);

// POST /api/hr/timeclock/me/punch -> batida do próprio colaborador, com hora do servidor
router.post(
  "/me/punch",
  requirePermission("hr.timeclock.self"),
  asyncHandler(async (req, res) => {
    const input = selfPunchSchema.parse(req.body);
    const employee = await prisma.employee.findFirst({
      where: { organizationId: req.user!.organizationId, userId: req.user!.id },
      select: selfEmployeeSelect,
    });
    if (!employee) throw new NotFoundError("Seu usuário não está vinculado a uma ficha de colaborador. Fale com o RH.");
    const blockReason = selfTimeclockBlockReason(employee);
    if (blockReason) throw new ForbiddenError(blockReason);

    const now = new Date();
    const day = fortalezaDay(now);
    const location = acceptLocation(input);
    const result = await prisma.$transaction(async (tx) => {
      // trava a ficha: dois toques ao mesmo tempo viram fila, e o segundo já enxerga a primeira batida
      await tx.$queryRaw`SELECT "id" FROM "Employee" WHERE "id" = ${employee.id} FOR UPDATE`;
      const rows = await tx.timeEntry.findMany({
        where: selfDayWhere(employee.id, day),
        orderBy: { timestamp: "asc" },
      });
      const entries = rows.filter((e) => fortalezaDay(e.timestamp) === day);
      const gap = selfPunchGap(now, entries);
      if (!gap.allowed) {
        throw new ConflictError(`Aguarde ${gap.waitMinutes} minuto(s) para bater outro ponto.`, {
          retryAt: gap.retryAt?.toISOString() ?? null,
          minGapMinutes: SELF_PUNCH_MIN_GAP_MINUTES,
        });
      }
      const entry = await tx.timeEntry.create({
        data: {
          organizationId: req.user!.organizationId,
          employeeId: employee.id,
          timestamp: now,
          kind: nextSelfPunchKind(entries),
          source: "MOBILE",
          note: null,
          latitude: location.fix?.lat ?? null,
          longitude: location.fix?.lng ?? null,
          accuracy: location.fix?.accuracy ?? null,
          locationConsent: location.consent,
          createdById: req.user!.id,
        },
      });
      return { entry, nextKind: nextSelfPunchKind([...entries, entry]) };
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "TIMEENTRY_SELF",
        entity: "TimeEntry",
        entityId: result.entry.id,
        details: {
          employeeId: employee.id,
          kind: result.entry.kind,
          source: result.entry.source,
          location: Boolean(result.entry.latitude != null && result.entry.longitude != null),
          consent: result.entry.locationConsent,
        },
      },
    });
    return ok(
      res,
      {
        entry: serializeSelfEntry(result.entry),
        day,
        nextKind: result.nextKind,
        canPunch: false,
        retryAt: new Date(now.getTime() + SELF_PUNCH_MIN_GAP_MINUTES * 60000).toISOString(),
        minGapMinutes: SELF_PUNCH_MIN_GAP_MINUTES,
      },
      "Ponto registrado"
    );
  })
);

// PUT /api/hr/timeclock/workweek { employeeId, week: [dom, seg, …, sáb] em minutos | null } -> jornada de cada dia
router.put(
  "/workweek",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z
      .object({ employeeId: z.string().min(1), week: z.array(z.number().int().min(0).max(960)).length(7).nullable() })
      .parse(req.body);
    const employee = await ensureEmployee(input.employeeId, req.user!.organizationId);
    const weeks = parseWorkWeeks((await prisma.setting.findUnique({ where: { key: WORKWEEK_KEY } }))?.value);
    if (input.week && input.week.every((m) => m === 0)) throw new BadRequestError("Informe as horas de pelo menos um dia");
    if (input.week) weeks[employee.id] = input.week;
    else delete weeks[employee.id];
    const value = JSON.stringify(weeks);
    await prisma.setting.upsert({ where: { key: WORKWEEK_KEY }, create: { key: WORKWEEK_KEY, value }, update: { value } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "TIMECLOCK_WORKWEEK_UPDATED", entity: "Employee", entityId: employee.id, details: { week: input.week } } });
    return ok(res, { week: input.week }, input.week ? "Jornada de cada dia salva" : "Jornada volta a ser a semanal ÷ 5 dias");
  })
);

// PUT /api/hr/timeclock/schedule { start: "08:00", tolerance: 10 } -> horário de entrada e tolerância para o atraso
router.put(
  "/schedule",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z.object({ start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido"), tolerance: z.coerce.number().int().min(0).max(120) }).parse(req.body);
    await prisma.setting.upsert({ where: { key: SCHEDULE_KEY }, create: { key: SCHEDULE_KEY, value: JSON.stringify(input) }, update: { value: JSON.stringify(input) } });
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "TIMECLOCK_SCHEDULE_UPDATED", entity: "Setting", entityId: SCHEDULE_KEY, details: input } });
    return ok(res, input ?? DEFAULT_SCHEDULE, "Horário de entrada salvo");
  })
);

// GET /api/hr/timeclock/hour-bank?employeeId&from=YYYY-MM-DD&to=YYYY-MM-DD
// Banco de horas: saldos diários do espelho + ajustes manuais.
router.get(
  "/hour-bank",
  requirePermission("hr.read"),
  asyncHandler(async (req, res) => {
    const employeeId = String(req.query.employeeId ?? "").trim();
    if (!employeeId) throw new BadRequestError("employeeId é obrigatório");
    const employee = await ensureEmployee(employeeId, req.user!.organizationId);

    const now = new Date();
    const from = req.query.from ? new Date(`${String(req.query.from)}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
    const to = req.query.to ? new Date(`${String(req.query.to)}T23:59:59`) : now;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new BadRequestError("Intervalo inválido");

    const entries = await prisma.timeEntry.findMany({
      // um dia de margem: o mês de cada batida é decidido pelo dia da loja, logo abaixo
      where: { employeeId, timestamp: { gte: new Date(Date.UTC(from.getFullYear(), from.getMonth(), 0)), lt: new Date(Date.UTC(to.getFullYear(), to.getMonth() + 1, 2)) } },
      select: { timestamp: true, kind: true },
      orderBy: { timestamp: "asc" },
    });

    const fromKey = from.toISOString().slice(0, 10);
    const toKey = to.toISOString().slice(0, 10);
    const months = monthsBetween(from, to);
    const ctx = await clockContext(req.user!.organizationId, months);
    const days = months
      .flatMap((month) => {
        const monthEntries = entries.filter((e) => fortalezaDay(e.timestamp).startsWith(month));
        return buildMirror(monthEntries, month, employee.weeklyHours, { week: ctx.weeks[employee.id], holidays: ctx.holidays }).days;
      })
      .filter((d) => d.date >= fromKey && d.date <= toKey);

    const adjustments = await prisma.hourBankAdjustment.findMany({
      where: { employeeId, date: { gte: new Date(`${fromKey}T00:00:00Z`), lte: new Date(`${toKey}T00:00:00Z`) } },
      include: { createdBy: { select: { id: true, name: true } } },
      orderBy: { date: "asc" },
    });

    const summary = computeHourBank(days, adjustments);
    return ok(res, {
      employee: { id: employee.id, fullName: employee.fullName, registration: employee.registration, weeklyHours: employee.weeklyHours },
      from: fromKey,
      to: toKey,
      summary,
      days,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        date: a.date.toISOString().slice(0, 10),
        minutes: a.minutes,
        kind: a.kind,
        reason: a.reason,
        author: a.createdBy?.name ?? null,
        createdAt: a.createdAt,
      })),
    });
  })
);

// POST /api/hr/timeclock/hour-bank/adjustments  { employeeId, date, minutes, kind, reason? }
router.post(
  "/hour-bank/adjustments",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        employeeId: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        minutes: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, "Informe um valor diferente de zero"),
        kind: z.enum(["ADJUSTMENT", "COMPENSATION", "PAYOUT"]).default("ADJUSTMENT"),
        reason: z.string().trim().max(500).optional().nullable(),
      })
      .parse(req.body);
    await ensureEmployee(input.employeeId, req.user!.organizationId);
    const adj = await prisma.hourBankAdjustment.create({
      data: {
        organizationId: req.user!.organizationId,
        employeeId: input.employeeId,
        date: new Date(`${input.date}T00:00:00Z`),
        minutes: input.minutes,
        kind: input.kind,
        reason: input.reason?.trim() || null,
        createdById: req.user!.id,
      },
    });
    return ok(res, adj, "Lançamento registrado");
  })
);

// DELETE /api/hr/timeclock/hour-bank/adjustments/:id
router.delete(
  "/hour-bank/adjustments/:id",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const adj = await prisma.hourBankAdjustment.findFirst({ where: { id: req.params.id, organizationId: req.user!.organizationId }, select: { id: true } });
    if (!adj) throw new NotFoundError("Lançamento não encontrado");
    await prisma.hourBankAdjustment.delete({ where: { id: adj.id } });
    return ok(res, { id: adj.id }, "Lançamento removido");
  })
);

function punchTime(raw: string, ctx: z.RefinementCtx): Date {
  const d = parsePunchTime(raw);
  if (!d) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Data e hora inválidas" });
    return z.NEVER;
  }
  return d;
}

// POST /api/hr/timeclock/entries  (manual)
router.post(
  "/entries",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        employeeId: z.string().min(1),
        timestamp: z.string().trim().min(10).max(40).transform(punchTime),
        kind: z.enum(["IN", "OUT", "BREAK_OUT", "BREAK_IN"]),
        note: z.string().trim().max(500).optional().nullable(),
      })
      .parse(req.body);
    await ensureEmployee(input.employeeId, req.user!.organizationId);
    const entry = await prisma.timeEntry.upsert({
      where: { employeeId_timestamp: { employeeId: input.employeeId, timestamp: input.timestamp } },
      create: {
        organizationId: req.user!.organizationId,
        employeeId: input.employeeId,
        timestamp: input.timestamp,
        kind: input.kind,
        source: "MANUAL",
        note: input.note ?? null,
        createdById: req.user!.id,
      },
      update: { kind: input.kind, note: input.note ?? null, source: "MANUAL", createdById: req.user!.id },
    });
    await prisma.auditLog.create({
      data: { userId: req.user!.id, action: "TIMEENTRY_MANUAL", entity: "TimeEntry", entityId: entry.id, details: { employeeId: input.employeeId } },
    });
    return ok(res, entry, "Marcação registrada");
  })
);

// DELETE /api/hr/timeclock/entries/:id
router.delete(
  "/entries/:id",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const entry = await prisma.timeEntry.findFirst({ where: { id: req.params.id, organizationId: req.user!.organizationId }, select: { id: true } });
    if (!entry) throw new NotFoundError("Marcação não encontrada");
    await prisma.timeEntry.delete({ where: { id: entry.id } });
    return ok(res, { id: entry.id }, "Marcação removida");
  })
);

/**
 * Lê o arquivo e monta o mapa "matrícula do relógio -> colaborador".
 * Usado pela conferência e pelo import, para os dois enxergarem a mesma coisa.
 */
async function mapPunches(buffer: Buffer, organizationId: string) {
  const parsed = parseTimeClockFile(buffer);
  const employees = await prisma.employee.findMany({ where: { organizationId }, select: { id: true, registration: true, clockRegistration: true, clockLinkSource: true, fullName: true, status: true } });

  const porMatricula = new Map<string, { registration: string; fileName: string | null; punches: typeof parsed.punches }>();
  for (const p of parsed.punches) {
    const cur = porMatricula.get(p.registration) ?? { registration: p.registration, fileName: p.name ?? null, punches: [] };
    if (!cur.fileName && p.name) cur.fileName = p.name;
    cur.punches.push(p);
    porMatricula.set(p.registration, cur);
  }
  // o número do relógio não é a matrícula do sistema: quem liga é matchClockPeople
  const matches = new Map(matchClockPeople([...porMatricula.values()].map((g) => ({ registration: g.registration, name: g.fileName })), employees).map((m) => [m.registration, m]));

  const rows = [...porMatricula.values()]
    .map((g) => {
      const m = matches.get(g.registration)!;
      const emp = m.employeeId ? employees.find((e) => e.id === m.employeeId) ?? null : null;
      const times = g.punches.map((p) => p.timestamp.getTime());
      return {
        registration: g.registration,
        fileName: g.fileName,
        employee: emp ? { id: emp.id, registration: emp.registration, fullName: emp.fullName, status: emp.status } : null,
        // como a ligação foi feita (RELOGIO, NOME, MATRICULA) ou por que não foi
        how: m.how as typeof m.how | "MANUAL",
        ambiguous: m.ambiguous,
        // número já gravado no cadastro de outra pessoa com nome diferente: exige escolha
        heldBy: m.heldBy,
        // vínculo pelo número feito à mão antes (ficha ou conferência): vale mesmo com nome diferente
        manualLink: m.how === "RELOGIO" && emp?.clockLinkSource === "MANUAL",
        // quem não está no cadastro pode ser cadastrado com o nome e o número do relógio
        newName: emp ? null : clockDisplayName({ registration: g.registration, name: g.fileName }),
        punches: g.punches.length,
        from: new Date(Math.min(...times)),
        to: new Date(Math.max(...times)),
        // avisos que uma pessoa precisa olhar antes de gravar
        // só vale para ligação por nome/matrícula; número com nome diferente já virou heldBy
        nameMismatch: Boolean(emp) && (m.how === "NOME" || m.how === "MATRICULA") && !looksLikeSamePerson(g.fileName, emp!.fullName),
        inactive: emp?.status !== undefined && emp.status !== "ACTIVE",
      };
    })
    .sort((a, b) => Number(a.registration) - Number(b.registration) || a.registration.localeCompare(b.registration));

  return { parsed, rows };
}

/**
 * Ligações escolhidas à mão na conferência: "número do relógio -> colaborador".
 * Vale mais que a ligação automática (nome/matrícula) e fica gravada no
 * cadastro, para as próximas importações irem direto para a pessoa certa.
 */
function parseJsonField<T>(raw: unknown, schema: z.ZodType<T>, empty: T, message: string): T {
  if (typeof raw !== "string" || !raw.trim()) return empty;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new BadRequestError(message);
  }
}

/**
 * Escolhas feitas à mão na conferência.
 *  - vinculos: "número do relógio -> colaborador"; vale mais que a ligação automática.
 *  - liberarNumeros: números que estão no cadastro de outra pessoa (heldBy) e que a
 *    pessoa mandou tirar de lá ("o nº 3 sai do cadastro de MARCIO V").
 *  - ignorar: números com heldBy que a pessoa decidiu não importar agora.
 * Número com heldBy sem nenhuma dessas escolhas trava a importação.
 */
async function applyManualLinks(rows: Awaited<ReturnType<typeof mapPunches>>["rows"], body: Record<string, unknown> | undefined, organizationId: string) {
  const links = parseJsonField(body?.vinculos, z.record(z.string().min(1).max(40), z.string().min(1)), {}, "Vínculos do ponto inválidos");
  const released = parseJsonField(body?.liberarNumeros, z.array(z.string().min(1).max(40)), [], "Números do relógio a liberar inválidos");
  const ignored = parseJsonField(body?.ignorar, z.array(z.string().min(1).max(40)), [], "Números do relógio a ignorar inválidos");
  for (const reg of released) {
    if (!rows.some((r) => r.registration === reg && r.heldBy)) throw new BadRequestError(`O nº ${reg} do relógio não está no cadastro de outra pessoa`);
  }
  const ids = [...new Set(Object.values(links))];
  if (duplicatedClockChoices(links).length) {
    throw new BadRequestError("O mesmo colaborador foi escolhido para mais de um número do relógio");
  }
  const employees = await prisma.employee.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, registration: true, fullName: true, status: true, clockRegistration: true },
  });
  // um colaborador por número: o número já gravado em outra pessoa só sai de lá se mandaram liberar
  const holders = await prisma.employee.findMany({
    where: { organizationId, clockRegistration: { in: Object.keys(links) } },
    select: { id: true, fullName: true, clockRegistration: true },
  });
  const conflicts = clockLinkConflicts(links, holders, released);
  if (conflicts.length) {
    throw new BadRequestError(
      conflicts.map((c) => `O nº ${c.registration} do relógio já está no cadastro de ${c.holder.fullName}`).join("; ") +
        ". Marque para tirar o número do cadastro dessa pessoa ou desvincule na ficha do colaborador (RH → Gerenciar)."
    );
  }
  // um número por colaborador: quem já tem outro número troca na ficha
  const other = chosenWithOtherNumber(links, employees);
  if (other.length) {
    throw new BadRequestError(
      other.map((o) => `${o.employee.fullName} já tem o nº ${o.employee.clockRegistration} do relógio`).join("; ") +
        ". Para mudar o número, use Trocar na ficha do colaborador (RH → Gerenciar)."
    );
  }
  const byId = new Map(employees.map((e) => [e.id, e]));
  const applied: string[] = [];
  for (const [reg, employeeId] of Object.entries(links)) {
    const row = rows.find((r) => r.registration === reg);
    const emp = byId.get(employeeId);
    if (!row) continue;
    if (!emp) throw new BadRequestError("Colaborador escolhido não encontrado");
    // outra linha do arquivo ligada automaticamente à mesma pessoa perde a ligação
    for (const o of rows) if (o !== row && o.employee?.id === emp.id) Object.assign(o, { employee: null, how: null, nameMismatch: false });
    Object.assign(row, { employee: emp, how: "MANUAL", nameMismatch: false, inactive: emp.status !== "ACTIVE", newName: null });
    applied.push(reg);
  }
  const pending = rows.filter((r) => r.heldBy && !r.employee && !released.includes(r.registration) && !ignored.includes(r.registration));
  if (pending.length) {
    throw new BadRequestError(
      pending.map((r) => `nº ${r.registration} "${r.fileName ?? ""}" já é usado por ${r.heldBy!.fullName}`).join("; ") +
        ". Escolha o colaborador dessas linhas na conferência (ou marque para não importar)."
    );
  }
  return { applied, links, released };
}

// POST /api/hr/timeclock/import/preview -> confere antes de gravar
router.post(
  "/import/preview",
  requirePermission("hr.timeclock.manage"),
  uploadDataFile.single("file"),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new BadRequestError("Envie o arquivo exportado do relógio de ponto");
    const { parsed, rows } = await mapPunches(req.file.buffer, req.user!.organizationId);
    if (parsed.punches.length === 0) {
      throw new BadRequestError("Nenhuma marcação reconhecida no arquivo. Formatos aceitos: exportação com cabeçalho (EnNo/DateTime) ou matrícula; data; hora.");
    }
    const naoEncontrados = rows.filter((r) => !r.employee);
    const divergentes = rows.filter((r) => r.nameMismatch);
    return ok(res, {
      fileName: req.file.originalname,
      totalPunches: parsed.punches.length,
      rowsError: parsed.errors,
      rows,
      warnings: {
        unmatched: naoEncontrados.map((r) => ({ registration: r.registration, fileName: r.fileName, punches: r.punches, ambiguous: r.ambiguous, newName: r.newName })),
        nameMismatch: divergentes.map((r) => ({ registration: r.registration, fileName: r.fileName, employee: r.employee!.fullName })),
        numberHeld: rows.filter((r) => r.heldBy).map((r) => ({ registration: r.registration, fileName: r.fileName, heldBy: r.heldBy!.fullName })),
      },
      // o import só grava com confirmarDivergencias quando há nome diferente (ligação por nome/matrícula)
      requiresConfirmation: divergentes.length > 0,
      // número já usado por outra pessoa: não há "importar mesmo assim", só escolha linha a linha
      requiresChoice: rows.some((r) => r.heldBy),
    });
  })
);

// POST /api/hr/timeclock/import  (multipart: file exportado do aparelho)
router.post(
  "/import",
  requirePermission("hr.timeclock.manage"),
  uploadDataFile.single("file"),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new BadRequestError("Envie o arquivo exportado do relógio de ponto");
    const confirmarDivergencias = String(req.body?.confirmarDivergencias ?? "") === "true";
    const { parsed, rows } = await mapPunches(req.file.buffer, req.user!.organizationId);
    if (parsed.punches.length === 0) {
      throw new BadRequestError("Nenhuma marcação reconhecida no arquivo. Formatos aceitos: exportação com cabeçalho (EnNo/DateTime) ou matrícula; data; hora.");
    }
    const manual = await applyManualLinks(rows, req.body, req.user!.organizationId);
    // Nome do relógio diferente do cadastro numa ligação por nome/matrícula: exige
    // confirmação explícita. Número de outra pessoa (heldBy) não passa por aqui:
    // applyManualLinks já exigiu a escolha linha a linha.
    const divergentes = rows.filter((r) => r.nameMismatch);
    if (divergentes.length && !confirmarDivergencias) {
      throw new BadRequestError(
        `O nome no relógio não bate com o cadastro em ${divergentes.length} matrícula(s): ` +
          divergentes.map((d) => `${d.registration} "${d.fileName}" -> "${d.employee!.fullName}"`).join("; ") +
          ". Confira em Conferir arquivo antes de importar."
      );
    }

    const byRegistration = new Map(rows.filter((r) => r.employee).map((r) => [r.registration, r.employee!.id]));
    const lookup = (reg: string) => byRegistration.get(reg);

    // Número liberado: sai do cadastro de quem tinha (a pessoa marcou isso na conferência).
    for (const reg of manual.released) {
      const row = rows.find((r) => r.registration === reg)!;
      await prisma.employee.updateMany({
        where: { organizationId: req.user!.organizationId, clockRegistration: reg, id: { not: row.employee?.id ?? "" } },
        data: { clockRegistration: null, clockLinkSource: null },
      });
      await prisma.auditLog.create({
        data: { userId: req.user!.id, action: "TIMECLOCK_NUMBER_RELEASED", entity: "Employee", entityId: row.heldBy!.id, details: { clockRegistration: reg, fileName: row.fileName, to: row.employee?.id ?? null } },
      });
    }
    // Ligado pelo nome, pela matrícula ou à mão: guarda o número do relógio no
    // cadastro, para a próxima importação não depender do nome.
    for (const r of rows) {
      if (!r.employee || !(r.how === "NOME" || r.how === "MATRICULA" || r.how === "MANUAL")) continue;
      await prisma.employee.update({ where: { id: r.employee.id }, data: { clockRegistration: r.registration, clockLinkSource: r.how === "MANUAL" ? "MANUAL" : "AUTO" } });
    }
    if (manual.applied.length) {
      await prisma.auditLog.create({
        data: { userId: req.user!.id, action: "TIMECLOCK_MANUAL_LINK", entity: "TimeEntryImport", entityId: req.file.originalname, details: { links: manual.links, released: manual.released } },
      });
    }
    // Quem não está no cadastro: cadastra o colaborador com o nome e o número do relógio.
    // Não cria usuário de acesso ao sistema — só a ficha, para o ponto ter onde ficar.
    const cadastrar = String(req.body?.cadastrarNaoEncontrados ?? "") === "true";
    const cadastrados: { registration: string; fullName: string; clockRegistration: string }[] = [];
    if (cadastrar) {
      // número de outra pessoa só vira cadastro novo quando mandaram liberar o número
      for (const r of rows.filter((x) => !x.employee && (!x.heldBy || manual.released.includes(x.registration)))) {
        const fullName = r.newName ?? `COLABORADOR ${r.registration}`;
        const emp = await prisma.employee.create({
          data: { organizationId: req.user!.organizationId, registration: await nextRegistration(req.user!.organizationId), clockRegistration: r.registration, clockLinkSource: r.heldBy ? "MANUAL" : "AUTO", fullName, admittedAt: r.from, status: "ACTIVE" },
        });
        byRegistration.set(r.registration, emp.id);
        cadastrados.push({ registration: emp.registration, fullName, clockRegistration: r.registration });
        await prisma.auditLog.create({ data: { userId: req.user!.id, action: "EMPLOYEE_CREATED_FROM_TIMECLOCK", entity: "Employee", entityId: emp.id, details: { registration: emp.registration, clockRegistration: r.registration, fullName } } });
      }
    }

    const timestamps = parsed.punches.map((p) => p.timestamp.getTime());
    const periodFrom = new Date(Math.min(...timestamps));
    const periodTo = new Date(Math.max(...timestamps));

    const imp = await prisma.timeEntryImport.create({
      data: {
        organizationId: req.user!.organizationId,
        fileName: req.file.originalname,
        periodFrom,
        periodTo,
        importedById: req.user!.id,
        rowsOk: 0,
        rowsError: parsed.errors,
      },
    });

    // agrupa por colaborador+dia para inferir o tipo de marcação
    const groups = new Map<string, { employeeId: string; day: string; punches: { at: Date; label?: string | null }[] }>();
    let unmatched = 0;
    for (const p of parsed.punches) {
      const empId = lookup(p.registration);
      if (!empId) {
        unmatched++;
        continue;
      }
      // dia da loja: uma batida às 22h pertence ao dia dela, não ao seguinte em UTC
      const day = fortalezaDay(p.timestamp);
      const gkey = `${empId}|${day}`;
      const g = groups.get(gkey) ?? { employeeId: empId, day, punches: [] };
      g.punches.push({ at: p.timestamp, label: p.label });
      groups.set(gkey, g);
    }

    const data: { organizationId: string; employeeId: string; timestamp: Date; kind: "IN" | "OUT" | "BREAK_OUT" | "BREAK_IN"; source: "DEVICE_IMPORT"; importId: string; note: string | null }[] = [];
    for (const g of groups.values()) {
      const sorted = g.punches.slice().sort((a, b) => a.at.getTime() - b.at.getTime());
      // o tipo vem da ordem do dia; o rótulo do aparelho fica só como registro
      const kinds = inferKinds(sorted.map((s) => s.at));
      sorted.forEach((s2, i) => {
        data.push({ organizationId: req.user!.organizationId, employeeId: g.employeeId, timestamp: s2.at, kind: kinds[i], source: "DEVICE_IMPORT", importId: imp.id, note: s2.label ?? null });
      });
    }

    const created = await prisma.timeEntry.createMany({ data, skipDuplicates: true });
    await prisma.timeEntryImport.update({
      where: { id: imp.id },
      data: { rowsOk: created.count, rowsError: parsed.errors + unmatched },
    });
    await prisma.auditLog.create({
      data: { userId: req.user!.id, action: "TIMEENTRY_IMPORT", entity: "TimeEntryImport", entityId: imp.id, details: { fileName: req.file.originalname, ok: created.count } },
    });

    return ok(
      res,
      {
        importId: imp.id,
        reconhecidas: parsed.punches.length,
        importadas: created.count,
        semColaborador: unmatched,
        cadastrados,
        linhasInvalidas: parsed.errors,
        periodo: { de: periodFrom, ate: periodTo },
      },
      "Arquivo importado"
    );
  })
);

// PUT /api/hr/timeclock/employees/:id/self-access { enabled: true | false }
// Liberação individual do ponto pelo celular (além da permissão do perfil).
router.put(
  "/employees/:id/self-access",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z.object({ enabled: z.boolean() }).parse(req.body);
    const employee = await ensureEmployee(req.params.id, req.user!.organizationId);
    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: { selfTimeclockEnabled: input.enabled },
      select: { id: true, fullName: true, selfTimeclockEnabled: true, userId: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "TIMECLOCK_SELF_ACCESS_UPDATED",
        entity: "Employee",
        entityId: employee.id,
        details: { enabled: input.enabled },
      },
    });
    return ok(
      res,
      updated,
      input.enabled ? "Ponto pelo celular liberado para este colaborador" : "Ponto pelo celular bloqueado para este colaborador"
    );
  })
);

// PUT /api/hr/timeclock/employees/:id/clock-registration { clockRegistration: "3" | "" }
// Vincular, trocar ou desvincular (vazio) o número do relógio na ficha do colaborador.
// Fica como vínculo manual: vale mais que a ligação automática nas importações.
router.put(
  "/employees/:id/clock-registration",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const input = z.object({ clockRegistration: z.string().max(40).nullable().optional() }).parse(req.body);
    const next = normalizeClockNumber(input.clockRegistration);
    if (next === null) throw new BadRequestError("Número do relógio inválido: use só números ou letras, como aparece no aparelho");
    const employee = await ensureEmployee(req.params.id, req.user!.organizationId);
    const previous = employee.clockRegistration;
    if (next && next !== previous) {
      const holder = await prisma.employee.findFirst({
        where: { organizationId: req.user!.organizationId, clockRegistration: next, id: { not: employee.id } },
        select: { fullName: true, registration: true },
      });
      if (holder) throw new BadRequestError(`O nº ${next} do relógio já está no cadastro de ${holder.fullName} (${holder.registration}). Desvincule lá antes.`);
    }
    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: next ? { clockRegistration: next, clockLinkSource: "MANUAL" } : { clockRegistration: null, clockLinkSource: null },
      select: { id: true, fullName: true, clockRegistration: true, clockLinkSource: true },
    });
    const action = !next ? "TIMECLOCK_NUMBER_UNLINKED" : previous ? "TIMECLOCK_NUMBER_CHANGED" : "TIMECLOCK_NUMBER_LINKED";
    await prisma.auditLog.create({ data: { userId: req.user!.id, action, entity: "Employee", entityId: employee.id, details: { from: previous, to: next || null } } });
    return ok(res, updated, !next ? "Número do relógio desvinculado" : previous ? `Número do relógio trocado para ${next}` : `Número ${next} do relógio vinculado`);
  })
);

// DELETE /api/hr/timeclock/imports/:id — desfaz uma importação: tira as marcações que vieram dela.
// Marcação lançada à mão e de outras importações ficam; colaboradores cadastrados também.
router.delete(
  "/imports/:id",
  requirePermission("hr.timeclock.manage"),
  asyncHandler(async (req, res) => {
    const imp = await prisma.timeEntryImport.findFirst({ where: { id: req.params.id, organizationId: req.user!.organizationId } });
    if (!imp) throw new NotFoundError("Importação não encontrada");
    const [removed] = await prisma.$transaction([
      prisma.timeEntry.deleteMany({ where: { importId: imp.id, organizationId: req.user!.organizationId } }),
      prisma.timeEntryImport.delete({ where: { id: imp.id } }),
    ]);
    await prisma.auditLog.create({ data: { userId: req.user!.id, action: "TIMEENTRY_IMPORT_UNDONE", entity: "TimeEntryImport", entityId: imp.id, details: { fileName: imp.fileName, removed: removed.count } } });
    return ok(res, { removed: removed.count }, `Importação desfeita: ${removed.count} marcações removidas`);
  })
);

// GET /api/hr/timeclock/imports  (histórico)
router.get(
  "/imports",
  requirePermission("hr.read"),
  asyncHandler(async (req, res) => {
    const rows = await prisma.timeEntryImport.findMany({
      where: { organizationId: req.user!.organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return ok(res, rows);
  })
);

export default router;

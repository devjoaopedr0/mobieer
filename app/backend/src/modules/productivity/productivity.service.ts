/**
 * §5 — Coleta dos dados reais do mês para os indicadores. Cada fonte é lida
 * uma vez para a equipe inteira e depois separada por pessoa.
 */
import { prisma } from "../../prisma";
import { buildMirror, computeHourBank, parseWorkWeeks } from "../hr/timeclock.service";
import { holidaysForYear } from "../hr/holidays.service";
import type { MonthRange, RawUserMonth } from "./productivity.rules";
import { PRODUCTION_SECTORS, SECTOR_LABEL, type ProductionSector } from "../production/shopfloor.service";
import { areaFromMeasures, edgeIndex, stepKeyOf, stepMetrics, type StepDone } from "./step-metrics.rules";
import { measuresText } from "../production/labels.rules";
import type { CsvPeca } from "../promob/promob.csv";

const empty = (): RawUserMonth => ({ activities: [], timeLogs: [], stepsCompleted: 0, tasks: [], clock: null });

export async function loadMonth(organizationId: string, range: MonthRange, userIds: string[], now = new Date()) {
  const inMonth = { gte: range.start, lt: range.end };
  const [activities, timeLogs, steps, tasks, employees] = await Promise.all([
    prisma.activity.findMany({
      where: { organizationId, employeeId: { in: userIds }, date: inMonth, status: { not: "CANCELLED" } },
      select: { employeeId: true, status: true, startTime: true, endTime: true },
    }),
    prisma.productionTimeLog.findMany({
      where: { organizationId, userId: { in: userIds }, startedAt: inMonth },
      select: { userId: true, minutes: true, itemId: true, sector: true },
    }),
    prisma.productionItemEvent.groupBy({
      by: ["createdById"],
      where: { action: "COMPLETE", createdById: { in: userIds }, createdAt: inMonth, item: { organizationId } },
      _count: { _all: true },
    }),
    // tarefas concluídas no mês + abertas com prazo até o fim do mês
    prisma.kanbanTask.findMany({
      where: {
        assigneeId: { in: userIds },
        column: { board: { organizationId } },
        OR: [{ completedAt: inMonth }, { completedAt: null, dueAt: { lt: range.end } }],
      },
      select: { assigneeId: true, dueAt: true, completedAt: true },
    }),
    prisma.employee.findMany({
      where: { organizationId, userId: { in: userIds } },
      select: { id: true, userId: true, weeklyHours: true },
    }),
  ]);

  const out = new Map<string, RawUserMonth>(userIds.map((id) => [id, empty()]));
  for (const a of activities) out.get(a.employeeId)?.activities.push(a);
  for (const l of timeLogs) out.get(l.userId)?.timeLogs.push(l);
  for (const s of steps) if (s.createdById) out.get(s.createdById)!.stepsCompleted = s._count._all;
  for (const t of tasks) if (t.assigneeId) out.get(t.assigneeId)?.tasks.push(t);

  if (employees.length) {
    const entries = await prisma.timeEntry.findMany({
      where: { employeeId: { in: employees.map((e) => e.id) }, timestamp: inMonth },
      select: { employeeId: true, timestamp: true, kind: true },
    });
    // dia que ainda não chegou não é falta
    const hoje = now.toISOString().slice(0, 10);
    const [weeksRow, holidays] = await Promise.all([
      prisma.setting.findUnique({ where: { key: "hr.timeclock.workweeks" } }),
      holidaysForYear(organizationId, Number(range.month.slice(0, 4))),
    ]);
    const weeks = parseWorkWeeks(weeksRow?.value);
    const off = new Set(holidays.filter((h) => !h.optional).map((h) => h.date));
    for (const e of employees) {
      const mine = entries.filter((x) => x.employeeId === e.id);
      const days = buildMirror(mine, range.month, e.weeklyHours, { week: weeks[e.id], holidays: off }).days.filter((d) => d.date <= hoje);
      const bank = computeHourBank(days, []);
      // sem nenhuma marcação no mês, o ponto não foi importado: não é "N faltas"
      out.get(e.userId!)!.clock = mine.length
        ? { workedMinutes: bank.workedMinutes, overtimeMinutes: bank.overtimeMinutes, faltas: bank.faltas }
        : null;
    }
  }
  return out;
}

/** Peças concluídas por etapa no mês: leitura do setor (chão de fábrica) e etapas do roteiro da peça. */
const STEP_ITEM = { quantidade: true, descricao: true, referencia: true, ambiente: true, medidas: true, fita: true, sourceImportId: true } as const;
type StepItem = { quantidade: number; descricao: string; referencia: string | null; ambiente: string | null; medidas: string | null; fita: string | null; sourceImportId: string | null };

/** Metros de fita das importações do Promob de onde as peças vieram. */
async function loadEdges(organizationId: string, items: StepItem[]) {
  const ids = [...new Set(items.map((i) => i.sourceImportId).filter((x): x is string => !!x))];
  const imports = ids.length ? await prisma.promobImport.findMany({ where: { id: { in: ids }, organizationId }, select: { id: true, parsedJson: true } }) : [];
  return new Map(
    imports.map((imp) => {
      const pecas = (imp.parsedJson as { pecas?: CsvPeca[] } | null)?.pecas ?? [];
      return [imp.id, edgeIndex(pecas.map((p) => ({ ...p, medidas: measuresText(p), fita: p.borda })))] as const;
    })
  );
}

export async function loadStepMetrics(organizationId: string, range: MonthRange) {
  const inMonth = { gte: range.start, lt: range.end };
  const [events, route] = await Promise.all([
    prisma.productionItemEvent.findMany({
      where: { action: "COMPLETE", sector: { not: null }, createdAt: inMonth, item: { organizationId } },
      select: { itemId: true, sector: true, item: { select: STEP_ITEM }, createdBy: { select: { name: true } } },
    }),
    prisma.pieceStepProgress.findMany({
      where: { status: "DONE", doneAt: inMonth, item: { organizationId } },
      select: { itemId: true, item: { select: STEP_ITEM }, doneBy: { select: { name: true } }, routeStep: { select: { name: true, position: true } } },
    }),
  ]);
  const sectorKeys = new Map(PRODUCTION_SECTORS.map((s) => [stepKeyOf(SECTOR_LABEL[s]), s]));
  const edges = await loadEdges(
    organizationId,
    [...events.filter((e) => e.sector === "FITA_BORDA"), ...route.filter((p) => sectorKeys.get(stepKeyOf(p.routeStep.name)) === "FITA_BORDA")].map((x) => x.item)
  );
  const measureOf = (sector: ProductionSector, it: StepItem): number | null => {
    const units = it.quantidade || 1;
    if (sector === "CORTE") return areaFromMeasures(it.medidas, units);
    if (sector === "FITA_BORDA" && it.sourceImportId) return edges.get(it.sourceImportId)?.(it, units) ?? null;
    return null;
  };
  const rows: StepDone[] = [
    ...events.map((e) => {
      const s = e.sector as ProductionSector;
      return { key: s, label: SECTOR_LABEL[s] ?? s, order: PRODUCTION_SECTORS.indexOf(s), itemId: e.itemId, units: e.item.quantidade || 1, person: e.createdBy?.name ?? null, measure: measureOf(s, e.item) };
    }),
    ...route.map((p) => {
      // etapa do roteiro com o mesmo nome de um setor (ex.: "Corte") soma com ele
      const sector = sectorKeys.get(stepKeyOf(p.routeStep.name));
      return sector
        ? { key: sector, label: SECTOR_LABEL[sector], order: PRODUCTION_SECTORS.indexOf(sector), itemId: p.itemId, units: p.item.quantidade || 1, person: p.doneBy?.name ?? null, measure: measureOf(sector, p.item) }
        : { key: `ROTA:${stepKeyOf(p.routeStep.name)}`, label: p.routeStep.name, order: 100 + p.routeStep.position, itemId: p.itemId, units: p.item.quantidade || 1, person: p.doneBy?.name ?? null };
    }),
  ];
  return stepMetrics(rows);
}

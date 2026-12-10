import { useEffect, useMemo, useRef, useState } from "react";
import { type UseMutationResult, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Hammer, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPatch } from "@/services/api";
import { cn } from "@/lib/utils";
import { OperationBoard, whenText, type BoardGroup, type BoardRow, type BoardTone } from "@/components/operation-board";

type TimelineEvent = {
  id: string; title: string; startAt: string; endAt: string; status: string; clientName?: string | null; projectId?: string | null;
  type: { id: string; name: string; color: string }; typeId: string;
};
type AssemblyState = "IN_PROGRESS" | "LATE" | "SCHEDULED" | "COMPLETED" | "CANCELLED";
type RoomState = "PENDENTE" | "HOJE" | "ATRASADO" | "CONCLUIDO";
type BoardRoom = {
  id: string; roomId: string | null; name: string; scheduledFor: string | null; dueAt: string | null; doneAt: string | null;
  notes: string | null; state: RoomState; stateLabel: string;
};
type BoardEvent = {
  id: string; title: string; status: string; state: AssemblyState; stateLabel: string; startAt: string; endAt: string; completedAt: string | null;
  durationMinutes: number; durationLabel: string; clientName: string | null; project: { id: string | null; code: string; name: string | null } | null;
  responsible: { id: string; name: string }; team: string | null; crew: { id: string; name: string }[]; conflicts: { id: string; title: string; startAt: string }[];
  rooms: BoardRoom[];
};
type Board = { events: BoardEvent[]; kpis: { inProgress: number; scheduled: number; completedInPeriod: number; late: number; conflicts: number } };
const STATE_TONE: Record<AssemblyState, BoardTone> = { IN_PROGRESS: "primary", LATE: "danger", SCHEDULED: "info", COMPLETED: "success", CANCELLED: "muted" };
const STATE_RING: Record<AssemblyState, string> = { IN_PROGRESS: "ring-2 ring-blue-600", LATE: "ring-2 ring-red-600", SCHEDULED: "", COMPLETED: "opacity-60", CANCELLED: "opacity-40" };

const roomKey = (r: { roomId?: string | null; name: string }) => (r.roomId ? `id:${r.roomId}` : `name:${r.name.trim().toLowerCase()}`);

type Order = { id: string; stage: string; estimatedDeliveryAt: string | null; project?: { id: string; code: string; name: string; clientName: string | null } };

const DAY = 86_400_000;
const PX = 30; // largura de um dia
const FORECAST_DAYS = 3; // duração estimada da montagem que ainda não tem data
const TEAMS_KEY = "mobieer.montagens.equipes";

const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dayIndex = (from: Date, d: Date) => Math.round((startOfDay(d).getTime() - from.getTime()) / DAY);
const isAssembly = (name: string) => /montag|instala/i.test(name);
const short = (d: Date) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

function readTeams(): number | null {
  try { const v = Number(localStorage.getItem(TEAMS_KEY)); return v > 0 ? v : null; } catch { return null; }
}

/**
 * Montagens em barras ao longo dos meses: cada compromisso ocupa os dias que
 * dura. Arrastar a barra muda a data (mantendo a duração); arrastar a ponta
 * direita muda quanto tempo dura. Em cima, quantas montagens acontecem em cada
 * dia contra as equipes disponíveis — o dia em vermelho mostra quando falta gente.
 * As previstas (pedido na produção com previsão de entrega e sem montagem
 * marcada) aparecem tracejadas.
 */
export function AssemblyTimeline({ typeIds, onOpen }: { typeIds: string[]; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [cursor, setCursor] = useState(() => { const d = startOfDay(new Date()); d.setDate(1); return d; });
  const [months, setMonths] = useState(3);
  const [teams, setTeams] = useState<number | null>(() => readTeams());
  const [roomId, setRoomId] = useState("ALL");
  const from = useMemo(() => addDays(cursor, -cursor.getDay()), [cursor]);
  const to = useMemo(() => { const d = new Date(cursor); d.setMonth(d.getMonth() + months); return d; }, [cursor, months]);
  const days = Math.round((to.getTime() - from.getTime()) / DAY);

  const events = useQuery({
    queryKey: ["agenda", "timeline", from.toISOString(), to.toISOString()],
    queryFn: () => apiGet<{ data: TimelineEvent[] }>("/agenda", { from: from.toISOString(), to: to.toISOString() }),
  });
  const orders = useQuery({ queryKey: ["production", "timeline"], queryFn: () => apiGet<{ data: Order[] }>("/production"), retry: false });
  // andamento: situação de cada montagem, conflitos e indicadores do período (backend: assembly-board.rules)
  const board = useQuery({
    queryKey: ["agenda", "assembly-board", from.toISOString(), to.toISOString()],
    queryFn: () => apiGet<{ data: Board }>("/agenda/assembly-board", { from: from.toISOString(), to: to.toISOString() }),
  });
  const boardById = useMemo(() => new Map((board.data?.data.events ?? []).map((e) => [e.id, e])), [board.data]);
  const roomOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of board.data?.data.events ?? []) for (const r of e.rooms ?? []) map.set(roomKey(r), r.name);
    return [...map.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  }, [board.data]);
  // com um ambiente escolhido, só aparecem as montagens que o incluem
  const visibleIds = useMemo(() => {
    if (roomId === "ALL") return null;
    const set = new Set<string>();
    for (const e of board.data?.data.events ?? []) if (e.rooms.some((r) => roomKey(r) === roomId)) set.add(e.id);
    return set;
  }, [board.data, roomId]);
  const contractors = useQuery({ queryKey: ["contractors", "timeline"], queryFn: () => apiGet<{ data: { active: boolean; engagement?: string }[] }>("/contractors"), retry: false });
  const defaultTeams = Math.max(1, (contractors.data?.data ?? []).filter((c) => c.active).length);
  const capacity = teams ?? defaultTeams;
  useEffect(() => { try { if (teams) localStorage.setItem(TEAMS_KEY, String(teams)); } catch { /* sem armazenamento: vale só nesta tela */ } }, [teams]);

  const rows = useMemo(
    () => (events.data?.data ?? [])
      .filter((e) => typeIds.includes(e.typeId) && e.status !== "CANCELLED" && (!visibleIds || visibleIds.has(e.id)))
      .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [events.data, typeIds, visibleIds]
  );
  // pedido na fábrica, com previsão de entrega, e sem montagem marcada para o projeto
  const forecasts = useMemo(() => {
    if (roomId !== "ALL") return [];
    const scheduled = new Set(rows.filter((r) => isAssembly(r.type.name) && r.projectId).map((r) => r.projectId));
    return (orders.data?.data ?? [])
      .filter((o) => o.estimatedDeliveryAt && o.stage !== "DELIVERED" && o.project && !scheduled.has(o.project.id))
      .map((o) => ({ id: o.id, label: `${o.project!.code} — ${o.project!.clientName ?? o.project!.name}`, start: startOfDay(new Date(o.estimatedDeliveryAt!)) }))
      .filter((f) => f.start < to && addDays(f.start, FORECAST_DAYS) > from);
  }, [orders.data, rows, from, to, roomId]);

  // montagens acontecendo em cada dia (marcadas e previstas)
  const load = useMemo(() => {
    const booked = Array.from({ length: days }, () => 0);
    const planned = Array.from({ length: days }, () => 0);
    for (const r of rows.filter((x) => isAssembly(x.type.name))) {
      const a = Math.max(0, dayIndex(from, new Date(r.startAt)));
      const b = Math.min(days - 1, dayIndex(from, new Date(new Date(r.endAt).getTime() - 1)));
      for (let i = a; i <= b; i++) booked[i]++;
    }
    for (const f of forecasts) {
      const a = Math.max(0, dayIndex(from, f.start));
      for (let i = a; i < Math.min(days, a + FORECAST_DAYS); i++) planned[i]++;
    }
    return { booked, planned };
  }, [rows, forecasts, from, days]);
  const excess = load.booked.map((b, i) => b + load.planned[i] - capacity);
  const firstShort = excess.findIndex((v, i) => v > 0 && addDays(from, i).getDay() !== 0);

  type MoveVars = { id: string; startAt: Date; endAt: Date; force?: boolean };
  const move: UseMutationResult<unknown, unknown, MoveVars> = useMutation({
    mutationFn: (v: MoveVars) => apiPatch(`/agenda/${v.id}/move`, { startAt: v.startAt.toISOString(), endAt: v.endAt.toISOString(), forceConflict: v.force ?? false }),
    onSuccess: () => { toast.success("Data alterada"); qc.invalidateQueries({ queryKey: ["agenda"] }); },
    onError: (e: unknown, v: MoveVars): void => {
      const err = e as { status?: number; message?: string };
      if (err.status === 409 && !v.force && confirm("Já tem compromisso nesse horário para alguém da equipe. Mover mesmo assim?")) {
        move.mutate({ ...v, force: true });
        return;
      }
      toast.error(err.message ?? "Não foi possível mudar a data");
      qc.invalidateQueries({ queryKey: ["agenda"] });
    },
  });

  // arrastar: barra inteira muda a data; ponta direita muda a duração
  const drag = useRef<{ id: string; mode: "move" | "end"; x: number; start: Date; end: Date } | null>(null);
  const [delta, setDelta] = useState<{ id: string; mode: "move" | "end"; days: number } | null>(null);
  const onDown = (ev: React.PointerEvent, e: TimelineEvent, mode: "move" | "end") => {
    ev.stopPropagation();
    try {
      (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    } catch {
      // sem captura, o arrasto continua pelos eventos do quadro
    }
    drag.current = { id: e.id, mode, x: ev.clientX, start: new Date(e.startAt), end: new Date(e.endAt) };
    setDelta({ id: e.id, mode, days: 0 });
  };
  const onMove = (ev: React.PointerEvent) => {
    if (!drag.current) return;
    setDelta({ id: drag.current.id, mode: drag.current.mode, days: Math.round((ev.clientX - drag.current.x) / PX) });
  };
  const onUp = () => {
    const d = drag.current;
    const n = delta?.days ?? 0;
    drag.current = null;
    setDelta(null);
    if (!d) return;
    if (n === 0) return d.mode === "move" ? onOpen(d.id) : undefined;
    const startAt = d.mode === "move" ? new Date(d.start.getTime() + n * DAY) : d.start;
    const endAt = new Date(d.end.getTime() + n * DAY);
    if (endAt <= startAt) return toast.error("A montagem precisa durar pelo menos um dia");
    move.mutate({ id: d.id, startAt, endAt });
  };

  const width = days * PX;
  const monthMarks = Array.from({ length: days }, (_, i) => addDays(from, i)).map((d, i) => ({ d, i })).filter(({ d, i }) => i === 0 || d.getDate() === 1);

  const k = board.data?.data.kpis;
  const toRow = (e: BoardEvent): BoardRow => ({
    id: e.id,
    title: e.title,
    client: e.clientName,
    project: e.project ? [e.project.code, e.project.name].filter(Boolean).join(" — ") : null,
    who: [e.responsible.name, ...e.crew.filter((c) => c.id !== e.responsible.id).map((c) => c.name), e.team].filter(Boolean).join(", "),
    start: whenText(e.startAt),
    forecast: e.state === "COMPLETED" && e.completedAt ? `concluída ${whenText(e.completedAt)}` : whenText(e.endAt),
    duration: e.durationLabel,
    status: e.stateLabel,
    tone: STATE_TONE[e.state],
    alerts: [
      ...(e.state === "LATE" ? [`Passou do término previsto (${whenText(e.endAt)}) sem ser concluída`] : []),
      ...e.rooms.filter((r) => r.state === "ATRASADO").map((r) => `Ambiente ${r.name} passou do prazo (${whenText(r.dueAt ?? r.scheduledFor)})`),
      ...e.conflicts.map((c) => `Conflito de agenda com "${c.title}" (${whenText(c.startAt)})`),
    ],
  });
  const all = (board.data?.data.events ?? []).filter((e) => roomId === "ALL" || e.rooms.some((r) => roomKey(r) === roomId));
  const lateRooms = all.reduce((n, e) => n + e.rooms.filter((r) => r.state === "ATRASADO").length, 0);
  const groups: BoardGroup[] = [
    { key: "IN_PROGRESS", label: "Em andamento", tone: "primary", rows: all.filter((e) => e.state === "IN_PROGRESS").map(toRow), empty: "Nenhuma montagem acontecendo agora." },
    { key: "LATE", label: "Atrasadas", tone: "danger", rows: all.filter((e) => e.state === "LATE").map(toRow), empty: "Nenhuma montagem atrasada." },
    { key: "SCHEDULED", label: "Agendadas (próximas)", tone: "info", rows: all.filter((e) => e.state === "SCHEDULED").map(toRow), empty: "Nenhuma montagem marcada no período." },
    { key: "COMPLETED", label: "Concluídas no período", tone: "success", rows: all.filter((e) => e.state === "COMPLETED").map(toRow).reverse(), collapsed: true, empty: "Nenhuma montagem concluída no período." },
  ];

  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button variant="outline" size="icon" onClick={() => setCursor((c) => { const d = new Date(c); d.setMonth(d.getMonth() - 1); return d; })}><ChevronLeft /></Button>
          <Button variant="outline" onClick={() => setCursor(() => { const d = startOfDay(new Date()); d.setDate(1); return d; })}>Hoje</Button>
          <Button variant="outline" size="icon" onClick={() => setCursor((c) => { const d = new Date(c); d.setMonth(d.getMonth() + 1); return d; })}><ChevronRight /></Button>
          <span className="font-semibold capitalize">{cursor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</span>
          <select className="h-9 rounded-md border bg-background px-2" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {[1, 2, 3, 6].map((m) => <option key={m} value={m}>{m === 1 ? "1 mês" : `${m} meses`}</option>)}
          </select>
          {roomOptions.length > 0 && (
            <select className="h-9 max-w-52 rounded-md border bg-background px-2" value={roomId} onChange={(e) => setRoomId(e.target.value)} aria-label="Filtrar por ambiente">
              <option value="ALL">Todos os ambientes</option>
              {roomOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          )}
          <label className="ml-auto flex items-center gap-2">Equipes de montagem
            <Input type="number" min={1} max={50} className="h-9 w-20" value={capacity} onChange={(e) => setTeams(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        </div>
        <OperationBoard
          loading={board.isLoading}
          onOpen={onOpen}
          kpis={[
            { title: "Em andamento", value: k?.inProgress ?? 0, icon: Hammer },
            { title: "Agendadas no período", value: k?.scheduled ?? 0, icon: CalendarClock },
            { title: "Concluídas no período", value: k?.completedInPeriod ?? 0, icon: CheckCircle2 },
            { title: "Atrasadas", value: k?.late ?? 0, icon: AlertTriangle },
            { title: "Ambientes atrasados", value: lateRooms, icon: AlertTriangle },
            { title: "Conflitos de agenda", value: k?.conflicts ?? 0, icon: Users },
          ]}
          groups={groups}
        />
        <h3 className="pt-2 text-sm font-semibold">Linha do tempo</h3>
        {firstShort >= 0 ? (
          <p className="flex items-center gap-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
            <AlertTriangle className="h-4 w-4" />A partir de {short(addDays(from, firstShort))} há mais montagens ao mesmo tempo do que equipes ({capacity}). Esse é o momento de contratar ou de mudar datas.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Nenhum dia com mais montagens que equipes neste período. Arraste uma barra para mudar a data; arraste a ponta direita para mudar quanto tempo dura.</p>
        )}
        <div className="overflow-x-auto rounded-md border" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div style={{ width: width + 220 }} className="relative select-none text-xs">
            {/* meses e dias */}
            <div className="sticky top-0 z-10 flex border-b bg-background">
              <div className="sticky left-0 z-20 w-[220px] shrink-0 border-r bg-background p-2 font-medium">Montagem</div>
              <div className="relative" style={{ width, height: 40 }}>
                {monthMarks.map(({ d, i }) => <span key={i} className="absolute top-1 font-semibold capitalize" style={{ left: i * PX + 4 }}>{d.toLocaleDateString("pt-BR", { month: "short" })}</span>)}
                {Array.from({ length: days }, (_, i) => { const d = addDays(from, i); return <span key={i} className={cn("absolute bottom-1 w-[30px] text-center", d.getDay() === 0 && "text-muted-foreground/60")} style={{ left: i * PX }}>{d.getDate()}</span>; })}
              </div>
            </div>
            {/* carga por dia */}
            <div className="flex border-b">
              <div className="sticky left-0 z-10 w-[220px] shrink-0 border-r bg-background p-2 text-muted-foreground">Montagens no dia / equipes</div>
              <div className="relative" style={{ width, height: 30 }}>
                {load.booked.map((b, i) => {
                  const total = b + load.planned[i];
                  if (!total) return null;
                  return <span key={i} title={`${b} marcada(s), ${load.planned[i]} prevista(s)`} className={cn("absolute top-1 flex h-6 w-[28px] items-center justify-center rounded", total > capacity ? "bg-destructive text-destructive-foreground" : "bg-muted")} style={{ left: i * PX + 1 }}>{total}</span>;
                })}
              </div>
            </div>
            {/* compromissos */}
            {rows.map((e) => {
              const d = delta?.id === e.id ? delta : null;
              const a = dayIndex(from, new Date(e.startAt)) + (d?.mode === "move" ? d.days : 0);
              const len = Math.max(1, dayIndex(new Date(e.startAt), new Date(new Date(e.endAt).getTime() - 1)) + 1 + (d ? d.days * (d.mode === "end" ? 1 : 0) : 0));
              const b = boardById.get(e.id);
              return (
                <div key={e.id} className="flex border-b last:border-b-0">
                  <button type="button" className="sticky left-0 z-10 w-[220px] shrink-0 truncate border-r bg-background p-2 text-left hover:underline" title={e.title} onClick={() => onOpen(e.id)}>
                    <span className="font-medium">{e.title}</span>
                    <span className="block truncate text-muted-foreground">{e.type.name}{e.clientName ? ` · ${e.clientName}` : ""}</span>
                    {b && b.rooms.length > 0 && <span className="block truncate text-[10px] text-muted-foreground" title={b.rooms.map((r) => `${r.name} (${r.stateLabel})`).join(", ")}>{b.rooms.map((r) => `${r.state === "ATRASADO" ? "! " : ""}${r.name}`).join(" · ")}</span>}
                    {b && <span className={cn("mt-0.5 inline-block rounded px-1.5 text-[10px] font-medium", b.state === "LATE" ? "bg-red-500/15 text-red-700" : b.state === "IN_PROGRESS" ? "bg-blue-500/15 text-blue-700" : "bg-muted text-muted-foreground")}>{b.stateLabel}{b.rooms.some((r) => r.state === "ATRASADO") ? " · ambiente atrasado" : ""}{b.conflicts.length ? " · conflito" : ""}</span>}
                  </button>
                  <div className="relative" style={{ width, height: 44 }}>
                    <div
                      className={cn("absolute top-2 flex h-7 cursor-grab items-center overflow-hidden rounded px-2 text-white shadow-sm active:cursor-grabbing", b ? STATE_RING[b.state] : e.status === "COMPLETED" && "opacity-60", b?.conflicts.length ? "outline outline-2 outline-offset-1 outline-amber-500" : "")}
                      style={{ left: a * PX + 1, width: len * PX - 2, background: e.type.color || "#C8551F", touchAction: "none" }}
                      title={`${e.title}: ${whenText(e.startAt)} até ${whenText(e.endAt)}${b ? ` · ${b.durationLabel} · ${b.stateLabel}` : ""}${b?.rooms.length ? ` · ambientes: ${b.rooms.map((r) => `${r.name} (${r.stateLabel})`).join(", ")}` : ""}${b?.conflicts.length ? ` · conflito com ${b.conflicts.map((c) => c.title).join(", ")}` : ""}`}
                      onPointerDown={(ev) => onDown(ev, e, "move")}
                    >
                      <span className="truncate">{b ? `${new Date(e.startAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${b.durationLabel}` : `${len} ${len > 1 ? "dias" : "dia"}`}</span>
                      <span className="absolute right-0 top-0 h-full w-2 cursor-ew-resize bg-black/20" onPointerDown={(ev) => onDown(ev, e, "end")} />
                    </div>
                  </div>
                </div>
              );
            })}
            {/* previstas */}
            {forecasts.map((f) => (
              <div key={f.id} className="flex border-b last:border-b-0">
                <div className="sticky left-0 z-10 w-[220px] shrink-0 truncate border-r bg-background p-2 text-muted-foreground" title={f.label}>
                  <span className="font-medium">{f.label}</span>
                  <span className="block">prevista · sem data marcada</span>
                </div>
                <div className="relative" style={{ width, height: 44 }}>
                  <div className="absolute top-2 flex h-7 items-center rounded border-2 border-dashed border-primary/60 px-2 text-primary" style={{ left: Math.max(0, dayIndex(from, f.start)) * PX + 1, width: FORECAST_DAYS * PX - 2 }} title={`Entrega prevista em ${short(f.start)}. Marque a montagem na agenda.`}>
                    prevista
                  </div>
                </div>
              </div>
            ))}
            {!rows.length && !forecasts.length && <p className="p-6 text-center text-muted-foreground">{events.isLoading ? "Carregando…" : "Nenhuma montagem neste período."}</p>}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Prevista: pedido na produção com previsão de entrega e sem montagem marcada; conta {FORECAST_DAYS} dias a partir da entrega prevista. O número de equipes começa pelos montadores ativos e pode ser ajustado.</p>
      </CardContent>
    </Card>
  );
}

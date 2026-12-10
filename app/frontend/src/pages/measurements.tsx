import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CalendarCheck, CheckCircle2, Clock, Loader2, Paperclip, Ruler } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageSkeleton } from "@/components/ui/states";
import { apiGet, apiPatch, apiPost } from "@/services/api";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/utils";
import { MeasurementAttachments } from "@/components/measurement-attachments";
import { MeasurementDrawings } from "@/components/measurement-drawings";

export type VisitRoomPlan = {
  id?: string;
  roomId: string | null;
  name: string;
  scheduledAt: string | null;
  dueAt: string | null;
  doneAt?: string | null;
  notes?: string | null;
};

export type MeasurementVisit = {
  id: string;
  status: "REQUESTED" | "SCHEDULED" | "DONE" | "CANCELLED";
  preferredDates: string[];
  preferredPeriod: string | null;
  clientNotes: string | null;
  scheduledAt: string | null;
  teamNotes: string | null;
  doneAt: string | null;
  techProjectDueAt: string | null;
  daysToTechDeadline: number | null;
  createdAt: string;
  technician: { id: string; name: string } | null;
  confirmation?: "AWAITING" | "CONFIRMED" | "RESCHEDULE_REQUESTED" | null;
  clientConfirmedAt?: string | null;
  project?: { id: string; code: string; name: string; clientName: string | null };
  rooms?: VisitRoomPlan[];
};
type Person = { id: string; name: string };

const STATUS_LABEL: Record<MeasurementVisit["status"], string> = {
  REQUESTED: "Solicitada", SCHEDULED: "Agendada", DONE: "Concluída", CANCELLED: "Cancelada",
};
const PERIOD_LABEL: Record<string, string> = { MANHA: "Manhã", TARDE: "Tarde", QUALQUER: "Qualquer horário" };
const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");
const fmtDateTime = (v: string | null) =>
  v ? new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

function toLocalInput(v: string | null) {
  const d = v ? new Date(v) : new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
}

/** Data pura (DATE no banco): formata em UTC para não voltar um dia no Brasil. */
const fmtDay = (v: string | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10).split("-").reverse().join("/") : "—");
const dayInput = (v: string | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10) : "");

type CoverageRoomOption = { id: string | null; name: string; measured: boolean; measuredAt: string | null };
type CoverageResponse = { rooms: CoverageRoomOption[]; measuredCount: number; missingCount: number; missing: string[] };

const roomKey = (r: { roomId?: string | null; name: string }) => (r.roomId ? `id:${r.roomId}` : `name:${r.name.trim().toLowerCase()}`);

/**
 * Ambientes da visita. A lista vem do cadastro da obra (mais os ambientes do
 * contrato que ainda não foram cadastrados); cada marcado ganha a própria data
 * prevista e o prazo especial.
 */
function RoomPlanPicker({ projectId, value, onChange }: { projectId?: string | null; value: VisitRoomPlan[]; onChange: (rooms: VisitRoomPlan[]) => void }) {
  const [free, setFree] = useState("");
  const q = useQuery({
    queryKey: ["measure-project-rooms", projectId],
    queryFn: () => apiGet<{ data: CoverageResponse }>(`/measurements/projects/${projectId}/rooms`),
    enabled: Boolean(projectId),
  });
  if (!projectId) return <p className="text-xs text-muted-foreground">Escolha o projeto para ver os ambientes.</p>;
  const options = q.data?.data.rooms ?? [];
  const selected = new Set(value.map(roomKey));
  const add = (roomId: string | null, name: string) => {
    if (selected.has(roomKey({ roomId, name }))) return;
    onChange([...value, { roomId, name, scheduledAt: null, dueAt: null }]);
  };
  const remove = (key: string) => onChange(value.filter((r) => roomKey(r) !== key));
  const update = (index: number, patch: Partial<VisitRoomPlan>) => onChange(value.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const key = roomKey({ roomId: o.id, name: o.name });
          const on = selected.has(key);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => (on ? remove(key) : add(o.id, o.name))}
              className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"} ${o.measured ? "font-medium" : ""}`}
              title={o.measured ? "Já medido" : "Ainda não medido"}
            >
              {on ? "✓ " : ""}{o.name}{o.measured ? " · medido" : ""}
            </button>
          );
        })}
        {!options.length && !q.isLoading && <span className="text-xs text-muted-foreground">Nenhum ambiente cadastrado nesta obra.</span>}
      </div>
      <div className="flex gap-2">
        <Input
          className="h-8 text-xs"
          placeholder="Outro ambiente (fora do cadastro)"
          value={free}
          onChange={(e) => setFree(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (free.trim()) { add(null, free.trim()); setFree(""); }
            }
          }}
        />
        <Button type="button" size="sm" variant="outline" disabled={!free.trim()} onClick={() => { add(null, free.trim()); setFree(""); }}>Adicionar</Button>
      </div>
      {value.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-dashed p-2">
          {value.map((r, i) => (
            <div key={roomKey(r)} className="grid items-end gap-1.5 sm:grid-cols-[1fr_130px_130px_auto]">
              <span className="text-xs font-medium">{r.name}</span>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                Data prevista
                <Input type="date" className="h-8 text-xs" value={dayInput(r.scheduledAt)} onChange={(e) => update(i, { scheduledAt: e.target.value || null })} />
              </label>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                Prazo especial
                <Input type="date" className="h-8 text-xs" value={dayInput(r.dueAt)} onChange={(e) => update(i, { dueAt: e.target.value || null })} />
              </label>
              <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => remove(roomKey(r))}>Remover</Button>
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground">Sem data no ambiente, vale a data da visita. O prazo especial não muda o prazo da obra.</p>
        </div>
      )}
    </div>
  );
}

/* ============================ hooks ============================ */

const roomsPayload = (rooms?: VisitRoomPlan[]) =>
  (rooms ?? []).map((r) => ({
    roomId: r.roomId ?? null,
    name: r.name,
    scheduledAt: r.scheduledAt || null,
    dueAt: r.dueAt || null,
  }));

function useMeasurementActions(invalidate: () => void) {
  const qc = useQueryClient();
  const done = () => { invalidate(); qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const schedule = useMutation({
    mutationFn: ({ id, scheduledAt, technicianId, teamNotes, rooms }: { id: string; scheduledAt: string; technicianId: string | null; teamNotes: string; rooms?: VisitRoomPlan[] }) =>
      apiPatch(`/measurements/${id}`, { action: "schedule", scheduledAt: new Date(scheduledAt).toISOString(), technicianId: technicianId || null, teamNotes: teamNotes || null, rooms: roomsPayload(rooms) }),
    onSuccess: () => { toast.success("Medição agendada"); done(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao agendar")),
  });
  const markDone = useMutation({
    mutationFn: ({ id, teamNotes }: { id: string; teamNotes: string }) => apiPost(`/measurements/${id}/done`, { teamNotes: teamNotes || null }),
    onSuccess: () => { toast.success("Medição concluída — prazo do projeto técnico iniciado"); done(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao concluir")),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiPatch(`/measurements/${id}`, { action: "cancel" }),
    onSuccess: () => { toast.success("Medição cancelada"); done(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao cancelar")),
  });
  const create = useMutation({
    mutationFn: ({ projectId, scheduledAt, technicianId, teamNotes, clientNotes, rooms }: { projectId: string; scheduledAt: string | null; technicianId: string | null; teamNotes?: string; clientNotes?: string; rooms?: VisitRoomPlan[] }) =>
      apiPost(`/measurements/projects/${projectId}`, {
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        technicianId: technicianId || null,
        teamNotes: teamNotes?.trim() || null,
        clientNotes: clientNotes?.trim() || null,
        rooms: roomsPayload(rooms),
      }),
    onSuccess: () => { toast.success("Medição criada"); done(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao criar")),
  });
  return { schedule, markDone, cancel, create };
}

/* ============================ card ============================ */

export function MeasurementCard({
  visit, people, canManage, invalidate, showProject = true,
}: {
  visit: MeasurementVisit;
  people: Person[];
  canManage: boolean;
  invalidate: () => void;
  showProject?: boolean;
}) {
  const { schedule, markDone, cancel } = useMeasurementActions(invalidate);
  const [dlg, setDlg] = useState<null | "schedule" | "done">(null);
  const [showFiles, setShowFiles] = useState(false);
  const [sf, setSf] = useState({ scheduledAt: "", technicianId: "", teamNotes: "", rooms: [] as VisitRoomPlan[] });
  const [df, setDf] = useState("");

  const openSchedule = () => {
    setSf({
      scheduledAt: toLocalInput(visit.scheduledAt),
      technicianId: visit.technician?.id ?? "",
      teamNotes: visit.teamNotes ?? "",
      rooms: (visit.rooms ?? []).map((r) => ({ ...r, scheduledAt: dayInput(r.scheduledAt) || null, dueAt: dayInput(r.dueAt) || null })),
    });
    setDlg("schedule");
  };

  const deadlineTone =
    visit.daysToTechDeadline == null ? "" : visit.daysToTechDeadline < 0 ? "text-destructive" : visit.daysToTechDeadline <= 3 ? "text-warning" : "text-muted-foreground";

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showProject && visit.project && (
            <Link to={`/clientes-projetos/${visit.project.id}`} className="text-sm font-medium hover:underline">
              {visit.project.code} — {visit.project.name}
            </Link>
          )}
          {showProject && visit.project?.clientName && (
            <p className="text-xs text-muted-foreground">{visit.project.clientName}</p>
          )}
        </div>
        <Badge variant={visit.status === "DONE" ? "success" : visit.status === "SCHEDULED" ? "secondary" : visit.status === "CANCELLED" ? "muted" : "warning"}>
          {STATUS_LABEL[visit.status]}
        </Badge>
      </div>

      <div className="mt-2 space-y-1 text-sm">
        {visit.confirmation === "RESCHEDULE_REQUESTED" && (
          <p className="text-warning">O cliente não pode na data marcada e sugeriu outras — remarque.</p>
        )}
        {visit.status === "SCHEDULED" && visit.confirmation === "AWAITING" && (
          <p className="text-warning">Aguardando o cliente confirmar no portal.</p>
        )}
        {visit.status === "SCHEDULED" && visit.confirmation === "CONFIRMED" && (
          <p className="text-success">Cliente confirmou{visit.clientConfirmedAt ? ` em ${fmtDateTime(visit.clientConfirmedAt)}` : ""}.</p>
        )}
        {visit.status === "REQUESTED" && (
          <>
            <p className="text-muted-foreground">
              Datas sugeridas: <span className="text-foreground">{visit.preferredDates.map((d) => fmtDate(d)).join(" · ") || "—"}</span>
              {visit.preferredPeriod ? ` · ${PERIOD_LABEL[visit.preferredPeriod] ?? visit.preferredPeriod}` : ""}
            </p>
            {visit.clientNotes && <p className="text-xs text-muted-foreground">“{visit.clientNotes}”</p>}
          </>
        )}
        {(visit.status === "SCHEDULED" || visit.status === "DONE") && (
          <p className="text-muted-foreground">
            {visit.status === "DONE" ? "Realizada em " : "Agendada para "}
            <span className="text-foreground">{fmtDateTime(visit.status === "DONE" ? visit.doneAt : visit.scheduledAt)}</span>
            {visit.technician ? ` · ${visit.technician.name}` : ""}
          </p>
        )}
        {visit.status === "DONE" && visit.techProjectDueAt && (
          <p className={deadlineTone}>
            Prazo do projeto técnico: {fmtDate(visit.techProjectDueAt)}
            {visit.daysToTechDeadline != null && (
              <> ({visit.daysToTechDeadline < 0 ? `${-visit.daysToTechDeadline}d atrasado` : `faltam ${visit.daysToTechDeadline}d`})</>
            )}
          </p>
        )}
        {visit.teamNotes && visit.status !== "REQUESTED" && <p className="text-xs text-muted-foreground">{visit.teamNotes}</p>}
        {!!visit.rooms?.length && (
          <div className="flex flex-wrap gap-1 pt-1">
            {visit.rooms.map((r) => (
              <span key={r.id ?? roomKey(r)} className={`rounded-full border px-2 py-0.5 text-[11px] ${r.doneAt ? "border-success/40 bg-success/10" : "border-border"}`}>
                {r.doneAt ? "✓ " : ""}{r.name}
                {r.scheduledAt ? ` · ${fmtDay(r.scheduledAt)}` : ""}
                {r.dueAt ? ` · prazo ${fmtDay(r.dueAt)}` : ""}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant={showFiles ? "secondary" : "outline"} onClick={() => setShowFiles((v) => !v)}>
          <Paperclip className="mr-1 h-4 w-4" /> Anexos e desenho
        </Button>
      </div>

      {showFiles && (
        <div className="mt-3 rounded-lg border border-dashed border-border p-3">
          <MeasurementAttachments visitId={visit.id} canManage={canManage} />
        </div>
      )}

      {canManage && visit.status !== "CANCELLED" && (
        <div className="mt-3 flex flex-wrap gap-2">
          {visit.status !== "DONE" && (
            <Button size="sm" variant="outline" onClick={openSchedule}>
              <CalendarCheck className="mr-1 h-4 w-4" /> {visit.status === "SCHEDULED" ? "Reagendar" : "Agendar"}
            </Button>
          )}
          {visit.status === "SCHEDULED" && (
            <Button size="sm" onClick={() => { setDf(visit.teamNotes ?? ""); setDlg("done"); }}>
              <CheckCircle2 className="mr-1 h-4 w-4" /> Registrar conclusão
            </Button>
          )}
          {visit.status !== "DONE" && (
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => cancel.mutate(visit.id)}>
              Cancelar
            </Button>
          )}
        </div>
      )}

      <Dialog open={dlg === "schedule"} onOpenChange={(v) => !v && setDlg(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Agendar medição</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Data e hora</Label>
              <Input type="datetime-local" value={sf.scheduledAt} onChange={(e) => setSf({ ...sf, scheduledAt: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Técnico</Label>
              <Select value={sf.technicianId || "NONE"} onValueChange={(v) => setSf({ ...sf, technicianId: v === "NONE" ? "" : v })}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">A definir</SelectItem>
                  {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Ambientes desta visita</Label>
              <RoomPlanPicker projectId={visit.project?.id} value={sf.rooms} onChange={(rooms) => setSf({ ...sf, rooms })} />
            </div>
            <div className="space-y-2">
              <Label>Observações da equipe</Label>
              <Textarea rows={2} value={sf.teamNotes} onChange={(e) => setSf({ ...sf, teamNotes: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDlg(null)}>Cancelar</Button>
            <Button
              disabled={schedule.isPending || !sf.scheduledAt}
              onClick={() => schedule.mutate({ id: visit.id, ...sf }, { onSuccess: () => setDlg(null) })}
            >
              {schedule.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dlg === "done"} onOpenChange={(v) => !v && setDlg(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Registrar conclusão da medição</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            Isso inicia o prazo de <strong>12 dias</strong> para o projeto técnico.
          </p>
          <div className="space-y-2">
            <Label>Observações</Label>
            <Textarea rows={3} value={df} onChange={(e) => setDf(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDlg(null)}>Cancelar</Button>
            <Button
              disabled={markDone.isPending}
              onClick={() => markDone.mutate({ id: visit.id, teamNotes: df }, { onSuccess: () => setDlg(null) })}
            >
              {markDone.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Concluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================ per-project panel ============================ */

export function MeasurementProjectPanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const key = ["measurements", "project", projectId];
  const visits = useQuery({ queryKey: key, queryFn: () => apiGet<{ data: MeasurementVisit[] }>(`/measurements/projects/${projectId}`) });
  const people = useQuery({ queryKey: ["org-people"], queryFn: () => apiGet<{ data: Person[] }>("/organization/people") });
  const coverage = useQuery({ queryKey: ["measure-project-rooms", projectId], queryFn: () => apiGet<{ data: CoverageResponse }>(`/measurements/projects/${projectId}/rooms`) });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ["measure-project-rooms", projectId] });
  };

  if (visits.isLoading) return <PageSkeleton />;
  const list = visits.data?.data ?? [];
  const cov = coverage.data?.data;

  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Ruler className="mr-2 h-4 w-4" /> Nova medição
          </Button>
        </div>
      )}
      {cov && cov.rooms.length > 0 && (
        <div className="rounded-lg border border-border p-3">
          <p className="text-sm font-medium">
            Medição por ambiente: {cov.measuredCount} de {cov.rooms.length} medidos
            {cov.missingCount > 0 ? ` · faltam ${cov.missingCount}` : " · tudo medido"}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {cov.rooms.map((r) => (
              <span key={roomKey({ roomId: r.id, name: r.name })} className={`rounded-full border px-2 py-0.5 text-[11px] ${r.measured ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10"}`}>
                {r.measured ? "✓ " : "• "}{r.name}{r.measured ? "" : " — falta medir"}
              </span>
            ))}
          </div>
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState title="Nenhuma medição" description="O cliente pode solicitar pelo portal, ou a equipe cria aqui." />
      ) : (
        list.map((v) => (
          <MeasurementCard key={v.id} visit={v} people={people.data?.data ?? []} canManage={canManage} invalidate={invalidate} showProject={false} />
        ))
      )}
      <NewMeasurementDialog
        open={creating}
        onClose={() => setCreating(false)}
        people={people.data?.data ?? []}
        openProjectIds={new Set()}
        fixedProjectId={projectId}
        invalidate={invalidate}
      />
    </div>
  );
}

/* ============================ criação manual ============================ */

type ProjectOption = { id: string; code: string; name: string; client?: { id: string; name: string } | null };

/**
 * Medição criada pela equipe, sem pedido do cliente no portal: escolhe o
 * projeto (o cliente vem dele); com data, já nasce agendada; sem data, fica
 * como solicitada para agendar depois.
 */
function NewMeasurementDialog({ open, onClose, people, openProjectIds, fixedProjectId, invalidate }: {
  open: boolean;
  onClose: () => void;
  people: Person[];
  /** projetos que já têm medição solicitada ou agendada */
  openProjectIds: Set<string>;
  /** aberto de dentro da obra: o projeto já vem escolhido */
  fixedProjectId?: string;
  invalidate: () => void;
}) {
  const { create } = useMeasurementActions(invalidate);
  const [f, setF] = useState({ projectId: fixedProjectId ?? "", scheduledAt: "", technicianId: "", teamNotes: "", clientNotes: "", rooms: [] as VisitRoomPlan[] });
  const [search, setSearch] = useState("");
  const projects = useQuery({ queryKey: ["business-projects", "measurement-picker"], queryFn: () => apiGet<{ data: ProjectOption[] }>("/business/projects"), enabled: open && !fixedProjectId });
  const list = (projects.data?.data ?? []).filter((p) => {
    const t = search.trim().toLowerCase();
    return !t || `${p.code} ${p.name} ${p.client?.name ?? ""}`.toLowerCase().includes(t);
  });
  const picked = (projects.data?.data ?? []).find((p) => p.id === f.projectId);
  const busy = Boolean(f.projectId && openProjectIds.has(f.projectId));
  const past = Boolean(f.scheduledAt && new Date(f.scheduledAt).getTime() < Date.now() - 60_000);
  useEffect(() => {
    if (open) setF({ projectId: fixedProjectId ?? "", scheduledAt: "", technicianId: "", teamNotes: "", clientNotes: "", rooms: [] });
  }, [open, fixedProjectId]);
  const close = () => { setF({ projectId: fixedProjectId ?? "", scheduledAt: "", technicianId: "", teamNotes: "", clientNotes: "", rooms: [] }); setSearch(""); onClose(); };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Nova medição</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {!fixedProjectId && (
            <div className="space-y-2">
              <Label>Projeto</Label>
              <Input placeholder="Buscar por código, projeto ou cliente" value={search} onChange={(e) => setSearch(e.target.value)} />
              <Select value={f.projectId || "NONE"} onValueChange={(v) => setF({ ...f, projectId: v === "NONE" ? "" : v, rooms: [] })}>
                <SelectTrigger aria-label="Projeto"><SelectValue placeholder={projects.isLoading ? "Carregando…" : "Escolha o projeto"} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Escolha o projeto</SelectItem>
                  {list.slice(0, 100).map((p) => <SelectItem key={p.id} value={p.id}>{p.code} — {p.name}{p.client ? ` · ${p.client.name}` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              {picked && <p className="text-xs text-muted-foreground">Cliente: <span className="text-foreground">{picked.client?.name ?? "—"}</span></p>}
            </div>
          )}
          <div className="space-y-2">
            <Label>Ambientes desta visita</Label>
            <RoomPlanPicker projectId={f.projectId || null} value={f.rooms} onChange={(rooms) => setF({ ...f, rooms })} />
          </div>
          {busy && <p className="text-xs text-warning">Este projeto já tem uma medição em aberto. Se for para os mesmos ambientes, reagende a que existe; para outros ambientes, siga em frente.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Data e hora (opcional)</Label>
              <Input type="datetime-local" value={f.scheduledAt} onChange={(e) => setF({ ...f, scheduledAt: e.target.value })} />
              {past && <p className="text-xs text-destructive">A data já passou.</p>}
            </div>
            <div className="space-y-2">
              <Label>Técnico</Label>
              <Select value={f.technicianId || "NONE"} onValueChange={(v) => setF({ ...f, technicianId: v === "NONE" ? "" : v })}>
                <SelectTrigger><SelectValue placeholder="A definir" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">A definir</SelectItem>
                  {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Observações da equipe</Label>
            <Textarea rows={2} maxLength={2000} value={f.teamNotes} onChange={(e) => setF({ ...f, teamNotes: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>Recado do cliente (se pediu por telefone ou na loja)</Label>
            <Textarea rows={2} maxLength={2000} value={f.clientNotes} onChange={(e) => setF({ ...f, clientNotes: e.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground">{f.scheduledAt ? "Com data, a medição já nasce agendada e o cliente é avisado como num agendamento normal." : "Sem data, fica em Solicitadas para agendar depois."}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Cancelar</Button>
          <Button
            disabled={create.isPending || !f.projectId || past}
            onClick={() => create.mutate({ projectId: f.projectId, scheduledAt: f.scheduledAt || null, technicianId: f.technicianId || null, teamNotes: f.teamNotes, clientNotes: f.clientNotes, rooms: f.rooms }, { onSuccess: close })}
          >
            {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar medição
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ============================ global page ============================ */

export function MeasurementsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canManage = can("organization.manage");
  const key = ["measurements", "all"];
  const visits = useQuery({ queryKey: key, queryFn: () => apiGet<{ data: MeasurementVisit[] }>("/measurements") });
  const people = useQuery({ queryKey: ["org-people"], queryFn: () => apiGet<{ data: Person[] }>("/organization/people") });
  const invalidate = () => qc.invalidateQueries({ queryKey: key });
  // "Desenhos": todos os desenhos de medição num lugar só, como os quadros do iPad
  const [view, setView] = useState<"medicoes" | "desenhos">("medicoes");
  const [creating, setCreating] = useState(false);
  const openProjectIds = useMemo(
    () => new Set((visits.data?.data ?? []).filter((v) => (v.status === "REQUESTED" || v.status === "SCHEDULED") && v.project).map((v) => v.project!.id)),
    [visits.data]
  );

  const groups = useMemo(() => {
    const all = visits.data?.data ?? [];
    return {
      REQUESTED: all.filter((v) => v.status === "REQUESTED"),
      SCHEDULED: all.filter((v) => v.status === "SCHEDULED"),
      DONE: all.filter((v) => v.status === "DONE").sort((a, b) => (a.techProjectDueAt ?? "").localeCompare(b.techProjectDueAt ?? "")),
    };
  }, [visits.data]);

  if (visits.isLoading) return <PageSkeleton />;

  const section = (title: string, icon: React.ReactNode, list: MeasurementVisit[]) => (
    <Card>
      <CardHeader className="py-3"><CardTitle className="flex items-center gap-2 text-base">{icon} {title} ({list.length})</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {list.length === 0 ? (
          <p className="py-2 text-center text-xs text-muted-foreground">—</p>
        ) : (
          list.map((v) => (
            <MeasurementCard key={v.id} visit={v} people={people.data?.data ?? []} canManage={canManage} invalidate={invalidate} />
          ))
        )}
      </CardContent>
    </Card>
  );

  const total = (visits.data?.data ?? []).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Medições" description="Solicitações de medição, agendamento e prazo do projeto técnico (12 dias). A equipe também cria medições aqui, sem depender do pedido do cliente no portal.">
        {canManage && (
          <Button onClick={() => setCreating(true)}><Ruler className="mr-2 h-4 w-4" />Nova medição</Button>
        )}
        <div className="flex overflow-hidden rounded-md border text-sm">
          {([["medicoes", "Medições"], ["desenhos", "Desenhos"]] as const).map(([v, l]) => (
            <button key={v} type="button" className={`px-3 py-1.5 ${view === v ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`} onClick={() => setView(v)}>{l}</button>
          ))}
        </div>
      </PageHeader>
      {view === "desenhos" ? (
        <MeasurementDrawings visits={visits.data?.data ?? []} canManage={canManage} />
      ) : total === 0 ? (
        <EmptyState title="Nenhuma medição" description="Quando um cliente solicitar a medição pelo portal, aparece aqui. A equipe também pode criar em Nova medição." />
      ) : (
        <div className="space-y-4">
          {section("Solicitadas", <Clock className="h-4 w-4" />, groups.REQUESTED)}
          {section("Agendadas", <CalendarCheck className="h-4 w-4" />, groups.SCHEDULED)}
          {section("Concluídas", <CheckCircle2 className="h-4 w-4" />, groups.DONE)}
        </div>
      )}
      <NewMeasurementDialog open={creating} onClose={() => setCreating(false)} people={people.data?.data ?? []} openProjectIds={openProjectIds} invalidate={invalidate} />
    </div>
  );
}

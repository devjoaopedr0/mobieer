import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiDelete, apiGet, apiPost, apiPut } from "@/services/api";
import { errorMessage } from "@/lib/errors";

type Status = "PENDING" | "IN_PROGRESS" | "DONE";
type Room = {
  id: string; room: string; status: Status; statusLabel: string; step: string | null; stepLabel: string | null;
  dueAt: string | null; notes: string | null; daysLate: number; pieces: { total: number; done: number };
};
type Data = {
  rooms: Room[]; suggested: string[];
  summary: { total: number; pending: number; inProgress: number; done: number };
  statuses: { code: Status; label: string }[]; steps: { code: string; label: string }[];
};

const TONE: Record<Status, string> = { PENDING: "bg-slate-500/10 text-slate-700", IN_PROGRESS: "bg-blue-500/10 text-blue-700", DONE: "bg-emerald-500/10 text-emerald-700" };
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";
const toDateInput = (v: string | null) => (v ? new Date(v).toISOString().slice(0, 10) : "");

/** Produção por ambiente: cada ambiente do pedido com situação, etapa em que está, prazo e peças prontas. */
export function ProductionRoomsCard({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const key = ["production", "rooms", projectId];
  const [name, setName] = useState("");
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<{ data: Data }>(`/production/projects/${projectId}/rooms`) });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const onError = (e: unknown) => toast.error(errorMessage(e, "Não foi possível salvar o ambiente"));
  const save = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) => apiPut<{ message?: string }>(`/production/projects/${projectId}/rooms/${v.id}`, v.body),
    onSuccess: (r) => { if (r.message) toast.success(r.message); refresh(); },
    onError,
  });
  const add = useMutation({
    mutationFn: (room: string) => apiPost<{ message?: string }>(`/production/projects/${projectId}/rooms`, { room }),
    onSuccess: (r) => { toast.success(r.message ?? "Ambiente acrescentado"); setName(""); refresh(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete<{ message?: string }>(`/production/projects/${projectId}/rooms/${id}`),
    onSuccess: (r) => { toast.success(r.message ?? "Ambiente retirado"); refresh(); },
    onError,
  });

  const d = q.data?.data;
  if (!d) return null;
  if (!d.rooms.length && !canEdit) return null;
  const busy = save.isPending || add.isPending || remove.isPending;

  return (
    <Card>
      <CardHeader className="py-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Produção por ambiente
          {d.summary.total > 0 && (
            <span className="text-xs font-normal text-muted-foreground">
              {d.summary.done} de {d.summary.total} pronto(s) · {d.summary.inProgress} em andamento · {d.summary.pending} parado(s)
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!d.rooms.length && <p className="text-sm text-muted-foreground">Nenhum ambiente ainda. Eles entram sozinhos do orçamento aceito; também dá para acrescentar pelo nome.</p>}
        {d.rooms.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2.5 text-sm">
            <span className="w-40 font-medium">{r.room}</span>
            {canEdit ? (
              <>
                <select aria-label={`Situação de ${r.room}`} className={`${selectCls} font-medium ${TONE[r.status]}`} value={r.status} disabled={busy} onChange={(e) => save.mutate({ id: r.id, body: { status: e.target.value } })}>
                  {d.statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
                </select>
                <select aria-label={`Etapa de ${r.room}`} className={selectCls} value={r.step ?? ""} disabled={busy} onChange={(e) => save.mutate({ id: r.id, body: { step: e.target.value || null } })}>
                  <option value="">Etapa…</option>
                  {d.steps.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
                </select>
                <Input type="date" aria-label={`Prazo de ${r.room}`} className="h-9 w-40" defaultValue={toDateInput(r.dueAt)} key={r.dueAt ?? "sem-prazo"} onBlur={(e) => { if (e.target.value !== toDateInput(r.dueAt)) save.mutate({ id: r.id, body: { dueAt: e.target.value || null } }); }} />
                <Input aria-label={`Observação de ${r.room}`} className="h-9 min-w-40 flex-1" placeholder="Observação" defaultValue={r.notes ?? ""} key={`n-${r.notes ?? ""}`} onBlur={(e) => { if (e.target.value.trim() !== (r.notes ?? "")) save.mutate({ id: r.id, body: { notes: e.target.value.trim() || null } }); }} />
              </>
            ) : (
              <>
                <span className={`rounded-md px-2 py-1 text-xs font-medium ${TONE[r.status]}`}>{r.statusLabel}</span>
                <span className="text-xs text-muted-foreground">{[r.stepLabel, r.dueAt ? `prazo ${new Date(r.dueAt).toLocaleDateString("pt-BR")}` : null, r.notes].filter(Boolean).join(" · ")}</span>
              </>
            )}
            {r.pieces.total > 0 && <span className="text-xs text-muted-foreground">{r.pieces.done}/{r.pieces.total} peça(s) pronta(s)</span>}
            {r.daysLate > 0 && <Badge variant="danger"><AlertTriangle className="mr-1 h-3 w-3" />{r.daysLate} dia(s) de atraso</Badge>}
            {canEdit && (
              <Button size="icon" variant="ghost" className="ml-auto text-destructive" aria-label={`Retirar ${r.room}`} disabled={busy} onClick={() => { if (window.confirm(`Tirar ${r.room} da lista de ambientes?`)) remove.mutate(r.id); }}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        ))}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {d.suggested.map((s) => (
              <Button key={s} size="sm" variant="outline" disabled={busy} onClick={() => add.mutate(s)}><Plus className="mr-1 h-3.5 w-3.5" />{s}</Button>
            ))}
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(name.trim()); }}>
              <Input aria-label="Novo ambiente" className="h-9 w-48" placeholder="Outro ambiente" value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" size="sm" variant="outline" disabled={busy || !name.trim()}><Plus className="mr-1 h-3.5 w-3.5" />Acrescentar</Button>
            </form>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

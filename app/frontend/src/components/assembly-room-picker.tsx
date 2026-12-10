import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/services/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Ambiente escolhido para uma montagem: cada um tem data prevista e prazo especial próprios. */
export type AssemblyRoomPlan = {
  roomId: string | null;
  name: string;
  scheduledFor: string | null;
  dueAt: string | null;
  notes?: string | null;
};

type ProjectRoom = { id: string; name: string; roomType?: string | null };

/** Data pura (DATE no banco): lê/formata em UTC para não voltar um dia no Brasil. */
export const dayInput = (v?: string | null) => (v ? new Date(v).toISOString().slice(0, 10) : "");
export const fmtDay = (v?: string | null) =>
  v ? new Date(v).toISOString().slice(0, 10).split("-").reverse().join("/") : "—";

export const roomKey = (r: { roomId?: string | null; name: string }) =>
  r.roomId ? `id:${r.roomId}` : `name:${r.name.trim().toLowerCase()}`;

/** Payload aceito pela agenda: só os campos que o backend grava no ambiente. */
export const roomsPayload = (rooms?: AssemblyRoomPlan[]) =>
  (rooms ?? []).map((r) => ({
    roomId: r.roomId,
    name: r.name,
    scheduledFor: r.scheduledFor || null,
    dueAt: r.dueAt || null,
    notes: r.notes || null,
  }));

/**
 * Ambientes da montagem. A lista vem do cadastro da obra; ao marcar, o ambiente
 * já entra com a data da montagem como prevista (pode ser trocada) e um prazo
 * especial opcional. Sem data própria, o ambiente continua no previsto da obra.
 */
export function AssemblyRoomPicker({
  projectId,
  value,
  onChange,
  defaultDate,
}: {
  projectId?: string | null;
  value: AssemblyRoomPlan[];
  onChange: (rooms: AssemblyRoomPlan[]) => void;
  /** data da montagem, usada como prevista ao marcar um ambiente */
  defaultDate?: string | null;
}) {
  const q = useQuery({
    queryKey: ["agenda-project-rooms", projectId],
    queryFn: () => apiGet<{ data: ProjectRoom[] }>(`/agenda/projects/${projectId}/rooms`),
    enabled: Boolean(projectId),
  });
  if (!projectId) return <p className="text-xs text-muted-foreground">Escolha o projeto para ver os ambientes da obra.</p>;
  const options = q.data?.data ?? [];
  const selected = new Set(value.map(roomKey));
  const add = (roomId: string, name: string) => {
    if (selected.has(roomKey({ roomId, name }))) return;
    onChange([...value, { roomId, name, scheduledFor: defaultDate || null, dueAt: null, notes: null }]);
  };
  const remove = (key: string) => onChange(value.filter((r) => roomKey(r) !== key));
  const update = (index: number, patch: Partial<AssemblyRoomPlan>) =>
    onChange(value.map((r, i) => (i === index ? { ...r, ...patch } : r)));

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
              className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}
            >
              {on ? "✓ " : ""}{o.name}
            </button>
          );
        })}
        {!options.length && !q.isLoading && <span className="text-xs text-muted-foreground">Nenhum ambiente cadastrado nesta obra.</span>}
      </div>
      {value.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-dashed p-2">
          {value.map((r, i) => (
            <div key={roomKey(r)} className="grid items-end gap-1.5 sm:grid-cols-[1fr_130px_130px_auto]">
              <span className="text-xs font-medium">{r.name}</span>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                Data prevista
                <Input type="date" className="h-8 text-xs" value={dayInput(r.scheduledFor)} onChange={(e) => update(i, { scheduledFor: e.target.value || null })} />
              </label>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                Prazo especial
                <Input type="date" className="h-8 text-xs" value={dayInput(r.dueAt)} onChange={(e) => update(i, { dueAt: e.target.value || null })} />
              </label>
              <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => remove(roomKey(r))}>Remover</Button>
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground">Cada ambiente tem a própria data prevista e prazo especial. O prazo especial não muda o prazo da obra.</p>
        </div>
      )}
    </div>
  );
}

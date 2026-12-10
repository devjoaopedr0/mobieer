import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { apiGet, apiOpen } from "@/services/api";

type Row = {
  id: string;
  kind: string;
  kindLabel: string;
  description: string;
  targetRoomName: string | null;
  status: "ABERTA" | "RESOLVIDA";
  responsible: string | null;
  dueDate: string | null;
  stage: string | null;
  note: string | null;
  quantity: string | null;
  material: string | null;
  serviceType: string | null;
  late: boolean;
  room: string;
  createdAt: string;
  inspection: { id: string; status: string };
  project: { id: string; code: string; name: string; client: string };
};

const br = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const SERVICE: Record<string, string> = { COMPRA: "Compra", CORTE: "Corte", PINTURA: "Pintura", VIDRO: "Vidro / espelho", SERVICO: "Serviço externo", OUTRO: "Outro" };

/**
 * Plano de ação das finalizações de montagem: as pendências de todas as obras,
 * por obra e ambiente, com quem resolve e o prazo. Registrar e resolver é na
 * vistoria de cada obra (aba Pós-venda do projeto).
 */
export function AssemblyPendencies() {
  const [all, setAll] = useState(false);
  const [who, setWho] = useState("");
  const [onlyLate, setOnlyLate] = useState(false);
  const q = useQuery({ queryKey: ["assembly-pendencies", all], queryFn: () => apiGet<{ data: Row[] }>("/aftersales/pendencies", { status: all ? "TODAS" : "ABERTA" }) });
  const rows = useMemo(() => {
    const term = who.trim().toLowerCase();
    return (q.data?.data ?? []).filter((r) => (!term || (r.responsible ?? "").toLowerCase().includes(term)) && (!onlyLate || r.late));
  }, [q.data, who, onlyLate]);
  const byProject = useMemo(() => {
    const map = new Map<string, { project: Row["project"]; inspectionId: string; rows: Row[] }>();
    for (const r of rows) {
      const g = map.get(r.project.id) ?? { project: r.project, inspectionId: r.inspection.id, rows: [] };
      g.rows.push(r);
      map.set(r.project.id, g);
    }
    // obra com atraso primeiro, depois a com mais pendências
    return [...map.values()].sort((a, b) => Number(b.rows.some((x) => x.late)) - Number(a.rows.some((x) => x.late)) || b.rows.length - a.rows.length);
  }, [rows]);
  const open = (q.data?.data ?? []).filter((r) => r.status === "ABERTA");
  const pdf = (inspectionId: string) => apiOpen(`/aftersales/inspections/${inspectionId}/adjustments.pdf`).catch((e) => toast.error(errorMessage(e, "Não foi possível abrir o PDF")));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Pendências em aberto</p><p className="text-2xl font-semibold">{open.length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Atrasadas</p><p className={cn("text-2xl font-semibold", open.some((r) => r.late) && "text-destructive")}>{open.filter((r) => r.late).length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Obras com pendência</p><p className="text-2xl font-semibold">{new Set(open.map((r) => r.project.id)).size}</p></CardContent></Card>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Input className="h-9 w-56" placeholder="Filtrar por responsável" value={who} onChange={(e) => setWho(e.target.value)} />
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} /> Só atrasadas</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar também as resolvidas</label>
        <p className="text-xs text-muted-foreground">Registrar, editar e resolver: na vistoria da obra (projeto → Pós-venda).</p>
      </div>
      {q.isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : q.isError ? (
        <p className="text-sm text-destructive">{errorMessage(q.error, "Não foi possível carregar as pendências")}</p>
      ) : !byProject.length ? (
        <p className="text-sm text-muted-foreground">Nenhuma pendência {all ? "" : "em aberto "}{who || onlyLate ? "com esse filtro" : "nas obras"}.</p>
      ) : (
        byProject.map((g) => (
          <Card key={g.project.id}>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 py-3">
              <CardTitle className="text-base">
                {g.project.client} <span className="text-sm font-normal text-muted-foreground">· {g.project.code} — {g.project.name}</span>
              </CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void pdf(g.inspectionId)}><FileDown className="mr-1 h-4 w-4" /> Relatório de ajustes</Button>
                <Button size="sm" variant="ghost" asChild><Link to={`/clientes-projetos/${g.project.id}?aba=posvenda`}>Abrir a vistoria</Link></Button>
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr>
                    <th className="px-3 py-1.5 text-left">Ambiente</th>
                    <th className="px-3 py-1.5 text-left">Pendência</th>
                    <th className="px-3 py-1.5 text-left">Responsável</th>
                    <th className="px-3 py-1.5 text-left">Prazo</th>
                    <th className="px-3 py-1.5 text-left">Etapa</th>
                    <th className="px-3 py-1.5 text-left">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.id} className={cn("border-t align-top", r.status === "RESOLVIDA" && "text-muted-foreground")}>
                      <td className="px-3 py-1.5">{r.room}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={r.kind === "PECA_FALTANTE" ? "warning" : "secondary"} className="mr-1">{r.kindLabel}</Badge>
                        {r.kind === "COMPRA_SERVICO" ? [r.quantity, r.material || r.description, r.serviceType ? `(${SERVICE[r.serviceType] ?? r.serviceType})` : ""].filter(Boolean).join(" ") : r.description}
                        {r.targetRoomName && <span className="text-muted-foreground"> → {r.targetRoomName}</span>}
                        {r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}
                      </td>
                      <td className="px-3 py-1.5">{r.responsible ?? "—"}</td>
                      <td className={cn("px-3 py-1.5 whitespace-nowrap", r.late && "font-medium text-destructive")}>{br(r.dueDate)}{r.late ? " · atrasada" : ""}</td>
                      <td className="px-3 py-1.5">{r.stage ?? "—"}</td>
                      <td className="px-3 py-1.5">{r.status === "ABERTA" ? "Em aberto" : "Resolvida"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { errorMessage, formatCurrency } from "@/lib/utils";
import { apiGet, apiPost } from "@/services/api";

type Row = { id: string; dueDay: string; amount: number; description: string | null; client: string | null; project: string | null };
const br = (d: string) => d.split("-").reverse().join("/");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });

/** Lembrete de emitir os boletos dos clientes: parcelas no boleto que vencem em até 10 dias. */
export function FinanceBoletos({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["finance", "boletos-to-issue"], queryFn: () => apiGet<{ data: Row[] }>("/finance/boletos-to-issue") });
  const issued = useMutation({
    mutationFn: (id: string) => apiPost<{ message?: string }>(`/finance/boletos/${id}/issued`),
    onSuccess: (r) => { toast.success(r.message ?? "Boleto emitido"); void qc.invalidateQueries({ queryKey: ["finance", "boletos-to-issue"] }); },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível marcar")),
  });
  const rows = q.data?.data ?? [];
  if (!rows.length) return null;
  const t = today();
  return (
    <Card className="border-warning/40">
      <CardHeader className="py-3">
        <CardTitle className="flex items-center gap-2 text-base">Boletos a emitir <Badge variant="warning">{rows.length}</Badge></CardTitle>
        <p className="text-xs text-muted-foreground">Parcelas dos clientes no boleto que vencem em até 10 dias. Emita no banco e marque aqui; o financeiro também recebe o aviso no sino.</p>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
              <span className={r.dueDay < t ? "font-medium text-destructive" : ""}>{br(r.dueDay)}{r.dueDay < t ? " · venceu" : ""}</span>
              <span className="min-w-0 flex-1 truncate">{r.client ?? "—"}{r.project ? ` · ${r.project}` : ""} <span className="text-xs text-muted-foreground">{r.description}</span></span>
              <span className="tabular-nums">{formatCurrency(r.amount)}</span>
              {canManage && <Button size="sm" variant="outline" disabled={issued.isPending} onClick={() => issued.mutate(r.id)}>Emitido</Button>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn, errorMessage, formatCurrency } from "@/lib/utils";
import { apiGet } from "@/services/api";

type Row = {
  project: { id: string; code: string; name: string; status: string; client: string };
  sold: number;
  received: number;
  expenses: number;
  crew: number;
  crewDays: number;
  cost: number;
  result: number;
  marginPct: number | null;
  categories: { category: string; amount: number; paid: number }[];
};

/**
 * Gasto por obra: o que cada obra vendeu, já recebeu e já custou (lançamentos
 * ligados à obra e diárias dos montadores nos check-ins dela), com o resultado.
 */
export function FinanceProjectCosts() {
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const q = useQuery({ queryKey: ["finance", "project-costs", all], queryFn: () => apiGet<{ data: Row[] }>("/finance/project-costs", { status: all ? "TODAS" : "ATIVAS" }) });
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (q.data?.data ?? []).filter((r) => !t || `${r.project.code} ${r.project.name} ${r.project.client}`.toLowerCase().includes(t));
  }, [q.data, search]);
  const sum = (k: "sold" | "received" | "cost" | "result") => rows.reduce((s, r) => s + r[k], 0);

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">Gasto por obra</CardTitle>
        <p className="text-xs text-muted-foreground">
          Custo = lançamentos de despesa ligados à obra (material, comissões, frete…) + diárias dos montadores autônomos nos check-ins da obra. Despesa sem obra ligada não entra: ligue a obra no lançamento.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Input className="h-9 w-64" placeholder="Buscar obra ou cliente" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Incluir obras canceladas</label>
        </div>
        {q.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : q.isError ? (
          <p className="text-sm text-destructive">{errorMessage(q.error, "Não foi possível carregar")}</p>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">Nenhuma obra com venda ou custo lançado.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-muted/50 text-xs">
                <tr>
                  <th className="px-3 py-2 text-left">Obra</th>
                  <th className="px-3 py-2 text-right">Vendido</th>
                  <th className="px-3 py-2 text-right">Recebido</th>
                  <th className="px-3 py-2 text-right">Despesas</th>
                  <th className="px-3 py-2 text-right">Montadores</th>
                  <th className="px-3 py-2 text-right">Custo total</th>
                  <th className="px-3 py-2 text-right">Resultado</th>
                  <th className="px-3 py-2 text-right">Margem</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Fragment key={r.project.id}>
                    <tr className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpen({ ...open, [r.project.id]: !open[r.project.id] })}>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1">
                          {open[r.project.id] ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          <span><span className="font-medium">{r.project.client}</span> <span className="text-xs text-muted-foreground">{r.project.code} — {r.project.name}</span></span>
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(r.sold)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(r.received)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(r.expenses)}</td>
                      <td className="px-3 py-2 text-right tabular-nums" title={`${r.crewDays} diária(s)`}>{formatCurrency(r.crew)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(r.cost)}</td>
                      <td className={cn("px-3 py-2 text-right font-medium tabular-nums", r.result < 0 ? "text-destructive" : "text-success")}>{formatCurrency(r.result)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.marginPct === null ? "—" : `${String(r.marginPct).replace(".", ",")}%`}</td>
                    </tr>
                    {open[r.project.id] && (
                      <tr className="bg-muted/20">
                        <td colSpan={8} className="px-8 py-2 text-xs">
                          {r.categories.length ? (
                            <ul className="grid gap-1 sm:grid-cols-2">
                              {r.categories.map((c) => (
                                <li key={c.category} className="flex justify-between gap-2"><span>{c.category}</span><span className="tabular-nums">{formatCurrency(c.amount)}{c.paid < c.amount ? ` (pago ${formatCurrency(c.paid)})` : ""}</span></li>
                              ))}
                            </ul>
                          ) : <p className="text-muted-foreground">Nenhuma despesa lançada com esta obra.</p>}
                          {r.crewDays > 0 && <p className="mt-1">Montadores autônomos: {r.crewDays} diária(s), {formatCurrency(r.crew)}.</p>}
                          <Link className="mt-1 inline-block text-primary hover:underline" to={`/clientes-projetos/${r.project.id}`}>Abrir a obra</Link>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
              <tfoot className="border-t bg-muted/40 text-xs font-medium">
                <tr>
                  <td className="px-3 py-2">{rows.length} {rows.length === 1 ? "obra" : "obras"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(sum("sold"))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(sum("received"))}</td>
                  <td colSpan={2} />
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(sum("cost"))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(sum("result"))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

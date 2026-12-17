import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, Clock3, FileText, PhoneCall, TrendingDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import { apiGet } from "@/services/api";
import { cn, errorMessage, formatCurrency } from "@/lib/utils";

type Money = { count: number; total: number };
type Aging = { key: string; label: string; count: number; total: number };
type Seller = { seller: string; count: number; total: number };
type Summary = {
  created: Money;
  sent: Money;
  approved: Money;
  rejected: Money;
  closingRatePct: number | null;
  lostValue: number;
  open: { count: number; total: number; aging: Aging[]; bySeller: Seller[] };
};
type Row = {
  id: string;
  number: string;
  version: number;
  client: string;
  seller: string;
  sellerId: string;
  total: number;
  sentAt: string | null;
  validUntil: string | null;
  ageDays: number;
  bucket: string;
  nextReturn: string | null;
  nextAction: string | null;
  reminder: { label: string; detail: string; days: number } | null;
};
type Data = {
  period: "MES" | "ANO" | "TODOS";
  year: number;
  month: number;
  label: string;
  summary: Summary;
  sellers: { id: string; name: string }[];
  rows: Row[];
};

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const pct = (n: number | null) => (n === null ? "—" : `${String(n).replace(".", ",")}%`);
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");

function Mini({ title, value, hint, icon: Icon, danger }: { title: string; value: string; hint?: string; icon: typeof FileText; danger?: boolean }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5" />{title}</p>
        <p className={cn("text-xl font-semibold tabular-nums", danger && "text-destructive")}>{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function Lines({ rows, empty }: { rows: { name: string; detail?: string; value: string }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
          <span className="min-w-0 truncate">{r.name}{r.detail && <span className="ml-1 text-xs text-muted-foreground">{r.detail}</span>}</span>
          <span className="shrink-0 tabular-nums">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** Painel da equipe: orçamentos enviados e ainda sem resposta (pedido da Jéssica, 14/12). */
export function OpenQuotesPanel({ canSeeAll }: { canSeeAll: boolean }) {
  const now = new Date();
  const navigate = useNavigate();
  const [period, setPeriod] = useState<"MES" | "ANO" | "TODOS">("MES");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [sellerId, setSellerId] = useState("all");

  const params = { period, year: String(year), month: String(month), ...(sellerId !== "all" ? { sellerId } : {}) };
  const q = useQuery({ queryKey: ["commercial", "open-quotes", params], queryFn: () => apiGet<{ data: Data }>("/commercial/open-quotes", params) });
  const d = q.data?.data;

  if (q.isLoading) return <div className="h-64 animate-pulse rounded-xl bg-muted" />;
  if (q.isError || !d) return <p className="text-sm text-destructive">{errorMessage(q.error, "Não foi possível carregar os orçamentos em aberto")}</p>;

  const s = d.summary;
  const old = s.open.aging.find((a) => a.key === "MAIS_30");
  const bucketLabel = (key: string) => s.open.aging.find((a) => a.key === key)?.label ?? key;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <div className="flex rounded-md border p-0.5">
            {(["MES", "ANO", "TODOS"] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={cn("rounded px-3 py-1", period === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
                onClick={() => setPeriod(v)}
              >
                {v === "MES" ? "Mês" : v === "ANO" ? "Ano" : "Todos"}
              </button>
            ))}
          </div>
          {period === "MES" && (
            <select className="h-9 rounded-md border bg-background px-2" value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Mês">
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          )}
          {period !== "TODOS" && (
            <select className="h-9 rounded-md border bg-background px-2" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Ano">
              {[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          {canSeeAll && d.sellers.length > 1 && (
            <select className="h-9 rounded-md border bg-background px-2" value={sellerId} onChange={(e) => setSellerId(e.target.value)} aria-label="Consultor">
              <option value="all">Todos os consultores</option>
              {d.sellers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          <span className="text-muted-foreground">Enviados em {d.label} · situação de hoje</span>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Mini title="Em aberto hoje" value={formatCurrency(s.open.total)} hint={`${s.open.count} enviado(s) sem resposta`} icon={FileText} />
        <Mini title="Taxa de fechamento" value={pct(s.closingRatePct)} hint={`${s.approved.count} aceito(s) · ${s.rejected.count} recusado(s)`} icon={TrendingDown} />
        <Mini title="Valor perdido" value={formatCurrency(s.lostValue)} hint={`${s.rejected.count} recusado(s) no período`} icon={TrendingDown} danger={s.lostValue > 0} />
        <Mini title="Parados há mais de 30 dias" value={String(old?.count ?? 0)} hint={old ? formatCurrency(old.total) : "—"} icon={Clock3} danger={(old?.count ?? 0) > 0} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Em aberto por tempo</CardTitle></CardHeader>
          <CardContent>
            <Lines empty="" rows={s.open.aging.map((a) => ({ name: a.label, value: `${a.count} · ${formatCurrency(a.total)}` }))} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Em aberto por consultor</CardTitle></CardHeader>
          <CardContent>
            <Lines empty="Nenhum orçamento em aberto." rows={s.open.bySeller.map((x) => ({ name: x.seller, detail: `${x.count}`, value: formatCurrency(x.total) }))} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Do período</CardTitle></CardHeader>
          <CardContent>
            <Lines empty="" rows={[
              { name: "Criados", value: `${s.created.count} · ${formatCurrency(s.created.total)}` },
              { name: "Enviados", value: `${s.sent.count} · ${formatCurrency(s.sent.total)}` },
              { name: "Aceitos", value: `${s.approved.count} · ${formatCurrency(s.approved.total)}` },
              { name: "Recusados", value: `${s.rejected.count} · ${formatCurrency(s.rejected.total)}` },
            ]} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><PhoneCall className="h-4 w-4" /> Para ligar ({d.rows.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {d.rows.length === 0 && <EmptyState title="Nada em aberto" description="Não há orçamentos enviados sem resposta neste filtro." />}
          {d.rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Orçamento {r.number}{r.version > 1 ? ` v${r.version}` : ""}</span>
                  <span className="text-sm text-muted-foreground">{r.client}</span>
                  {r.reminder && <Badge variant={r.reminder.label === "Orçamento vencendo" ? "danger" : "secondary"}>{r.reminder.label}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {canSeeAll ? `${r.seller} · ` : ""}Enviado em {day(r.sentAt)} · {r.ageDays} dias ({bucketLabel(r.bucket)})
                </p>
                <p className="text-xs text-muted-foreground">
                  {r.nextReturn
                    ? `Retorno combinado: ${day(r.nextReturn)}${r.nextAction ? ` — ${r.nextAction}` : ""}`
                    : r.reminder?.detail ?? "Sem retorno combinado"}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{formatCurrency(r.total)}</span>
                <Button size="sm" variant="outline" onClick={() => navigate(`/comercial/orcamentos/${r.id}`)}>
                  Abrir <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Considera só a última versão de cada orçamento. Taxa de fechamento = aceitos ÷ (aceitos + recusados) no período; os ainda em aberto não entram. Valor perdido = total dos recusados no período.
      </p>
    </div>
  );
}

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiGet, apiOpen } from "@/services/api";
import { errorMessage } from "@/lib/errors";
import { cn, formatCurrency } from "@/lib/utils";

type Money = { count: number; total: number };
type ByCat = { category: string; total: number }[];
type Fin = {
  cash: { received: number; paid: number; balance: number };
  accrual: { revenue: number; expenses: number; result: number; marginPct: number | null };
  receivable: { total: number; overdue: number; overdueCount: number };
  payable: { total: number; overdue: number; overdueCount: number };
  expensesByCategory: ByCat;
  revenueByCategory: ByCat;
  byMonth: { month: string; received: number; paid: number }[];
};
type Data = {
  period: "MES" | "ANO";
  label: string;
  prevLabel: string;
  sales: { count: number; total: number; ticket: number | null; prevCount: number; prevTotal: number; change: number | null; bySeller: { seller: string; count: number; total: number }[]; byMonth: { month: string; total: number }[] };
  quotes: {
    created: Money; sent: Money; approved: Money; rejected: Money & { byReason?: { code: string; label: string; count: number; total: number }[] }; closingRatePct: number | null;
    open: { count: number; total: number; aging: { key: string; label: string; count: number; total: number }[]; bySeller: { seller: string; count: number; total: number }[] };
  };
  finance: Fin;
  prevFinance: Fin;
  operation: { newOpportunities: number; wonOpportunities: number; lostOpportunities: number; measurementsDone: number; assistancesOpened: number; assistancesResolved: number; assistancesOpenNow: number };
};

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pct = (n: number | null) => (n === null ? "—" : `${String(n).replace(".", ",")}%`);
const variation = (cur: number, prev: number) => (prev ? Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10 : null);

function Delta({ value, inverse }: { value: number | null; inverse?: boolean }) {
  if (value === null) return null;
  const good = inverse ? value <= 0 : value >= 0;
  return <span className={cn("text-xs font-medium", good ? "text-success" : "text-destructive")}>{value > 0 ? "+" : ""}{pct(value)}</span>;
}

function Kpi({ title, value, hint, delta, inverse, danger }: { title: string; value: string; hint?: string; delta?: number | null; inverse?: boolean; danger?: boolean }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs text-muted-foreground">{title}</p>
        <p className={cn("text-xl font-semibold tabular-nums", danger && "text-destructive")}>{value}</p>
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{delta !== undefined && <Delta value={delta ?? null} inverse={inverse} />}{hint}</p>
      </CardContent>
    </Card>
  );
}

function List({ rows, empty }: { rows: { name: string; detail?: string; value: string }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm">
      {rows.map((r) => (
        <li key={r.name} className="flex items-center justify-between gap-2 py-1.5">
          <span className="min-w-0 truncate">{r.name}{r.detail && <span className="ml-1 text-xs text-muted-foreground">{r.detail}</span>}</span>
          <span className="tabular-nums">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** Indicadores da empresa: vendas, orçamentos, financeiro e operação, do mês ou do ano. */
export function IndicatorsPage() {
  const now = new Date();
  const [period, setPeriod] = useState<"MES" | "ANO">("MES");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [opening, setOpening] = useState(false);
  const params = { period, year: String(year), month: String(month) };
  const q = useQuery({ queryKey: ["overview", "indicators", params], queryFn: () => apiGet<{ data: Data }>("/overview/indicators", params) });
  const d = q.data?.data;
  const f = d?.finance;
  const p = d?.prevFinance;

  const openReport = async () => {
    setOpening(true);
    try {
      await apiOpen(`/overview/indicators/financial-report.pdf?${new URLSearchParams(params).toString()}`);
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível gerar o relatório"));
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Indicadores da empresa" description="Um retrato de vendas, orçamentos, financeiro e operação, no mês ou no ano, comparado com o período anterior." />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <div className="flex rounded-md border p-0.5">
            {(["MES", "ANO"] as const).map((v) => (
              <button key={v} type="button" className={cn("rounded px-3 py-1", period === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")} onClick={() => setPeriod(v)}>{v === "MES" ? "Mensal" : "Anual"}</button>
            ))}
          </div>
          {period === "MES" && (
            <select className="h-9 rounded-md border bg-background px-2" value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Mês">
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          )}
          <select className="h-9 rounded-md border bg-background px-2" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Ano">
            {[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {d && <span className="text-muted-foreground">Comparando com {d.prevLabel}</span>}
          <Button className="ml-auto" variant="outline" size="sm" disabled={opening} onClick={() => void openReport()}>
            {opening ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileDown className="mr-1 h-4 w-4" />}Relatório financeiro (PDF)
          </Button>
        </CardContent>
      </Card>

      {q.isLoading ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" />
      ) : q.isError || !d || !f || !p ? (
        <p className="text-sm text-destructive">{errorMessage(q.error, "Não foi possível carregar os indicadores")}</p>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Vendas — {d.label}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi title="Contratos fechados" value={formatCurrency(d.sales.total)} hint={`${d.sales.count} contrato(s) · antes ${formatCurrency(d.sales.prevTotal)}`} delta={d.sales.change} />
              <Kpi title="Ticket médio" value={d.sales.ticket === null ? "—" : formatCurrency(d.sales.ticket)} />
              <Kpi title="Taxa de fechamento" value={pct(d.quotes.closingRatePct)} hint={`${d.quotes.approved.count} aceito(s) · ${d.quotes.rejected.count} recusado(s)`} />
              <Kpi title="Orçamentos em aberto hoje" value={formatCurrency(d.quotes.open.total)} hint={`${d.quotes.open.count} enviado(s) sem resposta`} />
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Financeiro — {d.label}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi title="Recebido (caixa)" value={formatCurrency(f.cash.received)} delta={variation(f.cash.received, p.cash.received)} />
              <Kpi title="Pago (caixa)" value={formatCurrency(f.cash.paid)} delta={variation(f.cash.paid, p.cash.paid)} inverse />
              <Kpi title="Saldo do período" value={formatCurrency(f.cash.balance)} danger={f.cash.balance < 0} hint="recebido − pago" />
              <Kpi title="Resultado (competência)" value={formatCurrency(f.accrual.result)} danger={f.accrual.result < 0} hint={`margem ${pct(f.accrual.marginPct)}`} />
              <Kpi title="A receber" value={formatCurrency(f.receivable.total)} hint={f.receivable.overdue ? `${formatCurrency(f.receivable.overdue)} vencido (${f.receivable.overdueCount})` : "nada vencido"} />
              <Kpi title="A pagar" value={formatCurrency(f.payable.total)} hint={f.payable.overdue ? `${formatCurrency(f.payable.overdue)} vencido (${f.payable.overdueCount})` : "nada vencido"} />
              <Kpi title="Receitas lançadas" value={formatCurrency(f.accrual.revenue)} delta={variation(f.accrual.revenue, p.accrual.revenue)} />
              <Kpi title="Despesas lançadas" value={formatCurrency(f.accrual.expenses)} delta={variation(f.accrual.expenses, p.accrual.expenses)} inverse />
            </div>
          </section>

          {d.period === "ANO" && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Mês a mês</CardTitle></CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={f.byMonth.map((m, i) => ({ mes: SHORT[Number(m.month.slice(5)) - 1], Recebido: m.received, Pago: m.paid, Vendas: d.sales.byMonth[i]?.total ?? 0 }))}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="mes" fontSize={12} />
                    <YAxis fontSize={12} tickFormatter={(v: number) => `${Math.round(v / 1000)}k`} />
                    <Tooltip formatter={(v: number) => formatCurrency(v)} />
                    <Legend />
                    <Bar dataKey="Vendas" fill="hsl(var(--primary))" />
                    <Bar dataKey="Recebido" fill="hsl(var(--success))" />
                    <Bar dataKey="Pago" fill="hsl(var(--destructive))" />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Orçamentos do período</CardTitle></CardHeader>
              <CardContent>
                <List empty="" rows={[
                  { name: "Criados", value: `${d.quotes.created.count} · ${formatCurrency(d.quotes.created.total)}` },
                  { name: "Enviados", value: `${d.quotes.sent.count} · ${formatCurrency(d.quotes.sent.total)}` },
                  { name: "Aceitos", value: `${d.quotes.approved.count} · ${formatCurrency(d.quotes.approved.total)}` },
                  { name: "Recusados", value: `${d.quotes.rejected.count} · ${formatCurrency(d.quotes.rejected.total)}` },
                ]} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Por que o cliente não quis</CardTitle></CardHeader>
              <CardContent>
                <List empty="Nenhum orçamento recusado no período." rows={(d.quotes.rejected.byReason ?? []).map((r) => ({ name: r.label, detail: `${r.count}`, value: formatCurrency(r.total) }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Em aberto hoje, por tempo</CardTitle></CardHeader>
              <CardContent>
                <List empty="" rows={d.quotes.open.aging.map((a) => ({ name: a.label, value: `${a.count} · ${formatCurrency(a.total)}` }))} />
                {d.quotes.open.aging[3]?.count > 0 && <p className="mt-2 text-xs text-warning">{d.quotes.open.aging[3].count} orçamento(s) parado(s) há mais de 30 dias: vale ligar para o cliente.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Em aberto por consultor</CardTitle></CardHeader>
              <CardContent>
                <List empty="Nenhum orçamento em aberto." rows={d.quotes.open.bySeller.map((s) => ({ name: s.seller, detail: `${s.count}`, value: formatCurrency(s.total) }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Vendas por consultor</CardTitle></CardHeader>
              <CardContent>
                <List empty="Nenhum contrato no período." rows={d.sales.bySeller.map((s) => ({ name: s.seller, detail: `${s.count} contrato(s)`, value: formatCurrency(s.total) }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Maiores despesas</CardTitle></CardHeader>
              <CardContent>
                <List empty="Nenhuma despesa lançada." rows={f.expensesByCategory.slice(0, 8).map((c) => ({ name: c.category, value: formatCurrency(c.total) }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Operação</CardTitle></CardHeader>
              <CardContent>
                <List empty="" rows={[
                  { name: "Oportunidades novas", value: String(d.operation.newOpportunities) },
                  { name: "Oportunidades ganhas / perdidas", value: `${d.operation.wonOpportunities} / ${d.operation.lostOpportunities}` },
                  { name: "Medições feitas", value: String(d.operation.measurementsDone) },
                  { name: "Assistências abertas / resolvidas", value: `${d.operation.assistancesOpened} / ${d.operation.assistancesResolved}` },
                  { name: "Assistências em aberto hoje", value: String(d.operation.assistancesOpenNow) },
                ]} />
              </CardContent>
            </Card>
          </div>
          <div className="text-xs text-muted-foreground">
            <Badge variant="secondary" className="mr-1">Como ler</Badge>
            Caixa é o que foi pago ou recebido no período; competência é o que foi lançado no período, pago ou não. Contratos contam pela data de competência (ou do aceite). Taxa de fechamento = aceitos ÷ (aceitos + recusados) no período.
          </div>
        </>
      )}
    </div>
  );
}

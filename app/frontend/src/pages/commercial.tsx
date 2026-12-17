import { useEffect, useMemo, useState } from "react";
import { ContractsTab } from "@/components/contracts-tab";
import { PortfolioTab } from "@/components/portfolio-tab";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Loader2, Plus, Target, TrendingUp, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/kpi-card";
import { CommercialGoals } from "@/components/commercial-goals";
import { CommercialReminders, remindersQuery } from "@/components/commercial-reminders";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { useNavigate, useSearchParams } from "react-router-dom";
import { QuotesTab } from "@/pages/quotes";
import { ReferrersTab } from "@/components/referrers-tab";
import { TeamsTab } from "@/components/teams-tab";
import { errorMessage, formatCurrency } from "@/lib/utils";
import type { CommercialLead, Opportunity, PipelineSummary, SalesStage } from "@/types";
import { ChannelPanel, LeadQuickContact, TemperatureFilter, TemperatureTag, originLabel } from "@/components/crm-parts";
import { LeadDialog } from "@/components/lead-dialog";
import { CommissionsPanel } from "@/components/crm-commissions";
import { CommercialMyDay } from "@/components/commercial-my-day";
import { CommercialActivities } from "@/components/commercial-activities";
import { OpenQuotesPanel } from "@/components/open-quotes-panel";

const LEAD_STATUS: Record<string, string> = {
  NEW: "Novo", CONTACTED: "Contatado", QUALIFIED: "Qualificado", CONVERTED: "Convertido", LOST: "Perdido",
};
const INTERACTION_TYPES = [
  ["CALL", "Ligação"], ["WHATSAPP", "WhatsApp"], ["EMAIL", "E-mail"], ["MEETING", "Reunião"], ["VISIT", "Visita"],
  ["FOLLOW_UP", "Follow-up"], ["PROPOSAL", "Proposta"], ["NEGOTIATION", "Negociação"], ["OTHER", "Outro"],
] as const;
const LOST_REASONS = [
  ["PRECO", "Preço"], ["PRAZO", "Prazo"], ["CONCORRENCIA", "Concorrência"], ["SEM_RESPOSTA", "Sem resposta"],
  ["DESISTIU", "Desistiu"], ["ESCOPO", "Escopo"], ["OUTRO", "Outro"],
] as const;

const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");
const scoreColor = (s: number) => (s >= 70 ? "text-success" : s >= 40 ? "text-warning" : "text-muted-foreground");

export function CommercialPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canManage = can("commercial.manage");
  const canLeads = can("commercial.leads.manage");
  const canSeeAll = can("commercial.read.all");
  // o consultor abre no dia dele; quem acompanha a equipe, no funil (como sempre foi)
  const defaultTab = canSeeAll ? "funil" : "meudia";
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const stages = useQuery({ queryKey: ["commercial", "stages"], queryFn: () => apiGet<{ data: SalesStage[] }>("/commercial/stages") });
  const opps = useQuery({ queryKey: ["commercial", "opportunities"], queryFn: () => apiGet<{ data: Opportunity[] }>("/commercial/opportunities") });
  const leads = useQuery({ queryKey: ["commercial", "leads"], queryFn: () => apiGet<{ data: CommercialLead[] }>("/commercial/leads") });
  const pipeline = useQuery({ queryKey: ["commercial", "pipeline"], queryFn: () => apiGet<{ data: PipelineSummary }>("/commercial/pipeline") });
  const funnel = useQuery({
    queryKey: ["commercial", "funnel"],
    queryFn: () =>
      apiGet<{
        data: {
          from: string;
          to: string;
          steps: { key: string; label: string; count: number; conversionFromPrev: number; conversionFromTop: number }[];
          leadToContract: number;
          oppToContract: number;
          wonValue: number;
          leadsLost: number;
        };
      }>("/commercial/funnel"),
  });

  const reminders = useQuery(remindersQuery());

  const refresh = () => qc.invalidateQueries({ queryKey: ["commercial"] });
  // fila: o primeiro que pegar fica com o lead
  const claimLead = useMutation({
    mutationFn: (id: string) => apiPost<{ message?: string }>(`/commercial/leads/${id}/claim`, {}),
    onSuccess: (r) => { toast.success(r.message ?? "Lead é seu agora"); refresh(); },
    onError: (e) => { toast.error(errorMessage(e, "Não foi possível pegar o lead")); refresh(); },
  });

  const [dialog, setDialog] = useState<null | "opp" | "lead" | "convert" | "interaction" | "move" | "briefing" | "lose">(null);
  const [active, setActive] = useState<Opportunity | null>(null);
  const [convertLead, setConvertLead] = useState<CommercialLead | null>(null);
  const [briefLead, setBriefLead] = useState<string | null>(null);
  const [loseForm, setLoseForm] = useState({ code: "SEM_RESPOSTA", note: "" });
  // lead perdido: o motivo é obrigatório (a mesma lista das oportunidades)
  const [loseLead, setLoseLead] = useState<CommercialLead | null>(null);
  const [leadLostCode, setLeadLostCode] = useState("");
  const [oppTemp, setOppTemp] = useState("");
  const [leadTemp, setLeadTemp] = useState("");
  // lista de leads: em aberto (novo, contatado, qualificado) por padrão; atrasados à parte
  const [leadView, setLeadView] = useState<"fila" | "aberto" | "atrasado" | "todos">("aberto");

  const [oppForm, setOppForm] = useState({ title: "", stageId: "", estimatedValue: "", expectedCloseAt: "", nextAction: "" });
  const [convForm, setConvForm] = useState({ title: "", estimatedValue: "", stageId: "", name: "", document: "", email: "", phone: "", address: "" });
  const [intForm, setIntForm] = useState({ type: "CALL", summary: "", result: "", nextAction: "", nextActionAt: "" });
  const [moveStage, setMoveStage] = useState("");

  const openStages = useMemo(() => (stages.data?.data ?? []).filter((s) => !s.isWon && !s.isLost && s.active), [stages.data]);

  const createOpp = useMutation({
    mutationFn: () => apiPost("/commercial/opportunities", { ...oppForm, estimatedValue: Number(oppForm.estimatedValue || 0), expectedCloseAt: oppForm.expectedCloseAt || null, nextAction: oppForm.nextAction || null }),
    onSuccess: () => { toast.success("Oportunidade criada"); setDialog(null); setOppForm({ title: "", stageId: "", estimatedValue: "", expectedCloseAt: "", nextAction: "" }); refresh(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao criar")),
  });
  const doConvert = useMutation({
    mutationFn: () =>
      apiPost<{ message?: string }>(`/commercial/leads/${convertLead!.id}/convert`, {
        title: convForm.title || undefined,
        estimatedValue: Number(convForm.estimatedValue || 0),
        stageId: convForm.stageId || undefined,
        client: {
          name: convForm.name || undefined,
          document: convForm.document || null,
          email: convForm.email || null,
          phone: convForm.phone || null,
          address: convForm.address || null,
        },
      }),
    onSuccess: (r) => { toast.success(r.message ?? "Lead convertido em oportunidade"); setDialog(null); setConvertLead(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao converter")),
  });
  const logInteraction = useMutation({
    mutationFn: () => apiPost(`/commercial/opportunities/${active!.id}/interactions`, { ...intForm, result: intForm.result || null, nextAction: intForm.nextAction || null, nextActionAt: intForm.nextActionAt || null }),
    onSuccess: () => { toast.success("Interação registrada"); setDialog(null); setIntForm({ type: "CALL", summary: "", result: "", nextAction: "", nextActionAt: "" }); refresh(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao registrar")),
  });
  const markLeadLost = useMutation({
    mutationFn: () => apiPatch(`/commercial/leads/${loseLead!.id}`, { status: "LOST", lostReasonCode: leadLostCode }),
    onSuccess: () => { toast.success("Lead marcado como perdido"); setLoseLead(null); setLeadLostCode(""); refresh(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao marcar como perdido")),
  });
  const patchOpp = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiPatch(`/commercial/opportunities/${active!.id}`, body),
    onSuccess: () => { toast.success("Atualizado"); setDialog(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao atualizar")),
  });

  if (stages.isLoading || opps.isLoading) return <PageSkeleton />;

  const oppList = opps.data?.data ?? [];
  const leadList = leads.data?.data ?? [];
  const queueCount = leadList.filter((l) => !l.seller && ["NEW", "CONTACTED", "QUALIFIED"].includes(l.status)).length;
  const p = pipeline.data?.data;

  return (
    <div className="space-y-6">
      <PageHeader title="Comercial" description="Funil de vendas, leads e previsão." >
        {canManage && (
          <Button size="sm" onClick={() => setDialog("opp")}>
            <Plus className="mr-2 h-4 w-4" /> Oportunidade
          </Button>
        )}
      </PageHeader>

      {/* o caminho do cliente no comercial, na ordem: cada passo leva à tela onde ele é feito */}
      <div className="rounded-xl border bg-card p-3">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Caminho do cliente no comercial — clique no passo para ir à tela dele</p>
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { n: 1, title: "Lead e briefing", hint: "Cadastre o contato e preencha o briefing", go: () => setParams({ aba: "leads" }, { replace: true }) },
            { n: 2, title: "Cliente e projeto", hint: "Converta o lead ou cadastre o cliente e o projeto", go: () => navigate("/clientes-projetos") },
            { n: 3, title: "Medição inicial", hint: "Agende e registre a medição, com fotos", go: () => navigate("/medicoes") },
            { n: 4, title: "Orçamento", hint: "Monte o orçamento e envie ao cliente", go: () => setParams({ aba: "orcamentos" }, { replace: true }) },
            { n: 5, title: "Contrato", hint: "Ver, abrir e corrigir os contratos gerados", go: () => setParams({ aba: "contratos" }, { replace: true }) },
          ].map((s) => (
            <li key={s.n}>
              <button type="button" onClick={s.go} className="flex h-full w-full items-start gap-2 rounded-lg border p-2.5 text-left transition hover:border-primary/50 hover:bg-muted/50">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{s.n}</span>
                <span><span className="block text-sm font-medium">{s.title}</span><span className="block text-xs text-muted-foreground">{s.hint}</span></span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      {p && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard title="Oportunidades abertas" value={p.openCount} icon={Target} />
          <KpiCard title="Valor em aberto" value={formatCurrency(p.openValue)} icon={TrendingUp} />
          <KpiCard title="Previsão ponderada" value={formatCurrency(p.forecast)} icon={TrendingUp} iconBg="bg-success/10" />
          <KpiCard title="Taxa de conversão" value={`${p.winRate}%`} icon={Target} />
        </div>
      )}

      <Tabs value={params.get("aba") ?? defaultTab} onValueChange={(v) => setParams(v === defaultTab ? {} : { aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="meudia">Meu dia</TabsTrigger>
          <TabsTrigger value="funil">Funil ({oppList.length})</TabsTrigger>
          <TabsTrigger value="lembretes">Lembretes{reminders.data?.data.total ? ` (${reminders.data.data.total})` : ""}</TabsTrigger>
          <TabsTrigger value="orcamentos">Orçamentos</TabsTrigger>
          <TabsTrigger value="orcamentos-abertos">Em aberto</TabsTrigger>
          <TabsTrigger value="contratos">Contratos</TabsTrigger>
          <TabsTrigger value="carteira">Carteira</TabsTrigger>
          <TabsTrigger value="indicadores">Indicadores e RT</TabsTrigger>
          <TabsTrigger value="equipes">Equipes e carteira</TabsTrigger>
          <TabsTrigger value="leads">Leads ({leadList.filter((l) => l.status !== "CONVERTED").length})</TabsTrigger>
          <TabsTrigger value="conversao">Conversão</TabsTrigger>
          <TabsTrigger value="resumo">Resumo</TabsTrigger>
          <TabsTrigger value="metas">Metas</TabsTrigger>
          <TabsTrigger value="comissoes">Comissões</TabsTrigger>
          {canSeeAll && <TabsTrigger value="atividades">Atividades da equipe</TabsTrigger>}
        </TabsList>

        {/* ---- Funil (kanban) ---- */}
        <TabsContent value="funil">
          <div className="mb-2"><TemperatureFilter value={oppTemp} onChange={setOppTemp} /></div>
          {openStages.length === 0 ? (
            <EmptyState title="Nenhuma etapa de funil" description="Cadastre as etapas em Configurações do comercial." />
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {openStages.map((s) => {
                const items = oppList.filter((o) => o.stage.id === s.id && (!oppTemp || o.temperature === oppTemp));
                const sum = items.reduce((a, o) => a + o.estimatedValue, 0);
                return (
                  <div key={s.id} className="w-72 shrink-0">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="text-sm font-semibold">{s.name}</span>
                      <span className="text-xs text-muted-foreground">{items.length} · {formatCurrency(sum)}</span>
                    </div>
                    <div className="space-y-2">
                      {items.map((o) => (
                        <button
                          key={o.id}
                          onClick={() => { setActive(o); setMoveStage(o.stage.id); setDialog("move"); }}
                          className="w-full rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/50"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium leading-snug">{o.title}</p>
                            <span className="flex shrink-0 items-center gap-1"><TemperatureTag value={o.temperature} title={`Score ${o.score}`} /><span className={`text-xs font-bold ${scoreColor(o.score)}`}>{o.score}</span></span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{o.client?.name ?? "Sem cliente"}</p>
                          <div className="mt-2 flex items-center justify-between text-xs">
                            <span className="font-semibold">{formatCurrency(o.estimatedValue)}</span>
                            <span className="text-muted-foreground">{o.probability}%</span>
                          </div>
                          {o.nextAction && (
                            <p className="mt-1 truncate text-xs text-primary">▸ {o.nextAction} {o.nextActionAt ? `(${fmtDate(o.nextActionAt)})` : ""}</p>
                          )}
                        </button>
                      ))}
                      {items.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">—</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="meudia">
          <CommercialMyDay canSeeAll={canSeeAll} />
        </TabsContent>

        {canSeeAll && (
          <TabsContent value="atividades">
            <CommercialActivities />
          </TabsContent>
        )}

        <TabsContent value="lembretes">
          <CommercialReminders />
        </TabsContent>
        <TabsContent value="orcamentos">
          <QuotesTab />
        </TabsContent>
        <TabsContent value="orcamentos-abertos">
          <OpenQuotesPanel canSeeAll={canSeeAll} />
        </TabsContent>
        <TabsContent value="contratos">
          <ContractsTab />
        </TabsContent>
        <TabsContent value="carteira">
          <PortfolioTab />
        </TabsContent>
        <TabsContent value="indicadores">
          <ReferrersTab />
        </TabsContent>
        <TabsContent value="equipes">
          <TeamsTab />
        </TabsContent>

        {/* ---- Leads ---- */}
        <TabsContent value="leads" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex overflow-hidden rounded-md border text-xs">
                {([["fila", `Fila (${queueCount})`], ["aberto", "Em aberto"], ["atrasado", "Atrasados"], ["todos", "Todos"]] as const).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={leadView === v} className={`px-3 py-1.5 ${leadView === v ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`} onClick={() => setLeadView(v)}>{l}</button>
                ))}
              </div>
              <TemperatureFilter value={leadTemp} onChange={setLeadTemp} />
            </div>
            {canLeads && <Button size="sm" onClick={() => setDialog("lead")}><UserPlus className="mr-2 h-4 w-4" /> Lead</Button>}
          </div>
          {leadList.length === 0 ? (
            <EmptyState title="Nenhum lead" />
          ) : (
            <div className="space-y-2">
              {leadList.filter((l) => (!leadTemp || l.temperature === leadTemp) && (leadView === "todos" || (["NEW", "CONTACTED", "QUALIFIED"].includes(l.status) && (leadView === "fila" ? !l.seller : leadView === "aberto" || l.overdue)))).map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {l.name}
                      {l.briefing && <Badge variant="secondary" className="ml-2 align-middle text-[10px]">briefing</Badge>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[l.phone, l.interest, originLabel(l.origin) ?? (l.source ? `${l.source} (sem origem na lista)` : null)].filter(Boolean).join(" · ") || "—"}
                    </p>
                    {(l.convertedClient || (l.opportunities?.length ?? 0) > 0) && (
                      <p className="truncate text-xs">
                        {l.convertedClient && <>Cliente: <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => navigate(`/clientes/${l.convertedClient!.id}`)}>{l.convertedClient.name}</button></>}
                        {l.opportunities?.map((o) => <span key={o.id}> · Oportunidade: <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setParams({ aba: "funil" }, { replace: true })}>{o.title}</button></span>)}
                      </p>
                    )}
                  </div>
                  {!l.seller && ["NEW", "CONTACTED", "QUALIFIED"].includes(l.status) ? (
                    <>
                      <Badge variant="warning" title="Sem responsável — o primeiro que pegar fica com ele">Na fila</Badge>
                      {canLeads && <Button size="sm" disabled={claimLead.isPending} onClick={() => claimLead.mutate(l.id)}>Pegar lead</Button>}
                    </>
                  ) : canSeeAll && l.seller ? (
                    <span className="text-xs text-muted-foreground">{l.seller.name}</span>
                  ) : null}
                  <TemperatureTag value={l.temperature} title={l.temperatureReason ?? undefined} />
                  {l.overdue && <Badge variant="danger" title="Próximo contato vencido">Atrasado</Badge>}
                  {canLeads && ["NEW", "CONTACTED", "QUALIFIED"].includes(l.status) && <LeadQuickContact leadId={l.id} nextContactAt={l.nextContactAt} onDone={refresh} />}
                  <Badge variant="secondary">{LEAD_STATUS[l.status] ?? l.status}{l.status === "LOST" && l.lostReasonCode ? ` · ${LOST_REASONS.find(([v]) => v === l.lostReasonCode)?.[1] ?? l.lostReasonCode}` : ""}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => { setBriefLead(l.id); setDialog("briefing"); }}>
                    {l.briefing ? "Ver briefing" : "Briefing"}
                  </Button>
                  {canLeads && l.status !== "CONVERTED" && l.status !== "LOST" && (
                    <Button size="sm" variant="outline" onClick={() => { setConvertLead(l); setConvForm({ title: l.interest ? `${l.name} — ${l.interest}` : l.name, estimatedValue: "", stageId: "", name: l.name, document: l.document ?? "", email: l.email ?? "", phone: l.phone ?? "", address: "" }); setDialog("convert"); }}>
                      Converter <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  )}
                  {canLeads && l.status !== "CONVERTED" && l.status !== "LOST" && (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => { setLoseLead(l); setLeadLostCode(""); }}>Perdido</Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ---- Resumo ---- */}
        {/* ---- Conversão (funil MRV-style + motivos de perda) ---- */}
        <TabsContent value="conversao" className="space-y-4">
          <ChannelPanel />
          {funnel.isLoading || !funnel.data ? (
            <PageSkeleton />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <KpiCard title="Conversão lead → contrato" value={`${funnel.data.data.leadToContract}%`} icon={TrendingUp} />
                <KpiCard title="Conversão oportunidade → contrato" value={`${funnel.data.data.oppToContract}%`} icon={Target} />
                <KpiCard title="Valor fechado no período" value={formatCurrency(funnel.data.data.wonValue)} icon={ArrowRight} />
              </div>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Funil de conversão</CardTitle>
                  <p className="text-xs text-muted-foreground">{funnel.data.data.from} a {funnel.data.data.to} · % em relação à etapa anterior</p>
                </CardHeader>
                <CardContent>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart layout="vertical" data={funnel.data.data.steps} margin={{ top: 4, right: 48, bottom: 0, left: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-border" horizontal={false} />
                        <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                        <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 12 }} />
                        <Tooltip
                          formatter={(v: number, _n, item) => [`${v} (${(item?.payload as { conversionFromPrev: number })?.conversionFromPrev}% da etapa anterior)`, "Volume"]}
                        />
                        <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                          {funnel.data.data.steps.map((s, i) => (
                            <Cell key={s.key} className={i === funnel.data!.data.steps.length - 1 ? "fill-success" : "fill-primary"} />
                          ))}
                          <LabelList
                            dataKey="conversionFromPrev"
                            position="right"
                            formatter={(v: number) => `${v}%`}
                            className="fill-muted-foreground text-[11px]"
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-3">
                    {funnel.data.data.steps.map((s) => (
                      <span key={s.key}>{s.label}: <strong className="text-foreground">{s.count}</strong> ({s.conversionFromTop}% do topo)</span>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-base">Por que os clientes não fecham</CardTitle></CardHeader>
                <CardContent>
                  {!p || p.lostReasons.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">Sem oportunidades perdidas com motivo registrado ainda.</p>
                  ) : (
                    <>
                      <div className="h-56">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart layout="vertical" data={p.lostReasons} margin={{ top: 4, right: 40, bottom: 0, left: 8 }}>
                            <CartesianGrid strokeDasharray="3 3" className="stroke-border" horizontal={false} />
                            <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                            <YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 12 }} />
                            <Tooltip />
                            <Bar dataKey="count" radius={[0, 4, 4, 0]} className="fill-destructive">
                              <LabelList
                                dataKey="count"
                                position="right"
                                formatter={(v: number) => `${v} (${Math.round((v / p.lostCount) * 100)}%)`}
                                className="fill-muted-foreground text-[11px]"
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{p.lostCount} oportunidade(s) perdida(s) no total · win rate {p.winRate}%</p>
                    </>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="comissoes" className="space-y-4">
          <CommissionsPanel />
        </TabsContent>

        <TabsContent value="metas">
          <CommercialGoals />
        </TabsContent>

        <TabsContent value="resumo" className="space-y-4">
          {!p ? (
            <PageSkeleton />
          ) : (
            <Card>
              <CardHeader><CardTitle className="text-base">Valor por etapa</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {p.byStage.map((s) => (
                  <div key={s.id} className="flex items-center justify-between border-b border-border py-2 text-sm last:border-0">
                    <span>{s.name} <span className="text-xs text-muted-foreground">({s.count})</span></span>
                    <span className="tabular-nums">
                      {formatCurrency(s.total)}
                      <span className="ml-2 text-xs text-muted-foreground">ponderado {formatCurrency(s.weighted)}</span>
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between pt-2 text-sm font-semibold">
                  <span>Previsão total ponderada</span>
                  <span className="tabular-nums text-success">{formatCurrency(p.forecast)}</span>
                </div>
                <div className="flex flex-wrap gap-6 pt-1 text-xs text-muted-foreground">
                  <span>Ganhos: {p.wonCount} · {formatCurrency(p.wonValue)}</span>
                  <span>Perdidos: {p.lostCount}</span>
                  <span>Ticket médio: {formatCurrency(p.ticketMedio)}</span>
                </div>
                {p.lostReasons.length > 0 && (
                  <div className="pt-3">
                    <p className="mb-1 text-xs font-semibold text-muted-foreground">Motivos de perda</p>
                    {p.lostReasons.map((r) => (
                      <div key={r.code} className="flex items-center justify-between border-b border-border py-1.5 text-sm last:border-0">
                        <span>{r.label}</span>
                        <span className="tabular-nums text-muted-foreground">{r.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* ============ Dialogs ============ */}
      <Dialog open={dialog === "opp"} onOpenChange={(v) => !v && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Nova oportunidade</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="Título"><Input value={oppForm.title} onChange={(e) => setOppForm({ ...oppForm, title: e.target.value })} /></Field>
            <Field label="Etapa">
              <Select value={oppForm.stageId || "NONE"} onValueChange={(v) => setOppForm({ ...oppForm, stageId: v === "NONE" ? "" : v })}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent><SelectItem value="NONE">Selecione</SelectItem>{openStages.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Valor estimado (R$)"><Input type="number" value={oppForm.estimatedValue} onChange={(e) => setOppForm({ ...oppForm, estimatedValue: e.target.value })} /></Field>
              <Field label="Previsão de fechamento"><Input type="date" value={oppForm.expectedCloseAt} onChange={(e) => setOppForm({ ...oppForm, expectedCloseAt: e.target.value })} /></Field>
            </div>
            <Field label="Próxima ação"><Input value={oppForm.nextAction} onChange={(e) => setOppForm({ ...oppForm, nextAction: e.target.value })} /></Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancelar</Button>
            <Button disabled={createOpp.isPending || oppForm.title.length < 2 || !oppForm.stageId} onClick={() => createOpp.mutate()}>
              {createOpp.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={loseLead !== null} onOpenChange={(v) => !v && setLoseLead(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Lead perdido — {loseLead?.name}</DialogTitle></DialogHeader>
          <Field label="Motivo da perda *">
            <Select value={leadLostCode || "NONE"} onValueChange={(v) => setLeadLostCode(v === "NONE" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Escolha o motivo" /></SelectTrigger>
              <SelectContent><SelectItem value="NONE">Escolha o motivo</SelectItem>{LOST_REASONS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLoseLead(null)}>Cancelar</Button>
            <Button variant="destructive" disabled={!leadLostCode || markLeadLost.isPending} onClick={() => markLeadLost.mutate()}>
              {markLeadLost.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Marcar como perdido
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LeadDialog open={dialog === "lead"} onClose={() => setDialog(null)} onCreated={refresh} />

      <Dialog open={dialog === "convert"} onOpenChange={(v) => !v && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Converter lead — {convertLead?.name}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Cria um cliente e uma oportunidade na primeira etapa do funil.</p>
            <div className="space-y-3 rounded-md border border-border p-3">
              <p className="text-sm font-medium">Cadastro do cliente</p>
              <p className="text-xs text-muted-foreground">
                Confira e complete. Ao concluir, o cliente recebe por e-mail o acesso ao portal: quem se cadastrou pelo site é avisado que o portal completo foi liberado; quem não tem acesso recebe o login (o e-mail) e uma senha provisória.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nome"><Input value={convForm.name} onChange={(e) => setConvForm({ ...convForm, name: e.target.value })} /></Field>
                <Field label="CPF/CNPJ"><Input value={convForm.document} onChange={(e) => setConvForm({ ...convForm, document: e.target.value })} /></Field>
                <Field label="E-mail"><Input value={convForm.email} onChange={(e) => setConvForm({ ...convForm, email: e.target.value })} /></Field>
                <Field label="Telefone"><Input value={convForm.phone} onChange={(e) => setConvForm({ ...convForm, phone: e.target.value })} /></Field>
              </div>
              <Field label="Endereço da obra"><Input value={convForm.address} onChange={(e) => setConvForm({ ...convForm, address: e.target.value })} /></Field>
            </div>
            <Field label="Título da oportunidade"><Input value={convForm.title} onChange={(e) => setConvForm({ ...convForm, title: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Valor estimado (R$)"><Input type="number" value={convForm.estimatedValue} onChange={(e) => setConvForm({ ...convForm, estimatedValue: e.target.value })} /></Field>
              <Field label="Etapa">
                <Select value={convForm.stageId || "AUTO"} onValueChange={(v) => setConvForm({ ...convForm, stageId: v === "AUTO" ? "" : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="AUTO">1ª etapa (auto)</SelectItem>{openStages.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancelar</Button>
            <Button disabled={doConvert.isPending} onClick={() => doConvert.mutate()}>
              {doConvert.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Converter
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* mover etapa / ações da oportunidade */}
      <Dialog open={dialog === "move"} onOpenChange={(v) => !v && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{active?.title}</DialogTitle></DialogHeader>
          {active && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3 text-center text-sm">
                <div><p className="text-xs text-muted-foreground">Valor</p><p className="font-semibold">{formatCurrency(active.estimatedValue)}</p></div>
                <div><p className="text-xs text-muted-foreground">Prob.</p><p className="font-semibold">{active.probability}%</p></div>
                <div><p className="text-xs text-muted-foreground">Score</p><p className={`font-semibold ${scoreColor(active.score)}`}>{active.score}</p></div>
              </div>
              {active.lastInteractionAt && <p className="text-xs text-muted-foreground">Último contato: {fmtDate(active.lastInteractionAt)} · {active.interactionCount} interação(ões)</p>}

              {canManage && (
                <>
                  <Field label="Mover para etapa">
                    <Select value={moveStage} onValueChange={setMoveStage}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{(stages.data?.data ?? []).filter((s) => s.active).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={patchOpp.isPending || moveStage === active.stage.id} onClick={() => patchOpp.mutate({ stageId: moveStage })}>Mover</Button>
                    <Button size="sm" variant="outline" onClick={() => setDialog("interaction")}>Registrar interação</Button>
                    {can("commercial.quotes.manage") && active.client && (
                      <Button size="sm" variant="outline" onClick={() => navigate(`/comercial/orcamentos/novo?clientId=${active.client!.id}&opportunityId=${active.id}`)}>Novo orçamento</Button>
                    )}
                    <Button size="sm" variant="outline" className="text-success" onClick={() => patchOpp.mutate({ action: "win" })}>Marcar ganho</Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => { setLoseForm({ code: "SEM_RESPOSTA", note: "" }); setDialog("lose"); }}>Marcar perdido</Button>
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "interaction"} onOpenChange={(v) => !v && setDialog("move")}>
        <DialogContent>
          <DialogHeader><DialogTitle>Registrar interação</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="Tipo">
              <Select value={intForm.type} onValueChange={(v) => setIntForm({ ...intForm, type: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{INTERACTION_TYPES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Resumo"><Textarea rows={3} value={intForm.summary} onChange={(e) => setIntForm({ ...intForm, summary: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Próxima ação"><Input value={intForm.nextAction} onChange={(e) => setIntForm({ ...intForm, nextAction: e.target.value })} /></Field>
              <Field label="Quando"><Input type="date" value={intForm.nextActionAt} onChange={(e) => setIntForm({ ...intForm, nextActionAt: e.target.value })} /></Field>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog("move")}>Voltar</Button>
            <Button disabled={logInteraction.isPending || intForm.summary.length < 2} onClick={() => logInteraction.mutate()}>
              {logInteraction.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Registrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "lose"} onOpenChange={(v) => !v && setDialog("move")}>
        <DialogContent>
          <DialogHeader><DialogTitle>Marcar como perdida</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="Motivo da perda">
              <Select value={loseForm.code} onValueChange={(v) => setLoseForm({ ...loseForm, code: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{LOST_REASONS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Detalhe (opcional)"><Textarea rows={2} value={loseForm.note} onChange={(e) => setLoseForm({ ...loseForm, note: e.target.value })} /></Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog("move")}>Voltar</Button>
            <Button variant="destructive" disabled={patchOpp.isPending} onClick={() => patchOpp.mutate({ action: "lose", lostReasonCode: loseForm.code, lostReason: loseForm.note || (LOST_REASONS.find(([v]) => v === loseForm.code)?.[1] ?? loseForm.code) })}>
              {patchOpp.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar perda
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "briefing"} onOpenChange={(v) => { if (!v) { setDialog(null); setBriefLead(null); } }}>
        <DialogContent>
          {briefLead && <BriefingDialog leadId={briefLead} canEdit={canLeads} onSaved={() => { setDialog(null); setBriefLead(null); refresh(); }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const ENV_LIST = ["Suíte Master", "Cozinha", "Sala", "Suíte Hóspede", "Suíte Filhos", "Banheiro", "Varanda", "Ambiente Corporativo", "Ambiente Comercial", "Área de Serviço", "Lavabo", "Outro"];
const CHANNELS = ["Instagram", "Indicação", "Google", "Site", "Arquiteto", "Parceiros", "Outro"];

function BriefingDialog({ leadId, canEdit, onSaved }: { leadId: string; canEdit: boolean; onSaved: () => void }) {
  const q = useQuery({ queryKey: ["commercial", "briefing", leadId], queryFn: () => apiGet<{ data: { lead: { name: string }; briefing: BriefingData | null } }>(`/commercial/leads/${leadId}/briefing`) });
  const [f, setF] = useState<BriefingForm>({ address: "", investmentText: "", hasProject: false, environments: [], userCount: "", discoveryChannel: "", notes: "" });
  const [editing, setEditing] = useState(false);

  const b = q.data?.data.briefing ?? null;
  useMemoInit(b, setF, setEditing);

  const save = useMutation({
    mutationFn: () => apiPost(`/commercial/leads/${leadId}/briefing`, {
      address: f.address || null,
      investmentText: f.investmentText || null,
      investmentEstimate: parseFloat(f.investmentText.replace(/[^\d.,-]/g, "").replace(",", ".")) || null,
      hasProject: f.hasProject,
      environments: f.environments,
      userCount: f.userCount ? Number(f.userCount) : null,
      discoveryChannel: f.discoveryChannel || null,
      notes: f.notes || null,
    }),
    onSuccess: () => { toast.success("Briefing salvo"); onSaved(); },
    onError: (e) => toast.error(errorMessage(e, "Falha ao salvar")),
  });

  if (q.isLoading) return <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div>;

  const show = b && !editing;
  return (
    <>
      <DialogHeader><DialogTitle>Briefing — {q.data?.data.lead.name}</DialogTitle></DialogHeader>
      {show ? (
        <div className="space-y-2 text-sm">
          <Row k="Endereço" v={b!.address} />
          <Row k="Investimento" v={b!.investmentText ?? (b!.investmentEstimate ? formatCurrency(b!.investmentEstimate) : null)} />
          <Row k="Já tem projeto" v={b!.hasProject ? "Sim" : "Não"} />
          <Row k="Ambientes" v={b!.environments.join(", ")} />
          <Row k="Nº de pessoas" v={b!.userCount != null ? String(b!.userCount) : null} />
          <Row k="Como conheceu" v={b!.discoveryChannel} />
          <Row k="Observações" v={b!.notes} />
          <p className="pt-1 text-xs text-muted-foreground">Enviado em {new Date(b!.submittedAt).toLocaleDateString("pt-BR")} · {b!.origin === "PUBLIC" ? "formulário público" : "consultor"}</p>
          {canEdit && <DialogFooter><Button size="sm" variant="outline" onClick={() => setEditing(true)}>Editar</Button></DialogFooter>}
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Endereço"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Investimento"><Input value={f.investmentText} onChange={(e) => setF({ ...f, investmentText: e.target.value })} placeholder="R$ 45.000" /></Field>
            <Field label="Nº de pessoas"><Input type="number" value={f.userCount} onChange={(e) => setF({ ...f, userCount: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.hasProject} onChange={(e) => setF({ ...f, hasProject: e.target.checked })} /> Já tem projeto de arquiteto</label>
          <Field label="Ambientes">
            <div className="grid grid-cols-2 gap-1.5">
              {ENV_LIST.map((e) => (
                <label key={e} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={f.environments.includes(e)} onChange={() => setF({ ...f, environments: f.environments.includes(e) ? f.environments.filter((x) => x !== e) : [...f.environments, e] })} />
                  {e}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Como conheceu">
            <Select value={f.discoveryChannel || "NONE"} onValueChange={(v) => setF({ ...f, discoveryChannel: v === "NONE" ? "" : v })}>
              <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent><SelectItem value="NONE">—</SelectItem>{CHANNELS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Observações"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <DialogFooter>
            {b && <Button variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>}
            <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
          </DialogFooter>
        </div>
      )}
    </>
  );
}

type BriefingData = { address: string | null; investmentEstimate: number | null; investmentText: string | null; hasProject: boolean; environments: string[]; userCount: number | null; discoveryChannel: string | null; notes: string | null; origin: "PUBLIC" | "CONSULTANT"; submittedAt: string };
type BriefingForm = { address: string; investmentText: string; hasProject: boolean; environments: string[]; userCount: string; discoveryChannel: string; notes: string };

function useMemoInit(b: BriefingData | null, setF: (f: BriefingForm) => void, setEditing: (v: boolean) => void) {
  const key = b ? b.submittedAt : "new";
  useEffect(() => {
    if (b) setF({ address: b.address ?? "", investmentText: b.investmentText ?? "", hasProject: b.hasProject, environments: b.environments, userCount: b.userCount != null ? String(b.userCount) : "", discoveryChannel: b.discoveryChannel ?? "", notes: b.notes ?? "" });
    else setEditing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

function Row({ k, v }: { k: string; v: string | null }) {
  return <div className="flex gap-2"><span className="w-32 shrink-0 text-muted-foreground">{k}</span><span className="font-medium">{v || "—"}</span></div>;
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className={`space-y-2 ${className}`}><Label>{label}</Label>{children}</div>;
}

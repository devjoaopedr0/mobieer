import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Copy, FileDown, Plus, Send, Settings2, ShieldAlert, Trash2, UserRound, XCircle } from "lucide-react";
import { toast } from "sonner";
import { apiDelete, apiDownload, apiGet, apiPatch, apiPost, apiPut } from "@/services/api";
import { errorMessage } from "@/lib/errors";
import { QuoteContractButton } from "@/components/quote-contract";
import { FinanceList, RepaymentButton } from "@/components/quote-repayment";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import { PaymentPartsEditor, emptyPart, partsFromSaved, partsPayload, type PartForm, type PaymentPart } from "@/components/payment-parts";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageSkeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

// ------------------------------------------------------------------ tipos

type PaymentMethod = "AVISTA" | "PIX" | "BOLETO" | "CARTAO" | "FINANCEIRA" | "PIX_BOLETO" | "PIX_CARTAO" | "PIX_FINANCEIRA";
/** como o saldo é pago: "PIX_BOLETO" → "BOLETO" */
const settlementOf = (m: PaymentMethod) => (m.startsWith("PIX_") ? m.slice(4) : m) as "AVISTA" | "PIX" | "BOLETO" | "CARTAO" | "FINANCEIRA";
type DiscountMode = "VALOR" | "PERCENTUAL" | "TOTAL";
type FinancingPlan = { id: string; name: string; method: "CARTAO" | "FINANCEIRA"; installments: number; feePercent: number; requiresDownPayment: boolean };
type CommissionRole = { role: string; label: string; defaultPercent: number };
type QuoteDocumentConfig = { supplier: string; line: string; deliveryDays: number; deliveryText: string; mandatoryNote: string; notes: string[] };
/** itens especiais: palavras que os sugerem pelo nome do ambiente e se o preço leva o % de comissão */
type SpecialItemsConfig = { keywords: string[]; commissionInPrice: boolean };
type PricingConfig = { defaultMarkup: number; defaultFreightPercent?: number; defaultTaxPercent?: number; defaultErrorMarginPercent?: number; defaultLaborPercent?: number; minScore: number; validityDays: number; commissionRoles: CommissionRole[]; financingPlans: FinancingPlan[]; document: QuoteDocumentConfig; specialItems?: SpecialItemsConfig };
/** motivo de o cliente não querer: o mesmo das oportunidades perdidas */
const LOST_REASONS = [
  ["PRECO", "Preço"], ["PRAZO", "Prazo"], ["CONCORRENCIA", "Concorrência"], ["SEM_RESPOSTA", "Sem resposta"],
  ["DESISTIU", "Desistiu"], ["ESCOPO", "Escopo"], ["OUTRO", "Outro"],
] as const;

type Approval = "NOT_REQUIRED" | "PENDING" | "APPROVED" | "REJECTED";
type QuoteStatus = "DRAFT" | "SENT" | "VIEWED" | "NEGOTIATION" | "APPROVED" | "REJECTED" | "EXPIRED" | "CANCELLED";

type Quote = {
  id: string;
  number: string;
  version: number;
  status: QuoteStatus;
  issuedAt: string;
  /** última modificação: a lista vem ordenada por ela */
  updatedAt?: string;
  validUntil: string | null;
  notes: string | null;
  paymentTerms: string | null;
  deliveryText?: string | null;
  deliveryDays?: number | null;
  client: { id: string; name: string };
  opportunity: { id: string; title: string } | null;
  project: { id: string; code: string; name: string } | null;
  seller: { id: string; name: string };
  items: { id: string; room: string | null; description: string; quantity: number; unitCost: number; unitPrice: number; total: number; errorMarginPercent?: number | null; laborPercent?: number | null; special?: boolean; included?: boolean; corpo?: string | null; porta?: string | null; puxador?: string | null; complemento?: string | null; modelo?: string | null }[];
  commissions: { userId: string | null; referrerId?: string | null; name: string; role: string; percent: number; amount: number }[];
  /** o que paga comissão: o total sem os itens especiais */
  commissionBase?: number;
  referrer?: { id: string; name: string } | null;
  costTotal: number;
  errorMarginTotal?: number;
  laborTotal?: number;
  markup: number;
  subtotal: number;
  discount: number;
  discountPercent?: number | null;
  targetTotal?: number | null;
  total: number;
  freight: number;
  freightExtra?: number;
  freightPercent?: number;
  taxPercent?: number;
  taxAmount?: number;
  otherCosts: number;
  payment: { method: PaymentMethod; planId: string | null; planName: string | null; installments: number; downPayment: number; feePercent: number; financingFee: number; parts?: PaymentPart[] | null; paidBefore?: number };
  result: number;
  marginPercent: number | null;
  score: number | null;
  approval: { status: Approval; decidedBy: { name: string } | null; decidedAt: string | null; note: string | null };
  finance?: FinanceEntry[];
  kind?: "PADRAO" | "ADENDO";
  parentId?: string | null;
  competenceDate?: string | null;
  cancelReason?: string | null;
  lostReasonCode?: string | null;
  lostReason?: string | null;
  futureSale?: boolean;
  futureReleaseDate?: string | null;
  outOfState?: boolean;
};
type FinanceEntry = { id: string; type: "RECEITA" | "DESPESA"; category: string; amount: number; dueDate: string; status: string; description: string | null };
type PlannedEntry = { type: "RECEITA" | "DESPESA"; category: string; amount: number; dueDay: string; description: string; follows?: number; commission?: number };
type CommissionPayload = { userId: string | null; referrerId: string | null; name: string; role: string; percent: number };
type FinanceAdjust = { adjustments: { index: number; dueDay?: string; amount?: number }[]; rows: number; commissions?: CommissionPayload[] };
// vencimento é data de calendário (meia-noite UTC): mostra o dia sem converter fuso
const dayBR = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

type Calc = {
  items: { total: number; unitPrice: number; special?: boolean }[];
  costTotal: number;
  errorMarginTotal?: number;
  laborTotal?: number;
  commissionPercent: number;
  subtotal: number;
  discount: number;
  /** desconto efetivo em % do preço de venda */
  discountRate?: number;
  total: number;
  freight: number;
  freightPercent?: number;
  taxPercent?: number;
  taxAmount?: number;
  otherCosts: number;
  commissions: { name: string; percent: number; amount: number }[];
  commissionTotal: number;
  /** total sem os itens especiais (base da comissão) e a parte dos especiais */
  commissionBase?: number;
  specialTotal?: number;
  payment: { method: PaymentMethod; planName: string | null; downPayment: number; financed: number; installments: number; installmentValue: number; feePercent: number; financingFee: number; parts?: PaymentPart[] | null; unassigned?: number };
  netRevenue: number;
  result: number;
  marginPercent: number | null;
  score: number | null;
  minScore: number;
  needsApproval: boolean;
};

const STATUS_LABEL: Record<QuoteStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviado",
  VIEWED: "Visto",
  NEGOTIATION: "Em negociação",
  APPROVED: "Aceito pelo cliente",
  REJECTED: "Recusado",
  EXPIRED: "Vencido",
  CANCELLED: "Cancelado",
};
const METHOD_LABEL: Record<PaymentMethod, string> = { AVISTA: "À vista", PIX: "PIX", BOLETO: "Boleto parcelado", CARTAO: "Cartão de crédito", FINANCEIRA: "Financeira", PIX_BOLETO: "Entrada no PIX + boleto", PIX_CARTAO: "Entrada no PIX + cartão", PIX_FINANCEIRA: "Entrada no PIX + financeira" };
const EDITABLE: QuoteStatus[] = ["DRAFT", "NEGOTIATION"];

const pts = (n: number | null | undefined) => (n == null ? "—" : n.toFixed(2).replace(".", ","));
const num = (s: string) => {
  const v = Number(String(s).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(v) ? v : 0;
};
// campo numérico em pt-BR: aceita "1.234,56" e "1234.56"
const toField = (n: number | null | undefined) => (n == null || n === 0 ? "" : String(n).replace(".", ","));
const parse = (s: string) => {
  const t = s.trim();
  if (!t) return 0;
  return t.includes(",") ? num(t) : Number(t) || 0;
};

function ApprovalBadge({ status }: { status: Approval }) {
  if (status === "PENDING") return <Badge variant="warning">aguarda liberação</Badge>;
  if (status === "APPROVED") return <Badge variant="success">liberado</Badge>;
  if (status === "REJECTED") return <Badge variant="danger">liberação recusada</Badge>;
  return null;
}

// ------------------------------------------------------------------ lista (aba do comercial)

export function QuotesTab() {
  const { can } = useAuth();
  const [pendingOnly, setPendingOnly] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [minScoreOpen, setMinScoreOpen] = useState(false);
  const q = useQuery({
    queryKey: ["quotes", pendingOnly],
    queryFn: () => apiGet<{ data: Quote[] }>("/commercial/quotes", pendingOnly ? { approval: "PENDING" } : undefined),
  });
  const rows = q.data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {can("commercial.quotes.manage") && (
          <Button size="sm" asChild>
            <Link to="/comercial/orcamentos/novo"><Plus className="mr-1 h-4 w-4" /> Novo orçamento</Link>
          </Button>
        )}
        <Button size="sm" variant={pendingOnly ? "default" : "outline"} onClick={() => setPendingOnly((v) => !v)}>
          <ShieldAlert className="mr-1 h-4 w-4" /> Aguardando liberação
        </Button>
        {can("commercial.quotes.approve") && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setMinScoreOpen(true)}>
            <ShieldAlert className="mr-1 h-4 w-4" /> Pontuação mínima
          </Button>
        )}
        {can("commercial.manage") && (
          <Button size="sm" variant="outline" className={can("commercial.quotes.approve") ? "" : "ml-auto"} onClick={() => setConfigOpen(true)}>
            <Settings2 className="mr-1 h-4 w-4" /> Configurar preços
          </Button>
        )}
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          {q.isLoading ? (
            <p className="p-6 text-sm text-muted-foreground">Carregando…</p>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{pendingOnly ? "Nenhum orçamento aguardando liberação." : "Nenhum orçamento ainda."}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Orçamento</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Pontuação</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>Vendedor</TableHead>
                  <TableHead>Emitido</TableHead>
                  <TableHead>Modificado ↓</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link to={`/comercial/orcamentos/${r.id}`} className="font-medium hover:underline">
                        {r.number}{r.version > 1 ? ` v${r.version}` : ""}
                      </Link>
                      {r.kind === "ADENDO" && <Badge variant="muted" className="ml-2">adendo</Badge>}
                      {r.futureSale && <Badge variant="warning" className="ml-2">venda futura{r.futureReleaseDate ? ` · ${dayBR(r.futureReleaseDate)}` : ""}</Badge>}
                    </TableCell>
                    <TableCell>{r.client.name}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.total)}</TableCell>
                    <TableCell className="text-right">{pts(r.score)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="secondary">{STATUS_LABEL[r.status]}</Badge>
                        <ApprovalBadge status={r.approval.status} />
                      </div>
                    </TableCell>
                    <TableCell>{r.seller.name}</TableCell>
                    <TableCell>{formatDate(r.issuedAt)}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{r.updatedAt ? new Date(r.updatedAt).toLocaleString("pt-BR", { timeZone: "America/Fortaleza", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {configOpen && <PricingConfigDialog onClose={() => setConfigOpen(false)} />}
      {minScoreOpen && <MinScoreDialog onClose={() => setMinScoreOpen(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ editor

/** special: item especial (fora da comissão); null = o sistema sugere pelo nome do ambiente */
type ItemForm = { room: string; description: string; quantity: string; unitCost: string; errorMarginPercent: string; laborPercent: string; special: boolean | null; /** sai no orçamento (desmarcado: guardado, fora do total e do PDF) */ included: boolean; corpo: string; porta: string; puxador: string; complemento: string; modelo: string };
/** Acabamentos do ambiente: saem na segunda tabela do orçamento da loja. */
const FINISHES = [
  ["corpo", "Caixaria", "MDF 15mm Branco TX"],
  ["porta", "Porta", "MDF 15mm Areia"],
  ["puxador", "Puxador", "Cava usinado"],
  ["complemento", "Complemento", ""],
  ["modelo", "Modelo", ""],
] as const;
type CommissionForm = { userId: string; referrerId?: string; name: string; role: string; percent: string };
type Referrer = { id: string; name: string; kind: string; defaultRtPercent: number };
const RT_ROLE = "INDICADOR";
type Form = {
  clientId: string;
  opportunityId: string;
  projectId: string;
  referrerId: string;
  items: ItemForm[];
  markup: string;
  commissions: CommissionForm[];
  discount: string;
  /** como o desconto é informado: em R$, em % ou pelo valor final combinado com o cliente */
  discountMode: DiscountMode;
  freight: string;
  /** valor de referência: frete e imposto em %, entram no preço como a comissão */
  freightPercent: string;
  taxPercent: string;
  otherCosts: string;
  method: PaymentMethod;
  planId: string;
  installments: string;
  downPayment: string;
  feePercent: string;
  paymentTerms: string;
  deliveryText: string;
  deliveryDays: string;
  validUntil: string;
  notes: string;
  futureSale: boolean;
  futureReleaseDate: string;
  /** obra fora do estado (só a marcação, por enquanto) */
  outOfState: boolean;
  /** pagamento em mais de uma forma (PIX + cartão + boleto…) */
  splitPayment: boolean;
  parts: PartForm[];
};

const emptyItem = (): ItemForm => ({ room: "", description: "", quantity: "1", unitCost: "", errorMarginPercent: "", laborPercent: "", special: null, included: true, corpo: "", porta: "", puxador: "", complemento: "", modelo: "" });

function fromQuote(q: Quote): Form {
  return {
    clientId: q.client.id,
    opportunityId: q.opportunity?.id ?? "",
    projectId: q.project?.id ?? "",
    referrerId: q.referrer?.id ?? "",
    items: q.items.map((i) => ({ room: i.room ?? "", description: i.description, quantity: String(i.quantity).replace(".", ","), unitCost: toField(i.unitCost), errorMarginPercent: toField(i.errorMarginPercent), laborPercent: toField(i.laborPercent), special: i.special ?? false, included: i.included ?? true, corpo: i.corpo ?? "", porta: i.porta ?? "", puxador: i.puxador ?? "", complemento: i.complemento ?? "", modelo: i.modelo ?? "" })),
    markup: String(q.markup).replace(".", ","),
    commissions: q.commissions.map((c) => ({ userId: c.userId ?? "", referrerId: c.referrerId ?? "", name: c.name, role: c.role, percent: toField(c.percent) })),
    // reabre no mesmo modo em que foi salvo
    discount: q.targetTotal ? toField(q.targetTotal) : q.discountPercent ? String(q.discountPercent).replace(".", ",") : toField(q.discount),
    discountMode: q.targetTotal ? "TOTAL" : q.discountPercent ? "PERCENTUAL" : "VALOR",
    freight: toField(q.freightExtra ?? q.freight),
    freightPercent: toField(q.freightPercent ?? 0),
    taxPercent: toField(q.taxPercent ?? 0),
    otherCosts: toField(q.otherCosts),
    method: q.payment.method,
    planId: q.payment.planId ?? "",
    installments: String(q.payment.installments),
    downPayment: toField(q.payment.downPayment),
    feePercent: toField(q.payment.feePercent),
    paymentTerms: q.paymentTerms ?? "",
    deliveryText: q.deliveryText ?? "",
    deliveryDays: q.deliveryDays ? String(q.deliveryDays) : "",
    validUntil: q.validUntil ? q.validUntil.slice(0, 10) : "",
    notes: q.notes ?? "",
    futureSale: Boolean(q.futureSale),
    outOfState: Boolean(q.outOfState),
    futureReleaseDate: q.futureReleaseDate ? q.futureReleaseDate.slice(0, 10) : "",
    splitPayment: !!q.payment.parts?.length,
    parts: partsFromSaved(q.payment.parts),
  };
}

/** Ambientes que ficaram de fora do orçamento (desmarcados). */
const leftOut = (q: Quote) => q.items.filter((i) => i.included === false);

/**
 * Adendo com os ambientes que o cliente não fechou: aproveita cadastro, custos,
 * acabamentos e comissões. Desconto, pagamento e valores em R$ eram da primeira
 * venda e começam em branco.
 */
function fromLeftOut(q: Quote): Form {
  return {
    ...fromQuote({ ...q, items: leftOut(q).map((i) => ({ ...i, included: true })) }),
    discount: "",
    discountMode: "VALOR",
    freight: "",
    otherCosts: "",
    method: "AVISTA",
    planId: "",
    installments: "1",
    downPayment: "",
    feePercent: "",
    paymentTerms: "",
    validUntil: "",
    futureSale: false,
    futureReleaseDate: "",
    outOfState: false,
    splitPayment: false,
    parts: [],
  };
}

/** Linha em branco (sem nome, descrição e custo) não é salva. */
const isFilledItem = (i: ItemForm) => !!i.room.trim() || !!i.description.trim() || parse(i.unitCost) > 0;

const itemPayload = (i: ItemForm) => ({ room: i.room.trim() || null, description: i.description.trim() || i.room.trim() || "Item", quantity: parse(i.quantity) || 1, unitCost: parse(i.unitCost), errorMarginPercent: parse(i.errorMarginPercent) || null, laborPercent: parse(i.laborPercent) || null, special: i.special, included: i.included, corpo: i.corpo.trim() || null, porta: i.porta.trim() || null, puxador: i.puxador.trim() || null, complemento: i.complemento.trim() || null, modelo: i.modelo.trim() || null });

/** Margem de erro é uma só para o projeto: vale a primeira preenchida, aplicada a todos os ambientes. */
const projectMargin = (items: ItemForm[]) => items.find((i) => i.errorMarginPercent.trim())?.errorMarginPercent ?? "";
const withProjectMargin = (items: ItemForm[]) => { const m = projectMargin(items); return items.map((i) => ({ ...i, errorMarginPercent: m })); };

function toPayload(f: Form, roleLabel: (role: string) => string, addendumOf?: string | null) {
  return {
    addendumOf: addendumOf || null,
    clientId: f.clientId,
    opportunityId: f.opportunityId || null,
    projectId: f.projectId || null,
    referrerId: f.referrerId || null,
    items: withProjectMargin(f.items).filter(isFilledItem).map(itemPayload),
    markup: parse(f.markup),
    // percentual sem pessoa escolhida ainda conta no preço, com o nome do papel
    commissions: f.commissions.filter((c) => parse(c.percent) > 0).map((c) => ({ userId: c.userId || null, referrerId: c.referrerId || null, name: c.name.trim() || roleLabel(c.role), role: c.role, percent: parse(c.percent) })),
    discount: f.discountMode === "VALOR" ? parse(f.discount) : 0,
    discountPercent: f.discountMode === "PERCENTUAL" ? parse(f.discount) || null : null,
    targetTotal: f.discountMode === "TOTAL" ? parse(f.discount) || null : null,
    freight: parse(f.freight),
    freightPercent: parse(f.freightPercent),
    taxPercent: parse(f.taxPercent),
    otherCosts: parse(f.otherCosts),
    payment: {
      method: f.method,
      planId: f.planId || null,
      installments: parse(f.installments) || 1,
      downPayment: parse(f.downPayment),
      feePercent: parse(f.feePercent),
      parts: f.splitPayment && f.parts.length ? partsPayload(f.parts) : null,
    },
    paymentTerms: f.paymentTerms || null,
    deliveryText: f.deliveryText.trim() || null,
    deliveryDays: parse(f.deliveryDays) > 0 ? Math.round(parse(f.deliveryDays)) : null,
    // meio-dia: a data não escorrega de dia por causa do fuso
    validUntil: f.validUntil ? `${f.validUntil}T15:00:00.000Z` : null,
    notes: f.notes || null,
    futureSale: f.futureSale,
    futureReleaseDate: f.futureSale && f.futureReleaseDate ? `${f.futureReleaseDate}T12:00:00.000Z` : null,
    outOfState: f.outOfState,
  };
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** /comercial/orcamentos/:id — `novo` cria; aceita ?clientId=&opportunityId= vindos do funil. */
export function QuoteEditorPage() {
  const { id = "novo" } = useParams();
  const isNew = id === "novo";
  const q = useQuery({ queryKey: ["quote", id], queryFn: () => apiGet<{ data: Quote }>(`/commercial/quotes/${id}`), enabled: !isNew });
  const config = useQuery({ queryKey: ["quotes", "config"], queryFn: () => apiGet<{ data: PricingConfig }>("/commercial/quotes/config") });
  // ?addendumOf=&restantes=1: o adendo já vem com os ambientes que ficaram de fora do contrato
  const [params] = useSearchParams();
  const sourceId = isNew && params.get("restantes") === "1" ? params.get("addendumOf") : null;
  const source = useQuery({ queryKey: ["quote", sourceId], queryFn: () => apiGet<{ data: Quote }>(`/commercial/quotes/${sourceId}`), enabled: !!sourceId });

  if ((!isNew && q.isLoading) || config.isLoading || (sourceId && source.isLoading)) return <PageSkeleton />;
  if (!config.data) return <p className="py-10 text-center text-sm text-destructive">{errorMessage(config.error, "Falha ao carregar a configuração de preços")}</p>;
  if (!isNew && !q.data) return <p className="py-10 text-center text-sm text-destructive">{errorMessage(q.error, "Orçamento não encontrado")}</p>;
  if (sourceId && !source.data) return <p className="py-10 text-center text-sm text-destructive">{errorMessage(source.error, "Orçamento do contrato não encontrado")}</p>;
  const from = sourceId && source.data && leftOut(source.data.data).length ? source.data.data : null;
  return <QuoteEditor key={q.data?.data.id ?? (from ? `novo-${from.id}` : "novo")} quote={q.data?.data ?? null} source={from} config={config.data.data} />;
}

function QuoteEditor({ quote, source, config }: { quote: Quote | null; source: Quote | null; config: PricingConfig }) {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editable = !quote || EDITABLE.includes(quote.status);
  const canEdit = editable && can("commercial.quotes.manage");
  // orçamento enviado ou contrato aceito: só o quadro de comissões se acerta (o preço fica)
  const canFixCommissions = !!quote && ["SENT", "VIEWED", "APPROVED"].includes(quote.status) && can("commercial.manage");
  const [fixingCommissions, setFixingCommissions] = useState(false);
  const editCommissions = canEdit || fixingCommissions;

  const [form, setForm] = useState<Form>(() =>
    quote
      ? fromQuote(quote)
      : source
      ? fromLeftOut(source)
      : {
          clientId: params.get("clientId") ?? "",
          opportunityId: params.get("opportunityId") ?? "",
          projectId: "",
          referrerId: "",
          items: [emptyItem()],
          markup: String(config.defaultMarkup).replace(".", ","),
          commissions: config.commissionRoles
            .filter((r) => r.defaultPercent > 0)
            .map((r) => ({ userId: r.role === "VENDEDOR" ? user?.id ?? "" : "", name: r.role === "VENDEDOR" ? user?.name ?? "" : "", role: r.role, percent: toField(r.defaultPercent) })),
          discount: "",
          discountMode: "VALOR",
          freight: "",
          freightPercent: toField(config.defaultFreightPercent ?? 2),
          taxPercent: toField(config.defaultTaxPercent ?? 6),
          otherCosts: "",
          method: "AVISTA",
          planId: "",
          installments: "1",
          downPayment: "",
          feePercent: "",
          paymentTerms: "",
          deliveryText: "",
          deliveryDays: "",
          validUntil: "",
          notes: "",
          futureSale: false,
          futureReleaseDate: "",
          splitPayment: false,
          outOfState: false,
          parts: [],
        }
  );
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const clients = useQuery({ queryKey: ["business-clients", "picklist"], queryFn: () => apiGet<{ data: { id: string; name: string; seller?: { id: string; name: string } | null }[] }>("/business/clients") });
  // projetista do cadastro do cliente entra na linha de comissão "Projetista" (dá para trocar)
  const autoDesigner = useRef<string | null>(null);
  const withDesigner = (commissions: Form["commissions"], clientId: string) => {
    const seller = (clients.data?.data ?? []).find((c) => c.id === clientId)?.seller ?? null;
    return commissions.map((c) => {
      if (c.role !== "PROJETISTA" || (c.userId && c.userId !== autoDesigner.current)) return c;
      autoDesigner.current = seller?.id ?? null;
      return seller ? { ...c, userId: seller.id, name: seller.name } : { ...c, userId: "", name: "" };
    });
  };
  // orçamento novo vindo do funil (?clientId=): preenche quando a lista de clientes chega
  const designerFilled = useRef(false);
  useEffect(() => {
    if (quote || designerFilled.current || !form.clientId || !clients.data) return;
    designerFilled.current = true;
    setForm((f) => ({ ...f, commissions: withDesigner(f.commissions, f.clientId) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients.data, form.clientId, quote]);
  const people = useQuery({ queryKey: ["kanban-people"], queryFn: () => apiGet<{ data: { id: string; name: string }[] }>("/organization/people") });
  const referrers = useQuery({ queryKey: ["referrers"], queryFn: () => apiGet<{ data: Referrer[] }>("/referrers") });
  /** Escolher o indicador cria/atualiza a linha de reserva técnica nas comissões. */
  const pickReferrer = (id: string) => {
    const r = (referrers.data?.data ?? []).find((x) => x.id === id);
    setForm((f) => {
      const others = f.commissions.filter((c) => c.role !== RT_ROLE);
      if (!r) return { ...f, referrerId: "", commissions: others };
      const cur = f.commissions.find((c) => c.role === RT_ROLE);
      return { ...f, referrerId: r.id, commissions: [...others, { userId: "", referrerId: r.id, name: r.name, role: RT_ROLE, percent: cur?.percent || toField(r.defaultRtPercent) }] };
    });
  };
  const opps = useQuery({
    queryKey: ["commercial", "opportunities", "client", form.clientId],
    queryFn: () => apiGet<{ data: { id: string; title: string }[] }>("/commercial/opportunities", { clientId: form.clientId, closed: "1" }),
    enabled: Boolean(form.clientId),
  });
  const projects = useQuery({
    queryKey: ["business-projects", "client", form.clientId],
    queryFn: () => apiGet<{ data: { id: string; code: string; name: string }[] }>("/business/projects", { clientId: form.clientId }),
    enabled: Boolean(form.clientId),
  });

  // cálculo ao vivo pelo backend (a regra fica num lugar só)
  const payload = useMemo(
    () => toPayload(form, (role) => config.commissionRoles.find((r) => r.role === role)?.label ?? role, quote ? null : params.get("addendumOf")),
    [form, config.commissionRoles, quote, params]
  );
  // o cálculo leva todas as linhas da tela, até as em branco: o valor de cada ambiente é lido pela posição
  const calcItems = useMemo(() => withProjectMargin(form.items).map(itemPayload), [form.items]);
  const calcBody = useDebounced(
    { items: calcItems, markup: payload.markup, commissions: payload.commissions, discount: payload.discount, discountPercent: payload.discountPercent, targetTotal: payload.targetTotal, freight: payload.freight, freightPercent: payload.freightPercent, taxPercent: payload.taxPercent, otherCosts: payload.otherCosts, payment: payload.payment },
    350
  );
  const preview = useQuery({
    queryKey: ["quote-preview", calcBody],
    queryFn: () => apiPost<{ data: Calc }>("/commercial/quotes/preview", calcBody),
    enabled: canEdit && payload.items.length > 0 && calcBody.markup > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const calc: Calc | null = canEdit ? preview.data?.data ?? null : null;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["quotes"] });
    qc.invalidateQueries({ queryKey: ["quote"] });
  };
  const save = useMutation({
    mutationFn: () => {
      if (!form.clientId) throw new Error("Escolha o cliente");
      if (!payload.items.length) throw new Error("Inclua pelo menos um ambiente");
      return quote ? apiPut<{ data: Quote; message: string }>(`/commercial/quotes/${quote.id}`, payload) : apiPost<{ data: Quote; message: string }>("/commercial/quotes", payload);
    },
    onSuccess: (r) => {
      toast.success(r.message);
      invalidate();
      if (!quote) navigate(`/comercial/orcamentos/${r.data.id}`, { replace: true });
    },
    onError: (e) => toast.error(errorMessage(e, "Falha ao salvar o orçamento")),
  });
  const saveCommissions = useMutation({
    mutationFn: () => apiPut<{ data: Quote; message: string }>(`/commercial/quotes/${quote!.id}/commissions`, { commissions: payload.commissions }),
    onSuccess: (r) => {
      toast.success(r.message);
      setFixingCommissions(false);
      setForm((f) => ({ ...f, commissions: fromQuote(r.data).commissions }));
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e, "Falha ao acertar as comissões")),
  });
  const cancelCommissions = () => {
    setFixingCommissions(false);
    if (quote) setForm((f) => ({ ...f, commissions: fromQuote(quote).commissions }));
  };
  // valor de cada comissão sobre o preço final sem os itens especiais (o do cálculo ao vivo ou o já gravado)
  const commissionBase = calc?.commissionBase ?? calc?.total ?? quote?.commissionBase ?? quote?.total ?? 0;
  const specialTotal = calc ? calc.specialTotal ?? 0 : quote ? Math.max(0, Math.round((quote.total - (quote.commissionBase ?? quote.total)) * 100) / 100) : 0;

  const plans =config.financingPlans.filter((p) => p.method === form.method);
  const pickMethod = (m: PaymentMethod) => setForm((f) => ({ ...f, method: m, planId: "", installments: m === "AVISTA" || m === "PIX" ? "1" : f.installments }));
  const settle = settlementOf(form.method);

  const title = quote ? `Orçamento ${quote.number}${quote.version > 1 ? ` v${quote.version}` : ""}` : "Novo orçamento";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="outline" size="sm" asChild>
          <Link to="/comercial?aba=orcamentos"><ArrowLeft className="mr-1 h-4 w-4" /> Orçamentos</Link>
        </Button>
        <div className="flex-1">
          <PageHeader title={title} description="Custo de cada ambiente (peças e mão de obra), acabamentos, mark-up e comissões. Custo, comissões e resultado não saem no PDF do cliente." />
        </div>
      </div>

      {!quote && params.get("addendumOf") && (
        <p className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
          {source
            ? `Adendo do ${source.number} com os ambientes que ficaram de fora. Desmarque os que o cliente não quer agora e confira custos, desconto e pagamento. Se algum já entrou em outro adendo, remova daqui.`
            : "Adendo de contrato: inclua só o que foi acrescentado."}{" "}
          Ao ser aceito, lança no financeiro apenas o valor do adendo.
        </p>
      )}
      {quote?.status === "REJECTED" && quote.lostReasonCode && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">Cliente não quis: {LOST_REASONS.find(([v]) => v === quote.lostReasonCode)?.[1] ?? quote.lostReasonCode}{quote.lostReason ? ` — ${quote.lostReason}` : ""}</p>
      )}
      {quote?.status === "CANCELLED" && quote.cancelReason && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">Cancelado: {quote.cancelReason}</p>
      )}
      {quote && (
        <div className="flex flex-wrap items-center gap-2">
          {quote.kind === "ADENDO" && <Badge variant="muted">Adendo</Badge>}
          <Badge variant="secondary">{STATUS_LABEL[quote.status]}</Badge>
          {quote.status === "APPROVED" && quote.competenceDate && (
            <span className="text-xs text-muted-foreground">competência {dayBR(quote.competenceDate)}</span>
          )}
          <ApprovalBadge status={quote.approval.status} />
          {quote.approval.decidedBy && (
            <span className="text-xs text-muted-foreground">
              por {quote.approval.decidedBy.name} em {formatDate(quote.approval.decidedAt)}{quote.approval.note ? ` — ${quote.approval.note}` : ""}
            </span>
          )}
          {!editable && <span className="text-xs text-muted-foreground">Enviado ou fechado: para mudar, crie uma nova versão.</span>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="py-3"><CardTitle className="text-base">Cliente</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-4">
              <Field label="Cliente">
                <Select disabled={!canEdit} value={form.clientId || "NONE"} onValueChange={(v) => setForm((f) => ({ ...f, clientId: v === "NONE" ? "" : v, opportunityId: "", projectId: "", commissions: quote ? f.commissions : withDesigner(f.commissions, v === "NONE" ? "" : v) }))}>
                  <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Selecione</SelectItem>
                    {(clients.data?.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Oportunidade">
                <Select disabled={!canEdit || !form.clientId} value={form.opportunityId || "NONE"} onValueChange={(v) => set("opportunityId", v === "NONE" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Nenhuma</SelectItem>
                    {(opps.data?.data ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Projeto">
                <Select disabled={!canEdit || !form.clientId} value={form.projectId || "NONE"} onValueChange={(v) => set("projectId", v === "NONE" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Nenhum</SelectItem>
                    {(projects.data?.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.code} — {p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Indicador (arquiteto/parceiro)">
                <Select disabled={!canEdit} value={form.referrerId || "NONE"} onValueChange={(v) => pickReferrer(v === "NONE" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Sem indicador</SelectItem>
                    {(referrers.data?.data ?? []).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <CardTitle className="text-base">Ambientes e custos</CardTitle>
                <p className="text-xs text-muted-foreground">
                  {form.items.filter((x) => x.included).length} de {form.items.length} {form.items.length === 1 ? "ambiente sai" : "ambientes saem"} no orçamento. Desmarque o que não deve sair no PDF — fica guardado aqui, sem apagar.
                </p>
              </div>
              {canEdit && form.projectId && <PromobImportButton projectId={form.projectId} onPick={(items) => set("items", items)} />}
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">Lance o custo SEM mão de obra (só peças e insumos). A mão de obra e a margem de erro entram como % deste custo, antes do mark-up — em branco, valem o padrão da loja.</p>
              {form.items.map((it, i) => {
                const upd = (patch: Partial<ItemForm>) => set("items", form.items.map((x, k) => (k === i ? { ...x, ...patch } : x)));
                const lastIncluded = it.included && form.items.filter((x) => x.included).length === 1;
                return (
                  <div key={i} className={cn("space-y-2 rounded-lg border border-border p-3", !it.included && "border-dashed bg-muted/40")}>
                    <label className={cn("flex w-fit items-center gap-2 text-sm font-medium", !it.included && "text-muted-foreground")} title={lastIncluded ? "Pelo menos um ambiente precisa sair no orçamento" : undefined}>
                      <input type="checkbox" disabled={!canEdit || lastIncluded} checked={it.included} onChange={(e) => upd({ included: e.target.checked })} />
                      {it.included ? "Sai no orçamento" : "Fora do orçamento — não sai no PDF nem conta no total"}
                    </label>
                    <div className={cn("grid grid-cols-2 gap-2 md:grid-cols-[1.6fr_70px_130px_100px_120px_32px] md:items-end", !it.included && "opacity-60")}>
                      <Field label="Ambiente"><Input disabled={!canEdit} placeholder="Cozinha" value={it.room} onChange={(e) => upd({ room: e.target.value })} /></Field>
                      <Field label="Qtd"><Input disabled={!canEdit} inputMode="decimal" value={it.quantity} onChange={(e) => upd({ quantity: e.target.value })} /></Field>
                      <Field label="Custo unitário"><Input disabled={!canEdit} inputMode="decimal" placeholder="0,00" value={it.unitCost} onChange={(e) => upd({ unitCost: e.target.value })} /></Field>
                      <Field label="Mão de obra %"><Input disabled={!canEdit} inputMode="decimal" placeholder="0" value={it.laborPercent} onChange={(e) => upd({ laborPercent: e.target.value })} /></Field>
                      <div className="pb-2 text-right">
                        <p className="text-xs text-muted-foreground">Venda</p>
                        <p className={cn("text-sm font-medium", !it.included && "text-muted-foreground line-through")}>{formatCurrency(calc?.items[i]?.total ?? quote?.items[i]?.total ?? 0)}</p>
                      </div>
                      {canEdit ? (
                        <Button variant="ghost" size="icon" aria-label="Remover ambiente" disabled={form.items.length === 1} onClick={() => set("items", form.items.filter((_, k) => k !== i))}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : <span />}
                    </div>
                    <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground" title="Metalon, vidro, espelho, laca, iluminação: entra no preço e no contrato, mas não na base da comissão">
                      <input type="checkbox" disabled={!canEdit} checked={it.special ?? calc?.items[i]?.special ?? false} onChange={(e) => upd({ special: e.target.checked })} />
                      Item especial (metalon, vidro…) — fora da comissão
                      {it.special === null && calc?.items[i]?.special && <span className="text-primary">· sugerido pelo nome</span>}
                    </label>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                      {FINISHES.map(([key, label, hint]) => (
                        <Field key={key} label={label}><Input disabled={!canEdit} placeholder={hint} value={it[key]} onChange={(e) => upd({ [key]: e.target.value } as Partial<ItemForm>)} /></Field>
                      ))}
                    </div>
                    <Field label="Observação do ambiente (o que será feito — sai no orçamento do cliente)">
                      <Textarea disabled={!canEdit} rows={2} maxLength={3000} placeholder="Armário alto com 4 portas de giro, 2 gavetões…" value={it.description} onChange={(e) => upd({ description: e.target.value })} />
                    </Field>
                  </div>
                );
              })}
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => set("items", [...form.items, emptyItem()])}>
                  <Plus className="mr-1 h-4 w-4" /> Ambiente
                </Button>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="py-3"><CardTitle className="text-base">Preço</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                <Field label="Mark-up (fator)"><Input disabled={!canEdit} inputMode="decimal" value={form.markup} onChange={(e) => set("markup", e.target.value)} /></Field>
                <Field label={form.discountMode === "TOTAL" ? "Valor final para o cliente (R$)" : form.discountMode === "PERCENTUAL" ? "Desconto (%)" : "Desconto (R$)"}>
                  <div className="flex gap-1.5">
                    <Input disabled={!canEdit} inputMode="decimal" placeholder={form.discountMode === "PERCENTUAL" ? "0" : "0,00"} value={form.discount} onChange={(e) => set("discount", e.target.value)} />
                    <Select
                      disabled={!canEdit}
                      value={form.discountMode}
                      onValueChange={(v) => {
                        const mode = v as DiscountMode;
                        // ao trocar o modo, o campo já vem com o equivalente do que está calculado agora
                        const cur = preview.data?.data;
                        const next = !cur ? "" : mode === "TOTAL" ? toField(cur.total) : mode === "PERCENTUAL" ? (cur.discountRate ? String(cur.discountRate).replace(".", ",") : "") : cur.discount ? toField(cur.discount) : "";
                        setForm((f) => ({ ...f, discountMode: mode, discount: next }));
                      }}
                    >
                      <SelectTrigger className="w-[104px] shrink-0"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="VALOR">em R$</SelectItem>
                        <SelectItem value="PERCENTUAL">em %</SelectItem>
                        <SelectItem value="TOTAL">fechar em</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </Field>
                <Field label="Margem de erro do projeto (%)"><Input disabled={!canEdit} inputMode="decimal" placeholder="0" value={projectMargin(form.items)} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, items: f.items.map((i) => ({ ...i, errorMarginPercent: v })) })); }} /></Field>
                <Field label="Frete (%)"><Input disabled={!canEdit} inputMode="decimal" placeholder="2" value={form.freightPercent} onChange={(e) => set("freightPercent", e.target.value)} /></Field>
                <Field label="Imposto (%)"><Input disabled={!canEdit} inputMode="decimal" placeholder="6" value={form.taxPercent} onChange={(e) => set("taxPercent", e.target.value)} /></Field>
                <Field label="Frete extra (R$)"><Input disabled={!canEdit} inputMode="decimal" placeholder="0,00" value={form.freight} onChange={(e) => set("freight", e.target.value)} /></Field>
                <Field label="Outros custos (R$)"><Input disabled={!canEdit} inputMode="decimal" placeholder="0,00" value={form.otherCosts} onChange={(e) => set("otherCosts", e.target.value)} /></Field>
                <p className="col-span-2 text-xs text-muted-foreground">O custo do ambiente é sem mão de obra: margem de erro e mão de obra entram como % antes do mark-up. Frete (%) e imposto (%) entram no preço como a comissão (valor de referência da planilha). Frete extra e outros custos em R$ saem do resultado, não entram no preço.</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 py-3">
                <CardTitle className="text-base">Comissões</CardTitle>
                {canFixCommissions && !fixingCommissions && (
                  <Button variant="outline" size="sm" onClick={() => setFixingCommissions(true)}>Acertar comissões</Button>
                )}
              </CardHeader>
              <CardContent className="space-y-2">
                {fixingCommissions && (
                  <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                    O preço do cliente não muda. {quote?.status === "APPROVED" ? "As comissões a pagar no financeiro são refeitas com os novos valores." : "Muda só o resultado da loja."}
                  </p>
                )}
                {form.commissions.length > 0 && (
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_64px_84px_32px] gap-2 text-xs text-muted-foreground">
                    <span>Pessoa</span><span>Papel</span><span>%</span><span className="text-right">Valor</span><span />
                  </div>
                )}
                {form.commissions.map((c, i) => c.role === RT_ROLE ? (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_64px_84px_32px] items-center gap-2">
                    <span className="truncate text-sm">{c.name}</span>
                    <span className="text-xs text-muted-foreground">Reserva técnica</span>
                    <Input disabled={!editCommissions} inputMode="decimal" aria-label="% RT" value={c.percent} onChange={(e) => set("commissions", form.commissions.map((x, k) => (k === i ? { ...x, percent: e.target.value } : x)))} />
                    <span className="text-right text-xs tabular-nums">{formatCurrency((commissionBase * parse(c.percent)) / 100)}</span>
                    {editCommissions ? <Button variant="ghost" size="icon" aria-label="Remover" onClick={() => (canEdit ? pickReferrer("") : set("commissions", form.commissions.filter((_, k) => k !== i)))}><Trash2 className="h-4 w-4" /></Button> : <span />}
                  </div>
                ) : (
                  <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_64px_84px_32px] items-center gap-2">
                    <Select
                      disabled={!editCommissions}
                      value={c.userId || "NONE"}
                      onValueChange={(v) => {
                        const p = (people.data?.data ?? []).find((x) => x.id === v);
                        set("commissions", form.commissions.map((x, k) => (k === i ? { ...x, userId: p?.id ?? "", name: p?.name ?? x.name } : x)));
                      }}
                    >
                      <SelectTrigger><SelectValue placeholder="Pessoa" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NONE">{c.name || "Pessoa"}</SelectItem>
                        {(people.data?.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Select disabled={!editCommissions} value={c.role} onValueChange={(v) => set("commissions", form.commissions.map((x, k) => (k === i ? { ...x, role: v } : x)))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {config.commissionRoles.map((r) => <SelectItem key={r.role} value={r.role}>{r.label}</SelectItem>)}
                        {!config.commissionRoles.some((r) => r.role === c.role) && <SelectItem value={c.role}>{c.role}</SelectItem>}
                      </SelectContent>
                    </Select>
                    <Input disabled={!editCommissions} inputMode="decimal" aria-label="%" placeholder="0,5" value={c.percent} onChange={(e) => set("commissions", form.commissions.map((x, k) => (k === i ? { ...x, percent: e.target.value } : x)))} />
                    <span className="text-right text-xs tabular-nums">{formatCurrency((commissionBase * parse(c.percent)) / 100)}</span>
                    {editCommissions ? (
                      <Button variant="ghost" size="icon" aria-label="Remover" onClick={() => set("commissions", form.commissions.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
                    ) : <span />}
                  </div>
                ))}
                {fixingCommissions && !form.commissions.some((c) => c.role === RT_ROLE) && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2 text-sm">
                    <span className="text-xs text-muted-foreground">Acrescentar RT:</span>
                    <Select
                      value="NONE"
                      onValueChange={(v) => {
                        const r = (referrers.data?.data ?? []).find((x) => x.id === v);
                        if (r) set("commissions", [...form.commissions, { userId: "", referrerId: r.id, name: r.name, role: RT_ROLE, percent: toField(r.defaultRtPercent) }]);
                      }}
                    >
                      <SelectTrigger className="h-8 w-60"><SelectValue placeholder="Arquiteto / parceiro" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NONE">Escolha o arquiteto / parceiro</SelectItem>
                        {(referrers.data?.data ?? []).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {!(referrers.data?.data ?? []).length && <span className="text-xs text-muted-foreground">Nenhum arquiteto cadastrado: cadastre em Comercial → Indicadores e RT.</span>}
                  </div>
                )}
                {fixingCommissions && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={saveCommissions.isPending} onClick={() => saveCommissions.mutate()}>Salvar comissões</Button>
                    <Button size="sm" variant="ghost" onClick={cancelCommissions}>Cancelar</Button>
                  </div>
                )}
                {editCommissions && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => set("commissions", [...form.commissions, { userId: "", name: "", role: config.commissionRoles[0]?.role ?? "VENDEDOR", percent: toField(config.commissionRoles[0]?.defaultPercent) }])}
                  >
                    <Plus className="mr-1 h-4 w-4" /> Envolvido
                  </Button>
                )}
                {specialTotal > 0 && (
                  <p className="rounded-md bg-muted px-3 py-2 text-xs">
                    Base da comissão: <b>{formatCurrency(commissionBase)}</b> — {formatCurrency(specialTotal)} em itens especiais ficam fora (continuam no total do contrato).
                  </p>
                )}
                <p className="text-xs text-muted-foreground">A comissão é acrescentada ao preço: pagas as comissões, sobra o custo × mark-up. Itens especiais (metalon, vidro…) não pagam comissão.</p>
              </CardContent>
            </Card>

            <RtCalculator
              canEdit={canEdit}
              referrers={referrers.data?.data ?? []}
              referrerId={form.referrerId}
              line={form.commissions.find((c) => c.role === RT_ROLE) ?? null}
              onPick={pickReferrer}
              onPercent={(percent) => set("commissions", form.commissions.map((c) => (c.role === RT_ROLE ? { ...c, percent } : c)))}
              base={commissionBase}
              subtotal={calc?.subtotal ?? quote?.subtotal ?? 0}
              total={calc?.total ?? quote?.total ?? 0}
              otherPercent={(calc?.commissionPercent ?? 0) + (calc?.freightPercent ?? 0) + (calc?.taxPercent ?? 0)}
              installments={calc?.payment.parts?.reduce((s, p) => s + p.installments, 0) ?? (calc ? (calc.payment.downPayment > 0 ? 1 : 0) + Math.max(1, calc.payment.installments) : 1)}
            />
          </div>

          <Card>
            <CardHeader className="py-3"><CardTitle className="text-base">Negociação e condições</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-4">
              <label className="flex items-center gap-2 text-sm font-medium sm:col-span-4">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={form.splitPayment}
                  onChange={(e) => {
                    const on = e.target.checked;
                    // ligar: começa com uma forma no valor total; desligar: volta para a forma única
                    setForm((f) => ({ ...f, splitPayment: on, parts: on && !f.parts.length ? [emptyPart("PIX", calc?.total ?? quote?.total ?? 0)] : f.parts }));
                  }}
                />
                Dividir em mais de uma forma de pagamento (ex.: parte no PIX, parte no cartão, o resto no boleto)
              </label>
              {form.splitPayment ? (
                <div className="sm:col-span-4">
                  <PaymentPartsEditor
                    parts={form.parts}
                    onChange={(parts) => set("parts", parts)}
                    total={calc?.total ?? quote?.total ?? 0}
                    plans={config.financingPlans}
                    disabled={!canEdit}
                    today={new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" })}
                  />
                </div>
              ) : (<>
              <Field label="Forma">
                <Select disabled={!canEdit} value={form.method} onValueChange={(v) => pickMethod(v as PaymentMethod)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((m) => <SelectItem key={m} value={m}>{METHOD_LABEL[m]}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {(settle === "FINANCEIRA" || settle === "CARTAO") && (
                <Field label="Plano">
                  <Select disabled={!canEdit} value={form.planId || "NONE"} onValueChange={(v) => set("planId", v === "NONE" ? "" : v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">Sem plano (informar)</SelectItem>
                      {plans.filter((p) => p.method === settle).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field label={form.method.startsWith("PIX_") ? "Entrada no PIX (R$)" : "Entrada (R$)"}><Input disabled={!canEdit} inputMode="decimal" placeholder="0,00" value={form.downPayment} onChange={(e) => set("downPayment", e.target.value)} /></Field>
              {settle !== "AVISTA" && settle !== "PIX" && !form.planId && (
                <>
                  <Field label="Parcelas"><Input disabled={!canEdit} inputMode="numeric" value={form.installments} onChange={(e) => set("installments", e.target.value)} /></Field>
                  {(settle === "FINANCEIRA" || settle === "CARTAO") && (
                    <Field label="Taxa retida (%)"><Input disabled={!canEdit} inputMode="decimal" placeholder="0" value={form.feePercent} onChange={(e) => set("feePercent", e.target.value)} /></Field>
                  )}
                </>
              )}
              </>)}
              <Field label="Condição de pagamento no PDF (texto livre — vazio usa a forma escolhida acima)" className="sm:col-span-4">
                <Textarea disabled={!canEdit} rows={2} maxLength={1000} placeholder="Ex.: Entrada de 30% no fechamento e saldo em 10x no boleto" value={form.paymentTerms} onChange={(e) => set("paymentTerms", e.target.value)} />
              </Field>
              <Field label="Prazo de entrega (texto)" className="sm:col-span-2">
                <Input disabled={!canEdit} placeholder={config?.document?.deliveryText ?? "Em dias úteis conforme ambientes"} value={form.deliveryText} onChange={(e) => set("deliveryText", e.target.value)} />
              </Field>
              <Field label="Prazo (dias)">
                <Input disabled={!canEdit} inputMode="numeric" placeholder={String(config?.document?.deliveryDays ?? 45)} value={form.deliveryDays} onChange={(e) => set("deliveryDays", e.target.value.replace(/[^0-9]/g, ""))} />
              </Field>
              <Field label="Proposta válida até">
                <Input type="date" disabled={!canEdit} value={form.validUntil} onChange={(e) => set("validUntil", e.target.value)} />
              </Field>
              <div className="flex flex-wrap items-end gap-3 sm:col-span-4">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!canEdit} checked={form.futureSale} onChange={(e) => set("futureSale", e.target.checked)} />
                  Venda futura (entrega depois do prazo normal: fim de obra, entrega do imóvel)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!canEdit} checked={form.outOfState} onChange={(e) => set("outOfState", e.target.checked)} />
                  Obra fora do estado
                </label>
                {form.futureSale && (
                  <Field label="Previsão de liberação para produção">
                    <Input type="date" disabled={!canEdit} value={form.futureReleaseDate} onChange={(e) => set("futureReleaseDate", e.target.value)} />
                  </Field>
                )}
              </div>
              <Field label="Observações do orçamento — o que você quer que saia no documento? (uma por linha)" className="sm:col-span-4">
                <Textarea disabled={!canEdit} rows={5} placeholder={"Escreva aqui as observações deste orçamento.\nCada linha sai como uma observação (OBS², OBS³…)."} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
                <p className="mt-1 text-xs text-muted-foreground">
                  Sai sempre, sem precisar escrever: <span className="font-medium text-foreground">{config.document.mandatoryNote}</span>
                </p>
                {canEdit && config.document.notes.filter((n) => !form.notes.toUpperCase().includes(n.toUpperCase())).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="text-xs text-muted-foreground">Atalhos:</span>
                    {config.document.notes
                      .filter((n) => !form.notes.toUpperCase().includes(n.toUpperCase()))
                      .map((n) => (
                        <button key={n} type="button" title={n} className="max-w-[260px] truncate rounded-full border px-2 py-0.5 text-xs hover:bg-muted" onClick={() => set("notes", form.notes.trim() ? `${form.notes.trim()}\n${n}` : n)}>
                          + {n}
                        </button>
                      ))}
                  </div>
                )}
              </Field>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <ResultPanel calc={calc} quote={quote} error={canEdit && preview.isError ? errorMessage(preview.error, "Cálculo inválido") : null} />
          {canEdit && (
            <Button className="w-full" disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Salvando…" : quote ? "Salvar alterações" : "Salvar orçamento"}
            </Button>
          )}
          {quote && <QuoteActions quote={quote} onChanged={invalidate} />}
          {quote?.finance && quote.finance.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between py-3">
                <CardTitle className="text-base">No financeiro</CardTitle>
                {can("finance.read") && <Link to="/financeiro" className="text-xs text-primary hover:underline">abrir</Link>}
              </CardHeader>
              <CardContent>
                <FinanceList rows={quote.finance.map((f) => ({ key: f.id, type: f.type, description: f.description, day: f.dueDate, amount: f.amount, status: f.status }))} />
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Aba da RT (reserva técnica do arquiteto/parceiro) dentro do orçamento: escolhe
 * o indicador, informa o % ou o valor que ele deve receber e vê quanto isso
 * pesa no preço do cliente. A RT é uma linha das comissões ("por dentro"): o
 * preço sobe para que, paga a RT, sobre o mesmo para a loja. Fica fora da base
 * o que for item especial.
 */
function RtCalculator(p: {
  canEdit: boolean;
  referrers: Referrer[];
  referrerId: string;
  line: CommissionForm | null;
  onPick: (id: string) => void;
  onPercent: (percent: string) => void;
  base: number;
  subtotal: number;
  total: number;
  /** soma dos % que entram no preço (comissões, já com a RT, + frete + imposto) */
  otherPercent: number;
  installments: number;
}) {
  const [mode, setMode] = useState<"PERCENT" | "VALUE">("PERCENT");
  const [wanted, setWanted] = useState("");
  const pct = p.line ? parse(p.line.percent) : 0;
  const value = Math.round(p.base * pct) / 100;
  // preço sem a RT: tira o % dela do "por dentro" (aproximado: desconto e itens especiais sem comissão mudam um pouco)
  const S = p.otherPercent;
  const priceWithout = pct > 0 && S < 100 ? Math.round(((p.total * (1 - S / 100)) / (1 - (S - pct) / 100)) * 100) / 100 : p.total;
  const weight = Math.max(0, Math.round((p.total - priceWithout) * 100) / 100);
  const applyValue = (v: string) => {
    setWanted(v);
    const n = parse(v);
    if (p.base > 0 && n >= 0) p.onPercent(toField(Math.min(50, Math.round((n / p.base) * 10000) / 100)));
  };
  return (
    <Card>
      <CardHeader className="py-3"><CardTitle className="text-base">Reserva técnica (RT)</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Field label="Arquiteto / parceiro">
          <Select disabled={!p.canEdit} value={p.referrerId || "NONE"} onValueChange={(v) => p.onPick(v === "NONE" ? "" : v)}>
            <SelectTrigger><SelectValue placeholder="Sem indicador" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">Sem RT</SelectItem>
              {p.referrers.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}{r.defaultRtPercent ? ` · ${String(r.defaultRtPercent).replace(".", ",")}%` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        {!p.line ? (
          <p className="text-xs text-muted-foreground">
            {!p.referrers.length
              ? "Nenhum arquiteto cadastrado: cadastre em Comercial → Indicadores e RT."
              : p.canEdit
                ? "Escolha o arquiteto/parceiro para calcular a RT deste orçamento."
                : "Orçamento enviado ou aceito: acrescente a RT em Comissões → Acertar comissões."}
          </p>
        ) : (
          <>
            <div className="flex w-fit overflow-hidden rounded-md border text-xs">
              {([["PERCENT", "Informar %"], ["VALUE", "Informar valor (R$)"]] as const).map(([m, l]) => (
                <button key={m} type="button" className={cn("px-2.5 py-1", mode === m ? "bg-primary text-primary-foreground" : "hover:bg-muted")} onClick={() => { setMode(m); setWanted(m === "VALUE" ? toField(value) : ""); }}>{l}</button>
              ))}
            </div>
            {mode === "PERCENT" ? (
              <Field label="RT (%)"><Input disabled={!p.canEdit} inputMode="decimal" placeholder="5" value={p.line.percent} onChange={(e) => p.onPercent(e.target.value)} /></Field>
            ) : (
              <Field label="Quanto o arquiteto deve receber (R$)"><Input disabled={!p.canEdit} inputMode="decimal" placeholder="0,00" value={wanted} onChange={(e) => applyValue(e.target.value)} /></Field>
            )}
            <dl className="space-y-1 rounded-md bg-muted/50 p-3">
              <div className="flex justify-between"><dt className="text-muted-foreground">Base (total sem itens especiais)</dt><dd className="tabular-nums">{formatCurrency(p.base)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">RT</dt><dd className="tabular-nums">{String(pct).replace(".", ",")}%</dd></div>
              <div className="flex justify-between font-semibold"><dt>Arquiteto recebe</dt><dd className="tabular-nums">{formatCurrency(value)}</dd></div>
              {p.installments > 1 && value > 0 && (
                <div className="flex justify-between text-xs"><dt className="text-muted-foreground">Conforme a loja recebe ({p.installments} parcelas)</dt><dd className="tabular-nums">~{formatCurrency(Math.round((value / p.installments) * 100) / 100)} cada</dd></div>
              )}
              <div className="flex justify-between border-t pt-1"><dt className="text-muted-foreground">Preço do cliente sem RT (aprox.)</dt><dd className="tabular-nums">{formatCurrency(priceWithout)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">A RT acrescenta ao preço</dt><dd className="tabular-nums">{formatCurrency(weight)}</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">A RT entra no preço como as comissões e é paga ao arquiteto conforme a loja recebe. Também aparece na lista de comissões acima.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function ResultPanel({ calc, quote, error }: { calc: Calc | null; quote: Quote | null; error: string | null }) {
  // sem edição, mostra o que está gravado
  const v = calc
    ? {
        cost: calc.costTotal,
        errorMargin: calc.errorMarginTotal ?? 0,
        labor: calc.laborTotal ?? 0,
        subtotal: calc.subtotal,
        discount: calc.discount,
        discountRate: calc.discountRate ?? 0,
        total: calc.total,
        commissions: calc.commissionTotal,
        fee: calc.payment.financingFee,
        freight: calc.freight + calc.otherCosts,
        tax: calc.taxAmount ?? 0,
        result: calc.result,
        margin: calc.marginPercent,
        score: calc.score,
        min: calc.minScore,
        low: calc.needsApproval,
        installments: calc.payment.financed > 0 && calc.payment.installments > 1 ? `${calc.payment.installments}x de ${formatCurrency(calc.payment.installmentValue)}` : null,
      }
    : quote
      ? {
          cost: quote.costTotal,
          errorMargin: quote.errorMarginTotal ?? 0,
          labor: quote.laborTotal ?? 0,
          subtotal: quote.subtotal,
          discount: quote.discount,
          discountRate: quote.subtotal > 0 ? Math.round((quote.discount / quote.subtotal) * 10000) / 100 : 0,
          total: quote.total,
          commissions: quote.commissions.reduce((s, c) => s + c.amount, 0),
          fee: quote.payment.financingFee,
          freight: quote.freight + quote.otherCosts,
          tax: quote.taxAmount ?? 0,
          result: quote.result,
          margin: quote.marginPercent,
          score: quote.score,
          min: null as number | null,
          low: quote.approval.status === "PENDING" || quote.approval.status === "REJECTED",
          installments: quote.payment.installments > 1 ? `${quote.payment.installments}x de ${formatCurrency((quote.total - quote.payment.downPayment) / quote.payment.installments)}` : null,
        }
      : null;

  return (
    <Card className="xl:sticky xl:top-4">
      <CardHeader className="py-3"><CardTitle className="text-base">Resultado</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && <p className="rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
        {!v ? (
          <p className="text-muted-foreground">Informe o custo de pelo menos um ambiente.</p>
        ) : (
          <>
            <div className={`rounded-lg p-3 text-center ${v.low ? "bg-warning/15" : "bg-success/10"}`}>
              <p className="text-xs text-muted-foreground">Pontuação</p>
              <p className="text-3xl font-bold">{pts(v.score)}</p>
              {v.min != null && <p className="text-xs text-muted-foreground">mínimo {pts(v.min)}{v.low ? " — precisa de liberação" : ""}</p>}
            </div>
            <Row k="Custo (sem mão de obra)" v={formatCurrency(v.cost)} />
            {v.labor > 0 && <Row k="Mão de obra (incluída no preço)" v={formatCurrency(v.labor)} />}
            {v.errorMargin > 0 && <Row k="Margem de erro (incluída no preço)" v={formatCurrency(v.errorMargin)} />}
            <Row k="Preço de venda" v={formatCurrency(v.subtotal)} />
            {v.discount > 0 && <Row k={v.discountRate ? `Desconto (${String(v.discountRate).replace(".", ",")}%)` : "Desconto"} v={`- ${formatCurrency(v.discount)}`} />}
            <Row k="Total para o cliente" v={formatCurrency(v.total)} strong />
            {v.installments && <Row k="Parcelas" v={v.installments} />}
            <div className="border-t pt-2" />
            <Row k="Comissões" v={`- ${formatCurrency(v.commissions)}`} />
            {v.fee > 0 && <Row k="Taxa da financeira" v={`- ${formatCurrency(v.fee)}`} />}
            {v.freight > 0 && <Row k="Frete e outros custos" v={`- ${formatCurrency(v.freight)}`} />}
            {v.tax > 0 && <Row k="Imposto" v={`- ${formatCurrency(v.tax)}`} />}
            <Row k="Resultado" v={formatCurrency(v.result)} strong />
            <Row k="Margem" v={v.margin == null ? "—" : `${v.margin.toFixed(1).replace(".", ",")}%`} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Row({ k, v, strong = false }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted-foreground">{k}</span>
      <span className={strong ? "font-semibold" : ""}>{v}</span>
    </div>
  );
}

function QuoteActions({ quote, onChanged }: { quote: Quote; onChanged: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [deciding, setDeciding] = useState<"APPROVE" | "REJECT" | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [competence, setCompetence] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false); const [lostCode, setLostCode] = useState(""); const [lostNote, setLostNote] = useState("");
  const [changingSeller, setChangingSeller] = useState(false); const [newSellerId, setNewSellerId] = useState("");
  const [withFinance, setWithFinance] = useState(true);
  // ajustes de data e de comissão feitos na janela de aceite
  const acceptAdjust = useRef<FinanceAdjust | null>(null);
  const [note, setNote] = useState("");
  const released = quote.approval.status === "NOT_REQUIRED" || quote.approval.status === "APPROVED";
  const manage = can("commercial.quotes.manage");
  // filtro de impressão do PDF: não altera o orçamento salvo; depois do envio, é a única escolha liberada
  const pdfItems = quote.items.filter((i) => i.included !== false);
  const [pdfIds, setPdfIds] = useState<string[]>(() => pdfItems.map((i) => i.id));
  const pdfSelected = pdfItems.filter((i) => pdfIds.includes(i.id));
  const pdfPickable = manage && pdfItems.length > 1 && !EDITABLE.includes(quote.status);
  const pdfSubtotal = pdfSelected.reduce((s, i) => s + i.total, 0);
  const pdfDiscount = quote.subtotal > 0 ? Math.min(pdfSubtotal, Math.round((quote.discount * pdfSubtotal / quote.subtotal + Number.EPSILON) * 100) / 100) : 0;
  const pdfTotal = pdfSelected.length === pdfItems.length ? quote.total : Math.round((pdfSubtotal - pdfDiscount + Number.EPSILON) * 100) / 100;
  const togglePdfItem = (id: string) => setPdfIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  // liberar e registrar/desfazer o aceite: só o perfil "Liberação de orçamento"
  // perfil de liberação: desfaz o aceite, muda comissões no aceite e pode não lançar no financeiro
  const fullAccept = can("commercial.quotes.accept");
  const approvers = useQuery({
    queryKey: ["quotes", "approvers"],
    queryFn: () => apiGet<{ data: { id: string; name: string }[] }>("/commercial/quotes/approvers").then((r) => r.data),
    staleTime: 5 * 60_000,
  });
  const approverNames = approvers.data?.map((u) => u.name).join(", ") || "o responsável pela liberação";
  const sellers = useQuery({
    queryKey: ["org-people-sellers"],
    queryFn: () => apiGet<{ data: { id: string; name: string }[] }>("/organization/people"),
    enabled: changingSeller,
  });

  const run = useMutation({
    mutationFn: async (input: "pdf" | "sent" | "accepted" | "rejected" | "version" | "delete" | "decide" | "cancelContract" | "cancelQuote" | "reactivate" | "competence" | "seller" | { action: "pdf"; itemIds: string[] }) => {
      const action = typeof input === "string" ? input : input.action;
      const base = `/commercial/quotes/${quote.id}`;
      if (action === "pdf") {
        const body = typeof input === "string" ? {} : { itemIds: input.itemIds };
        const r = await apiPost<{ data: { downloadUrl: string; total: string; items: number }; message: string }>(`${base}/pdf`, body);
        await apiDownload(r.data.downloadUrl.replace(/^\/api/, ""), `orcamento-${quote.number.toLowerCase()}${quote.version > 1 ? `-v${quote.version}` : ""}.pdf`);
        return r.message;
      }
      if (action === "sent") return (await apiPatch<{ message: string }>(`${base}/status`, { status: "SENT" })).message;
      if (action === "accepted") {
        const adj = acceptAdjust.current;
        const r = await apiPatch<{ message: string }>(`${base}/status`, {
          status: "APPROVED",
          generateFinance: withFinance,
          ...(withFinance && adj && (adj.adjustments.length || adj.commissions) ? { financeAdjustments: adj.adjustments, financeRows: adj.rows } : {}),
          ...(adj?.commissions ? { commissions: adj.commissions } : {}),
        });
        setAccepting(false);
        return r.message;
      }
      if (action === "rejected") {
        const r = await apiPatch<{ message: string }>(`${base}/status`, { status: "REJECTED", lostReasonCode: lostCode, reason: lostNote.trim() || null });
        setRejecting(false); setLostCode(""); setLostNote("");
        return r.message;
      }
      if (action === "cancelContract") {
        const reason = prompt("Motivo do cancelamento do contrato:");
        if (!reason?.trim()) throw new Error("Cancelamento não feito: informe o motivo");
        return (await apiPatch<{ message: string }>(`${base}/status`, { status: "CANCELLED", reason: reason.trim() })).message;
      }
      if (action === "cancelQuote") {
        const reason = prompt("Por que este orçamento foi cancelado? (fica registrado)");
        if (reason === null) throw new Error("Cancelamento não feito");
        return (await apiPatch<{ message: string }>(`${base}/status`, { status: "CANCELLED", reason: reason.trim() || null })).message;
      }
      if (action === "reactivate") return (await apiPatch<{ message: string }>(`${base}/status`, { status: "DRAFT" })).message;
      if (action === "competence") {
        const r = await apiPost<{ message: string }>(`${base}/competence`, { date: competence });
        setCompetence(null);
        return r.message;
      }
      if (action === "seller") {
        const r = await apiPatch<{ message: string }>(`${base}/seller`, { sellerId: newSellerId });
        setChangingSeller(false); setNewSellerId("");
        return r.message;
      }
      if (action === "version") {
        const r = await apiPost<{ data: Quote; message: string }>(`${base}/version`);
        navigate(`/comercial/orcamentos/${r.data.id}`);
        return r.message;
      }
      if (action === "delete") {
        const r = await apiDelete<{ message: string }>(base);
        navigate("/comercial?aba=orcamentos");
        return r.message;
      }
      const r = await apiPost<{ message: string }>(`${base}/approval`, { decision: deciding, note: note || null });
      setDeciding(null);
      setNote("");
      return r.message;
    },
    onSuccess: (msg) => {
      toast.success(msg);
      onChanged();
    },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível concluir")),
  });

  return (
    <Card>
      <CardHeader className="py-3"><CardTitle className="text-base">Ações</CardTitle></CardHeader>
      <CardContent className="grid gap-2">
        {quote.approval.status === "PENDING" && can("commercial.quotes.approve") && (
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" onClick={() => setDeciding("APPROVE")}><CheckCircle2 className="mr-1 h-4 w-4" /> Liberar</Button>
            <Button size="sm" variant="outline" onClick={() => setDeciding("REJECT")}><XCircle className="mr-1 h-4 w-4" /> Recusar</Button>
          </div>
        )}
        {quote.approval.status === "PENDING" && !can("commercial.quotes.approve") && (
          <p className="text-xs text-muted-foreground">Aguardando liberação de {approverNames}: a pontuação ficou abaixo do mínimo. Até lá, não sai PDF nem envio.</p>
        )}
        {manage && (
          <>
            {pdfPickable && (
              <div className="space-y-2 rounded-lg border border-border p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">Ambientes no PDF</p>
                  <span className="text-xs text-muted-foreground">{pdfSelected.length} de {pdfItems.length}</span>
                </div>
                <div className="max-h-40 space-y-1 overflow-auto pr-1">
                  {pdfItems.map((it) => (
                    <label key={it.id} className="flex items-start gap-2 text-xs">
                      <input type="checkbox" className="mt-0.5" checked={pdfIds.includes(it.id)} onChange={() => togglePdfItem(it.id)} />
                      <span className="flex-1">
                        {it.room || it.description}
                        <span className="ml-1 text-muted-foreground">{formatCurrency(it.total)}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  O PDF sai só com os marcados ({formatCurrency(pdfTotal)}). O orçamento salvo e o valor do contrato não mudam.
                </p>
                {pdfSelected.length === 0 && <p className="text-xs text-destructive">Marque pelo menos um ambiente.</p>}
              </div>
            )}
            <Button size="sm" variant="outline" disabled={!released || run.isPending || (pdfPickable && pdfSelected.length === 0)} onClick={() => run.mutate(pdfPickable ? { action: "pdf", itemIds: pdfSelected.map((i) => i.id) } : "pdf")}><FileDown className="mr-1 h-4 w-4" /> Gerar PDF</Button>
            {(quote.status === "DRAFT" || quote.status === "NEGOTIATION") && (
              <Button size="sm" variant="outline" disabled={!released || run.isPending} onClick={() => run.mutate("sent")}><Send className="mr-1 h-4 w-4" /> Marcar como enviado</Button>
            )}
            {!["APPROVED", "REJECTED", "CANCELLED"].includes(quote.status) && (
              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant="outline" className="text-success" disabled={!released || run.isPending} onClick={() => setAccepting(true)}>Cliente aceitou</Button>
                <Button size="sm" variant="outline" className="text-destructive" disabled={run.isPending} onClick={() => setRejecting(true)}>Cliente recusou</Button>
              </div>
            )}
            <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate("version")}>
              <Copy className="mr-1 h-4 w-4" /> {quote.status === "APPROVED" ? "Mudar valores da venda (nova versão)" : "Nova versão"}
            </Button>
            {quote.status === "APPROVED" && (
              <p className="text-xs text-muted-foreground">
                Nova versão é para mudar ambientes, preço ou parcelas: ela precisa ser aceita de novo e refaz o financeiro. Para corrigir só o texto do contrato (forma de pagamento escrita, cláusulas), use "Gerar ou editar contrato".
              </p>
            )}
            {/* contrato sem sair do comercial: gera do modelo e manda para a assinatura */}
            {quote.status === "APPROVED" && (can("documents.manage") || quote.kind !== "ADENDO") && <QuoteContractButton quote={quote} />}
            {quote.status === "APPROVED" && quote.kind !== "ADENDO" && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/comercial/orcamentos/novo?clientId=${quote.client.id}&addendumOf=${quote.id}${quote.opportunity ? `&opportunityId=${quote.opportunity.id}` : ""}`)}>
                <Plus className="mr-1 h-4 w-4" /> Adendo
              </Button>
            )}
            {quote.status === "APPROVED" && quote.kind !== "ADENDO" && leftOut(quote).length > 0 && (
              <Button size="sm" variant="outline" className="h-auto whitespace-normal py-2" title="Abre um adendo com os ambientes que o cliente não fechou; a venda aceita não muda" onClick={() => navigate(`/comercial/orcamentos/novo?clientId=${quote.client.id}&addendumOf=${quote.id}&restantes=1`)}>
                <Plus className="mr-1 h-4 w-4 shrink-0" /> {leftOut(quote).length === 1 ? "Orçar o ambiente que ficou de fora" : `Orçar os ${leftOut(quote).length} ambientes que ficaram de fora`}
              </Button>
            )}
            {quote.status === "APPROVED" && can("commercial.manage") && (
              <Button size="sm" variant="outline" onClick={() => setCompetence((quote.competenceDate ?? new Date().toISOString()).slice(0, 10))}>Transferir competência</Button>
            )}
            {quote.status === "APPROVED" && can("commercial.manage") && (
              <Button size="sm" variant="outline" onClick={() => { setNewSellerId(""); setChangingSeller(true); }}><UserRound className="mr-1 h-4 w-4" />Trocar vendedor</Button>
            )}
            {quote.status === "APPROVED" && can("commercial.manage") && <RepaymentButton quote={quote} onChanged={onChanged} />}
            {quote.status === "APPROVED" && fullAccept && (
              <Button size="sm" variant="ghost" className="text-destructive" disabled={run.isPending} onClick={() => run.mutate("cancelContract")}>Cancelar contrato</Button>
            )}
            {/* orçamento que não vai sair: fica no sistema (com o número) e sai das possibilidades de venda */}
            {["SENT", "VIEWED", "NEGOTIATION", "REJECTED", "EXPIRED"].includes(quote.status) && (
              <Button size="sm" variant="ghost" className="text-destructive" disabled={run.isPending} onClick={() => run.mutate("cancelQuote")}>
                <XCircle className="mr-1 h-4 w-4" /> Cancelar orçamento
              </Button>
            )}
            {quote.status === "CANCELLED" && (
              <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate("reactivate")}>Reativar (volta a rascunho)</Button>
            )}
            {quote.status === "DRAFT" && (
              <Button size="sm" variant="ghost" className="text-destructive" disabled={run.isPending} onClick={() => confirm("Excluir este rascunho?") && run.mutate("delete")}>
                <Trash2 className="mr-1 h-4 w-4" /> Excluir rascunho
              </Button>
            )}
          </>
        )}
      </CardContent>

      {competence !== null && (
        <Dialog open onOpenChange={(v) => !v && setCompetence(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>Transferir competência</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">Muda o mês da venda para comissões e DRE. Os vencimentos não mudam.</p>
            <Input type="date" value={competence} onChange={(e) => setCompetence(e.target.value)} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setCompetence(null)}>Cancelar</Button>
              <Button disabled={!competence || run.isPending} onClick={() => run.mutate("competence")}>Transferir</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {rejecting && (
        <Dialog open onOpenChange={(v) => !v && setRejecting(false)}>
          <DialogContent>
            <DialogHeader><DialogTitle>Cliente recusou o orçamento</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">O motivo entra nos Indicadores da empresa, em "Por que o cliente não quis".</p>
            <div className="space-y-2">
              <Label>Motivo</Label>
              <Select value={lostCode || "NONE"} onValueChange={(v) => setLostCode(v === "NONE" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Escolha o motivo" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Escolha o motivo</SelectItem>
                  {LOST_REASONS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <Label>Detalhe {lostCode === "OUTRO" ? "(obrigatório)" : "(opcional)"}</Label>
              <Textarea rows={2} maxLength={500} placeholder="Ex.: fechou com outra loja por R$ 3 mil a menos" value={lostNote} onChange={(e) => setLostNote(e.target.value)} />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRejecting(false)}>Cancelar</Button>
              <Button variant="destructive" disabled={!lostCode || (lostCode === "OUTRO" && !lostNote.trim()) || run.isPending} onClick={() => run.mutate("rejected")}>Registrar recusa</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {changingSeller && (
        <Dialog open onOpenChange={(v) => !v && setChangingSeller(false)}>
          <DialogContent>
            <DialogHeader><DialogTitle>Trocar vendedor da venda</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">Muda o responsável, o nome impresso no contrato e quem recebe as comissões ainda em aberto. Comissão já paga fica com o vendedor anterior e gera aviso.</p>
            <div className="space-y-2">
              <Label>Vendedor atual</Label><p className="text-sm font-medium">{quote.seller?.name ?? "—"}</p>
              <Label>Novo vendedor</Label>
              <Select value={newSellerId || "NONE"} onValueChange={(v) => setNewSellerId(v === "NONE" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Escolha da equipe" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Escolha da equipe</SelectItem>
                  {(sellers.data?.data ?? []).filter((p) => p.id !== quote.seller?.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setChangingSeller(false)}>Cancelar</Button>
              <Button disabled={!newSellerId || run.isPending} onClick={() => run.mutate("seller")}>Trocar vendedor</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {accepting && (
        <AcceptDialog full={fullAccept} quoteId={quote.id} commissions={quote.commissions} total={quote.commissionBase ?? quote.total} withFinance={withFinance} setWithFinance={setWithFinance} pending={run.isPending} onConfirm={(adjust) => { acceptAdjust.current = adjust; run.mutate("accepted"); }} onClose={() => setAccepting(false)} />
      )}

      <Dialog open={deciding !== null} onOpenChange={(o) => !o && setDeciding(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{deciding === "APPROVE" ? "Liberar pontuação" : "Recusar liberação"}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Pontuação {pts(quote.score)} no total de {formatCurrency(quote.total)}.</p>
          <Textarea rows={3} placeholder={deciding === "APPROVE" ? "Observação (opcional)" : "Motivo — o vendedor vê para ajustar"} value={note} onChange={(e) => setNote(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)}>Cancelar</Button>
            <Button disabled={run.isPending || (deciding === "REJECT" && !note.trim())} onClick={() => run.mutate("decide")}>Confirmar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const COMMISSION_CATEGORIES = ["Comissão de venda", "Reserva técnica"];
const parseMoney = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

/** total: a base da comissão (o total do contrato sem os itens especiais). */
export function AcceptDialog(props: { /** perfil de liberação: pode mudar comissões e não lançar no financeiro */ full: boolean; quoteId: string; commissions: Quote["commissions"]; total: number; withFinance: boolean; setWithFinance: (v: boolean) => void; pending: boolean; onConfirm: (adjust: FinanceAdjust) => void; onClose: () => void }) {
  const plan = useQuery({ queryKey: ["quote-finance-preview", props.quoteId], queryFn: () => apiGet<{ data: PlannedEntry[] }>(`/commercial/quotes/${props.quoteId}/finance-preview`), staleTime: 0 });
  // % de cada comissão, que dá para acertar aqui antes de lançar
  const [percents, setPercents] = useState<Record<number, string>>({});
  const percentOf = (k: number) => (percents[k] !== undefined ? parse(percents[k]) : props.commissions[k].percent);
  const commissionsChanged = props.commissions.some((c, k) => percentOf(k) !== c.percent);
  const rows = useMemo(() => {
    const planned = plan.data?.data ?? [];
    if (!commissionsChanged) return planned;
    // comissão com % novo: as fatias mudam na mesma proporção (a última fecha a soma)
    return planned.flatMap((r) => {
      if (r.commission === undefined) return [r];
      const c = props.commissions[r.commission];
      const target = Math.round(props.total * percentOf(r.commission)) / 100;
      const own = planned.filter((x) => x.commission === r.commission);
      const isLast = own[own.length - 1] === r;
      const before = own.slice(0, own.indexOf(r)).reduce((s, x) => s + Math.round((x.amount * target * 100) / (c.amount || 1)) / 100, 0);
      const amount = isLast ? Math.round((target - before) * 100) / 100 : Math.round((r.amount * target * 100) / (c.amount || 1)) / 100;
      return amount > 0 ? [{ ...r, amount, description: r.description.replace(/\([\d,]+%\)/, `(${String(percentOf(r.commission)).replace(".", ",")}%)`) }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.data, percents, commissionsChanged]);
  // o que a pessoa mudou: data de qualquer linha, valor só de comissão
  const [days, setDays] = useState<Record<number, string>>({});
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const dayOf = (i: number) => days[i] ?? rows[i].dueDay;
  const amountOf = (i: number) => (amounts[i] !== undefined ? parseMoney(amounts[i]) : rows[i].amount);
  // mudar a data de um recebimento leva junto a comissão que é paga quando ele entra
  const setDay = (i: number, v: string) => setDays((d) => ({ ...d, [i]: v, ...Object.fromEntries(rows.map((r, k) => [k, r] as const).filter(([, r]) => r.follows === i).map(([k]) => [k, v])) }));
  const invalid = rows.some((_, i) => !dayOf(i) || !(amountOf(i) >= 0));
  const total = (type: PlannedEntry["type"]) => rows.reduce((s, r, i) => (r.type === type ? s + (amountOf(i) || 0) : s), 0);
  const confirm = () => {
    const adjustments = rows
      .map((r, index) => ({ index, ...(dayOf(index) !== r.dueDay ? { dueDay: dayOf(index) } : {}), ...(amounts[index] !== undefined && amountOf(index) !== r.amount ? { amount: amountOf(index) } : {}) }))
      .filter((a) => a.dueDay !== undefined || a.amount !== undefined);
    if (!commissionsChanged) return props.onConfirm({ adjustments, rows: rows.length });
    // comissões acertadas: o sistema refaz as linhas de comissão; vão só os ajustes de parcelas e taxas
    const head = rows.filter((r) => r.commission === undefined).length;
    props.onConfirm({
      adjustments: adjustments.filter((a) => a.index < head),
      rows: head,
      commissions: props.commissions.map((c, k) => ({ userId: c.userId ?? null, referrerId: c.referrerId ?? null, name: c.name, role: c.role, percent: percentOf(k) })),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Cliente aceitou o orçamento</DialogTitle></DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!props.full} checked={props.withFinance} onChange={(e) => props.setWithFinance(e.target.checked)} />
          Lançar parcelas, taxas e comissões no financeiro
        </label>
        {props.commissions.length > 0 && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm font-medium">Comissões deste contrato</p>
            {props.commissions.map((c, k) => (
              <div key={k} className="grid grid-cols-[minmax(0,1fr)_72px_96px] items-center gap-2 text-sm">
                <span className="truncate">{c.name}</span>
                <span className="flex items-center gap-1">
                  <Input inputMode="decimal" disabled={!props.full} aria-label={`% de ${c.name}`} className="h-8 text-right" value={percents[k] ?? String(c.percent).replace(".", ",")} onChange={(e) => setPercents((p) => ({ ...p, [k]: e.target.value }))} />%
                </span>
                <span className="text-right tabular-nums">{formatCurrency((props.total * percentOf(k)) / 100)}</span>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{props.full ? "Mudar o % não muda o preço do cliente; as comissões a pagar saem com os valores novos." : "Só o responsável pela liberação muda as comissões aqui."}</p>
          </div>
        )}
        {props.withFinance && (plan.isLoading ? <p className="text-sm text-muted-foreground">Calculando…</p> : !rows.length ? <p className="text-sm text-muted-foreground">Nada a lançar.</p> : (
          <>
            <p className="text-xs text-muted-foreground">{props.full ? "Ajuste o vencimento de cada linha e, se precisar, o valor das comissões." : "Ajuste o vencimento de cada linha, se precisar."} A comissão é repartida conforme a loja recebe.</p>
            <ul className="divide-y text-sm">
              {rows.map((r, i) => {
                const commission = COMMISSION_CATEGORIES.includes(r.category);
                return (
                  <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0 flex-1 basis-56">{r.description}</span>
                    <Input type="date" aria-label={`Vencimento de ${r.description}`} className="h-8 w-40" value={dayOf(i)} onChange={(e) => setDay(i, e.target.value)} />
                    {commission ? (
                      <span className="flex items-center gap-1 text-destructive">
                        - R$
                        <Input inputMode="decimal" disabled={commissionsChanged || !props.full} aria-label={`Valor de ${r.description}`} className="h-8 w-24 text-right" value={amounts[i] ?? r.amount.toFixed(2).replace(".", ",")} onChange={(e) => setAmounts((a) => ({ ...a, [i]: e.target.value }))} />
                      </span>
                    ) : (
                      <span className={`w-32 shrink-0 text-right font-medium ${r.type === "RECEITA" ? "text-success" : "text-destructive"}`}>{r.type === "RECEITA" ? "+" : "-"} {formatCurrency(r.amount)}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="flex justify-between text-sm"><span>A receber: <strong className="text-success">{formatCurrency(total("RECEITA"))}</strong></span><span>Comissões e taxas: <strong className="text-destructive">{formatCurrency(total("DESPESA"))}</strong></span></p>
            {invalid && <p className="text-xs text-destructive">Há data em branco ou valor inválido.</p>}
          </>
        ))}
        <p className="text-xs text-muted-foreground">Comissão com valor zero não é lançada. Se a oportunidade já tinha o recebível único de quando foi ganha, ele é trocado por estas parcelas.</p>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>Cancelar</Button>
          <Button disabled={props.pending || (props.withFinance && (plan.isLoading || invalid))} onClick={confirm}>Confirmar aceite</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Contrato aceito: o saldo que ainda não foi pago passa a ser pago em outra(s)
 * forma(s). Parcelas pagas ficam; a prévia mostra o que entra no financeiro
 * antes de gravar.
 */
function PromobImportButton({ projectId, onPick }: { projectId: string; onPick: (items: ItemForm[]) => void }) {
  const [open, setOpen] = useState(false);
  const imports = useQuery({
    queryKey: ["promob-imports", projectId],
    queryFn: () => apiGet<{ data: { id: string; fileName: string; status: string; totalValue: number | null; createdAt: string }[] }>(`/promob/projects/${projectId}/imports`),
    enabled: open,
  });
  const pick = useMutation({
    mutationFn: (importId: string) => apiGet<{ data: { rooms: { room: string; cost: number }[]; warning: string | null } }>(`/commercial/quotes/promob/${importId}`),
    onSuccess: (r) => {
      if (!r.data.rooms.length) return toast.error(r.data.warning ?? "Sem valores no arquivo");
      onPick(r.data.rooms.map((x) => ({ ...emptyItem(), room: x.room, description: "Móveis planejados", unitCost: toField(x.cost) })));
      toast.success(`${r.data.rooms.length} ambiente(s) trazidos do Promob — confira se o valor é o custo`);
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e, "Falha ao ler o Promob")),
  });
  const rows = (imports.data?.data ?? []).filter((i) => i.status === "PARSED");
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Trazer do Promob</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Custos a partir do Promob</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Soma o valor das peças por ambiente e substitui a lista atual.</p>
          {imports.isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma importação lida neste projeto.</p>
          ) : (
            <ul className="divide-y text-sm">
              {rows.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                  <span>{i.fileName}<span className="block text-xs text-muted-foreground">{formatDate(i.createdAt)}{i.totalValue != null ? ` · ${formatCurrency(i.totalValue)}` : ""}</span></span>
                  <Button size="sm" disabled={pick.isPending} onClick={() => pick.mutate(i.id)}>Usar</Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

// ------------------------------------------------------------------ configuração

/** Pontuação mínima sem liberação — só quem libera orçamento altera. */
function MinScoreDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["quotes", "config"], queryFn: () => apiGet<{ data: PricingConfig }>("/commercial/quotes/config") });
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => {
    if (q.data && value == null) setValue(q.data.data.minScore);
  }, [q.data, value]);
  const save = useMutation({
    mutationFn: () => apiPut<{ message: string }>("/commercial/quotes/config/min-score", { minScore: value }),
    onSuccess: (r) => {
      toast.success(r.message);
      qc.invalidateQueries({ queryKey: ["quotes", "config"] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e, "Falha ao salvar")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Pontuação mínima</DialogTitle></DialogHeader>
        {value == null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="space-y-3 text-sm">
            <Field label="Pontuação mínima"><NumInput value={value} onChange={setValue} /></Field>
            <p className="text-xs text-muted-foreground">
              Orçamento com pontuação igual ou acima deste valor passa direto. Abaixo dele, fica aguardando a sua liberação.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={value == null || value <= 0 || save.isPending} onClick={() => save.mutate()}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PricingConfigDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["quotes", "config"], queryFn: () => apiGet<{ data: PricingConfig }>("/commercial/quotes/config") });
  const [c, setC] = useState<PricingConfig | null>(null);
  // palavras dos itens especiais, como digitadas (separadas por vírgula)
  const [keywords, setKeywords] = useState<string | null>(null);
  useEffect(() => {
    if (q.data && !c) {
      setC(q.data.data);
      setKeywords((q.data.data.specialItems?.keywords ?? []).join(", "));
    }
  }, [q.data, c]);
  const keywordList = (keywords ?? "").split(/[,;\n]/).map((k) => k.trim()).filter(Boolean);
  const save = useMutation({
    mutationFn: () =>
      apiPut<{ message: string }>("/commercial/quotes/config", c && {
        ...c,
        document: { ...c.document, mandatoryNote: c.document.mandatoryNote.trim() || undefined, notes: c.document.notes.map((n) => n.trim()).filter(Boolean) },
        specialItems: { keywords: keywordList, commissionInPrice: c.specialItems?.commissionInPrice ?? true },
      }),
    onSuccess: (r) => {
      toast.success(r.message);
      qc.invalidateQueries({ queryKey: ["quotes", "config"] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e, "Falha ao salvar")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Configuração de preços</DialogTitle></DialogHeader>
        {!c ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Mark-up padrão"><NumInput value={c.defaultMarkup} onChange={(v) => setC({ ...c, defaultMarkup: v })} /></Field>
              <Field label="Pontuação mínima"><Input value={pts(c.minScore)} disabled title="Definida por quem libera orçamento" /></Field>
              <Field label="Validade (dias)"><NumInput value={c.validityDays} onChange={(v) => setC({ ...c, validityDays: Math.round(v) })} /></Field>
              <Field label="Frete padrão (%)"><NumInput value={c.defaultFreightPercent ?? 2} onChange={(v) => setC({ ...c, defaultFreightPercent: v })} /></Field>
              <Field label="Imposto padrão (%)"><NumInput value={c.defaultTaxPercent ?? 6} onChange={(v) => setC({ ...c, defaultTaxPercent: v })} /></Field>
              <Field label="Margem de erro padrão (%)"><NumInput value={c.defaultErrorMarginPercent ?? 0} onChange={(v) => setC({ ...c, defaultErrorMarginPercent: v })} /></Field>
              <Field label="Mão de obra padrão (%)"><NumInput value={c.defaultLaborPercent ?? 0} onChange={(v) => setC({ ...c, defaultLaborPercent: v })} /></Field>
            </div>
            <p className="text-xs text-muted-foreground">Os dois percentuais padrão valem quando o ambiente não informa os seus. O custo do ambiente deve ser lançado sem mão de obra: margem de erro incide sobre custo + mão de obra, antes do mark-up.</p>
            <p className="text-xs text-muted-foreground">
              A pontuação é o mark-up que sobra depois de desconto, taxa da financeira, comissões, frete e outros custos. Abaixo do mínimo, o orçamento precisa de liberação. O mínimo é definido por quem libera orçamento.
            </p>

            <div className="space-y-2">
              <p className="font-medium">Comissões padrão</p>
              <p className="text-xs text-muted-foreground">O % entra sozinho em cada orçamento novo e pode ser trocado no orçamento. Aceita decimal: 0,5 = meio por cento.</p>
              <div className="grid grid-cols-[1fr_1fr_80px_32px] gap-2 text-xs text-muted-foreground"><span>Código</span><span>Nome</span><span>% padrão</span><span /></div>
              {c.commissionRoles.map((r, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_80px_32px] gap-2">
                  <Input placeholder="Código" value={r.role} onChange={(e) => setC({ ...c, commissionRoles: c.commissionRoles.map((x, k) => (k === i ? { ...x, role: e.target.value.toUpperCase() } : x)) })} />
                  <Input placeholder="Nome" value={r.label} onChange={(e) => setC({ ...c, commissionRoles: c.commissionRoles.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
                  <NumInput value={r.defaultPercent} onChange={(v) => setC({ ...c, commissionRoles: c.commissionRoles.map((x, k) => (k === i ? { ...x, defaultPercent: v } : x)) })} />
                  <Button variant="ghost" size="icon" aria-label="Remover" disabled={c.commissionRoles.length === 1} onClick={() => setC({ ...c, commissionRoles: c.commissionRoles.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => setC({ ...c, commissionRoles: [...c.commissionRoles, { role: "", label: "", defaultPercent: 0 }] })}><Plus className="mr-1 h-4 w-4" /> Papel</Button>
            </div>

            <div className="space-y-2">
              <p className="font-medium">Itens especiais (fora da comissão)</p>
              <p className="text-xs text-muted-foreground">
                Item especial entra no total do contrato, mas não na base da comissão. No orçamento, cada item pode ser marcado ou desmarcado à mão; as palavras abaixo só servem de sugestão quando o nome do ambiente tem uma delas (palavra inteira, sem ligar para acento ou maiúscula). Deixe vazio para não sugerir nada.
              </p>
              <Field label="Palavras que sugerem item especial (separe por vírgula)">
                <Textarea rows={2} value={keywords ?? ""} onChange={(e) => setKeywords(e.target.value)} placeholder="metalon, vidro, vidros, espelho, laca, iluminação" />
              </Field>
              {keywordList.some((k) => k.length > 40) && <p className="text-xs text-destructive">Cada palavra pode ter no máximo 40 caracteres.</p>}
              {keywordList.length > 50 && <p className="text-xs text-destructive">No máximo 50 palavras.</p>}
              <div className="space-y-1">
                <p className="text-xs font-medium">Preço do item especial</p>
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={c.specialItems?.commissionInPrice ?? true} onChange={() => setC({ ...c, specialItems: { keywords: keywordList, commissionInPrice: true } })} />
                  <span>Leva o % de comissão como os demais itens <span className="text-xs text-muted-foreground">— o preço do cliente não muda; a comissão que deixa de ser paga fica no resultado da loja</span></span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={c.specialItems?.commissionInPrice === false} onChange={() => setC({ ...c, specialItems: { keywords: keywordList, commissionInPrice: false } })} />
                  <span>Sem o % de comissão <span className="text-xs text-muted-foreground">— o item especial sai mais barato para o cliente (só mark-up, frete e imposto)</span></span>
                </label>
                <p className="text-xs text-muted-foreground">Vale para orçamentos calculados daqui em diante; os já salvos só mudam se forem editados.</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="font-medium">Financeiras e cartão</p>
              {c.financingPlans.length === 0 && <p className="text-xs text-muted-foreground">Nenhum plano. Ex.: "Santander 19x sem entrada", 19 parcelas, taxa retida 12%.</p>}
              {c.financingPlans.map((p, i) => {
                const upd = (patch: Partial<FinancingPlan>) => setC({ ...c, financingPlans: c.financingPlans.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={i} className="grid grid-cols-2 gap-2 rounded border p-2 sm:grid-cols-[1.6fr_1fr_70px_80px_auto_32px] sm:items-end">
                    <Field label="Nome"><Input value={p.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
                    <Field label="Tipo">
                      <Select value={p.method} onValueChange={(v) => upd({ method: v as FinancingPlan["method"] })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="FINANCEIRA">Financeira</SelectItem><SelectItem value="CARTAO">Cartão</SelectItem></SelectContent>
                      </Select>
                    </Field>
                    <Field label="Parcelas"><NumInput value={p.installments} onChange={(v) => upd({ installments: Math.round(v) })} /></Field>
                    <Field label="Taxa %"><NumInput value={p.feePercent} onChange={(v) => upd({ feePercent: v })} /></Field>
                    <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" checked={p.requiresDownPayment} onChange={(e) => upd({ requiresDownPayment: e.target.checked })} /> exige entrada</label>
                    <Button variant="ghost" size="icon" aria-label="Remover" onClick={() => setC({ ...c, financingPlans: c.financingPlans.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                );
              })}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setC({ ...c, financingPlans: [...c.financingPlans, { id: `plano-${Date.now().toString(36)}`, name: "", method: "FINANCEIRA", installments: 10, feePercent: 0, requiresDownPayment: false }] })}
              >
                <Plus className="mr-1 h-4 w-4" /> Plano
              </Button>
            </div>

            <div className="space-y-2">
              <p className="font-medium">Orçamento em PDF (modelo da loja)</p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-[1.4fr_1fr_90px]">
                <Field label="Fornecedor"><Input value={c.document.supplier} onChange={(e) => setC({ ...c, document: { ...c.document, supplier: e.target.value } })} /></Field>
                <Field label="Linha"><Input value={c.document.line} onChange={(e) => setC({ ...c, document: { ...c.document, line: e.target.value } })} /></Field>
                <Field label="Prazo (dias)"><NumInput value={c.document.deliveryDays} onChange={(v) => setC({ ...c, document: { ...c.document, deliveryDays: Math.max(1, Math.round(v)) } })} /></Field>
              </div>
              <Field label="Prazo de entrega (texto)"><Input value={c.document.deliveryText} onChange={(e) => setC({ ...c, document: { ...c.document, deliveryText: e.target.value } })} /></Field>
              <Field label="Observação obrigatória (garantia) — sai em todo orçamento">
                <Input value={c.document.mandatoryNote} onChange={(e) => setC({ ...c, document: { ...c.document, mandatoryNote: e.target.value } })} />
              </Field>
              <Field label="Atalhos de observação — uma por linha (não saem sozinhos; o vendedor escolhe no orçamento)">
                <Textarea rows={7} value={c.document.notes.join("\n")} onChange={(e) => setC({ ...c, document: { ...c.document, notes: e.target.value.split("\n") } })} />
              </Field>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!c || save.isPending || keywordList.length > 50 || keywordList.some((k) => k.length > 40)} onClick={() => save.mutate()}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NumInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(toField(value) || "0");
  return (
    <Input
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}

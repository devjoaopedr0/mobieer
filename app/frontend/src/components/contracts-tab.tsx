import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { FileDown, Loader2, PencilLine, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useContractFlow, type ContractPayload } from "@/components/contract-flow";
import { quoteContractPayload, type QuoteForContract } from "@/components/quote-contract";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/errors";
import { formatCurrency, formatDate } from "@/lib/utils";
import { apiDownload, apiGet, apiOpen, apiPatch, apiPost } from "@/services/api";

type Ref = { id: string; name: string };
type Contract = {
  id: string;
  number: string | null;
  title: string;
  version: number;
  createdAt: string;
  signatureStatus: "NOT_REQUIRED" | "PENDING" | "SIGNED";
  signatures: number;
  visibleToClient: boolean;
  templateId: string | null;
  client: Ref;
  project: { id: string; code: string; name: string } | null;
  quote: { id: string; number: string; version: number; status: string } | null;
  edited: boolean;
  /** REPLACED: o orçamento tem outra versão aceita */
  state: "ACTIVE" | "REPLACED" | "CANCELLED";
  cancelReason: string | null;
  /** contrato de um ambiente só; null = todos */
  room: string | null;
  /** trocado: inteiro × por ambiente */
  swapped: boolean;
};
type Pending = { id: string; /** contratos por ambiente começados: os que faltam */ missingRooms: string[]; number: string; version: number; total: number; approvedAt: string | null; client: Ref; project: { id: string; code: string; name: string } | null };

function Signature({ c }: { c: Contract }) {
  if (c.state === "CANCELLED") return <Badge variant="danger" title={c.cancelReason ?? undefined}>Cancelado</Badge>;
  if (c.state === "REPLACED") return <Badge variant="muted" title={c.swapped ? (c.room ? "Trocado pelo contrato com todos os ambientes" : "Trocado pelos contratos por ambiente") : "O orçamento tem outra versão aceita: gere o contrato dela"}>{c.swapped ? "Substituído" : "Versão substituída"}</Badge>;
  if (c.signatureStatus === "SIGNED") return <Badge variant="success">Assinado</Badge>;
  if (c.signatureStatus === "PENDING") return <Badge variant="warning">{c.signatures ? `${c.signatures} assinatura(s), falta(m) outra(s)` : "Aguardando assinaturas"}</Badge>;
  return <Badge variant="muted">Sem assinatura</Badge>;
}

/** Cancela o contrato: com venda aceita, cancela pelo orçamento (tira as parcelas do financeiro); sem venda, só o contrato. */
function CancelContract({ c }: { c: Contract }) {
  const qc = useQueryClient();
  const sale = c.quote?.status === "APPROVED" ? c.quote : null;
  const run = useMutation({
    mutationFn: (reason: string) =>
      sale
        ? apiPatch<{ message: string }>(`/commercial/quotes/${sale.id}/status`, { status: "CANCELLED", reason })
        : apiPost<{ message: string }>(`/templates/contracts/${c.id}/cancel`, { reason }),
    onSuccess: (r) => {
      toast.success(r.message);
      for (const key of ["contracts", "quotes", "quote", "finance"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível cancelar o contrato")),
  });
  const start = () => {
    const what = `Contrato ${c.number ?? ""} de ${c.client.name}`;
    const effect = sale
      ? `${c.room ? `Este contrato é só do ambiente ${c.room}, mas cancelar desfaz a venda inteira, com todos os ambientes. ` : ""}A venda ${sale.number} também será cancelada e os lançamentos dela saem do financeiro.`
      : "Este contrato não tem venda aceita ligada a ele. O financeiro não muda.";
    const reason = prompt(`${what}\n${effect}\n\nMotivo do cancelamento:`);
    if (reason === null) return;
    if (!reason.trim()) return void toast.error("Cancelamento não feito: informe o motivo");
    run.mutate(reason.trim());
  };
  return (
    <Button size="sm" variant="ghost" className="text-destructive" disabled={run.isPending} onClick={start}>
      <XCircle className="mr-1 h-4 w-4" /> Cancelar
    </Button>
  );
}

/** Reabre o contrato no editor (do jeito que ficou) e gera a versão corrigida, com o mesmo número. */
function EditContract({ c }: { c: Contract }) {
  // contrato de orçamento: o pagamento e o total saem do orçamento, como na hora de gerar
  const payload = useRef<ContractPayload>({ clientId: c.client.id, projectId: c.project?.id ?? null, visibleToClient: true });
  const flow = useContractFlow({ templateId: c.templateId, payload: () => payload.current });
  const start = async () => {
    try {
      if (c.quote) payload.current = quoteContractPayload((await apiGet<{ data: QuoteForContract }>(`/commercial/quotes/${c.quote.id}`)).data, c.room);
      flow.start();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível abrir o orçamento deste contrato"));
    }
  };
  return (
    <>
      <Button size="sm" variant="outline" disabled={!c.templateId || flow.opening} title={c.templateId ? undefined : "O modelo deste contrato foi apagado"} onClick={() => void start()}>
        {flow.opening ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PencilLine className="mr-1 h-4 w-4" />} Editar
      </Button>
      {flow.editor}
    </>
  );
}

/**
 * Aba Contratos do comercial: o passo "Contrato" do caminho do cliente abre
 * aqui. Lista o contrato atual de cada cliente/projeto, para abrir o PDF ou
 * corrigir (pagamento, cláusulas) e gerar de novo, e os aceites ainda sem contrato.
 */
export function ContractsTab() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ["contracts"], queryFn: () => apiGet<{ data: { contracts: Contract[]; pending: Pending[] } }>("/templates/contracts").then((r) => r.data) });
  const open = (c: Contract) => apiOpen(`/documents/${c.id}/download`).catch((e) => toast.error(errorMessage(e, "Não foi possível abrir o PDF")));
  if (q.isLoading) return <p className="p-6 text-sm text-muted-foreground">Carregando contratos…</p>;
  if (!q.data) return <p className="p-6 text-sm text-destructive">{errorMessage(q.error, "Não foi possível carregar os contratos")}</p>;
  const { contracts, pending } = q.data;
  const thisYear = new Date().getFullYear();
  const report = (year: number) =>
    apiDownload(`/commercial/quotes/annual-report?year=${year}`, `contratos-fechados-${year}.csv`).catch((e) => toast.error(errorMessage(e, "Não foi possível gerar o relatório")));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Contratos gerados</CardTitle>
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground">Relatório anual dos contratos fechados:</span>
              {[thisYear - 1, thisYear].map((y) => (
                <Button key={y} size="sm" variant="outline" title={`Planilha com as vendas fechadas em ${y}, mês a mês, com total do ano`} onClick={() => void report(y)}>
                  <FileDown className="mr-1 h-4 w-4" /> {y}
                </Button>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Editar reabre o texto do jeito que ficou (forma de pagamento, parcelas, cláusulas). Ao gerar de novo, o número continua o mesmo e a versão anterior sai do portal do cliente.</p>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {contracts.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">Nenhum contrato gerado ainda. No orçamento aceito, use "Gerar ou editar contrato".</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nº</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Orçamento</TableHead>
                  <TableHead>Gerado em</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {contracts.map((c) => (
                  <TableRow key={c.id} className={c.state === "ACTIVE" ? undefined : "text-muted-foreground"}>
                    <TableCell className="whitespace-nowrap font-medium">
                      {c.number ?? "—"}
                      {c.version > 1 && <span className="ml-1 text-xs text-muted-foreground">v{c.version}</span>}
                    </TableCell>
                    <TableCell>
                      <p>{c.client.name}</p>
                      {c.room && <p className="text-xs font-medium">Só o ambiente: {c.room}</p>}
                      {c.project && <p className="text-xs text-muted-foreground">{c.project.code} · {c.project.name}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {c.quote ? <Link to={`/comercial/orcamentos/${c.quote.id}`} className="hover:underline">{c.quote.number}{c.quote.version > 1 ? ` v${c.quote.version}` : ""}</Link> : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDate(c.createdAt)}
                      {c.edited && <p className="text-xs text-muted-foreground">texto corrigido salvo</p>}
                    </TableCell>
                    <TableCell><Signature c={c} /></TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => void open(c)}><FileDown className="mr-1 h-4 w-4" /> Abrir PDF</Button>
                        {c.state === "ACTIVE" && can("documents.manage") && <EditContract c={c} />}
                        {c.state === "ACTIVE" && can("commercial.quotes.accept") && <CancelContract c={c} />}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {pending.length > 0 && (
        <Card>
          <CardHeader className="py-3"><CardTitle className="text-base">Aceitos ainda sem contrato</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Orçamento</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Aceito em</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.number}{p.version > 1 ? ` v${p.version}` : ""}</TableCell>
                    <TableCell>
                      <p>{p.client.name}</p>
                      {p.missingRooms.length > 0 && <p className="text-xs text-muted-foreground">Falta o contrato de: {p.missingRooms.join(", ")}</p>}
                    </TableCell>
                    <TableCell className="text-right">{formatCurrency(p.total)}</TableCell>
                    <TableCell>{p.approvedAt ? formatDate(p.approvedAt) : "—"}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" asChild><Link to={`/comercial/orcamentos/${p.id}`}>Gerar contrato</Link></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

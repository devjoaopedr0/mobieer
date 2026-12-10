import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PaymentPartsEditor, emptyPart, partsPayload, type PartForm } from "@/components/payment-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { cn, formatCurrency } from "@/lib/utils";
import { apiGet, apiPost } from "@/services/api";

type FinancingPlan = { id: string; name: string; method: "CARTAO" | "FINANCEIRA"; installments: number; feePercent: number };
const dayBR = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/**
 * Muda a forma de pagamento do que ainda falta receber de um contrato aceito:
 * o que foi pago fica, as parcelas em aberto são refeitas no financeiro (com as
 * comissões acompanhando). Usado no orçamento e no editor do contrato.
 */
export function RepaymentButton({ quote, onChanged, label = "Alterar pagamento das parcelas em aberto", note }: {
  quote: { id: string; number?: string; version?: number };
  onChanged: () => void | Promise<void>;
  label?: string;
  /** texto no fim da janela; sem ele, o aviso de gerar o contrato de novo */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState<PartForm[]>([]);
  type Planned = { type: "RECEITA" | "DESPESA"; category: string; amount: number; dueDay: string; description: string };
  type Preview = { paidBefore: number; remaining: number; removed: { receivables: number; fees: number; commissions: number }; create: Planned[]; financingFee: number; text: string };
  const [preview, setPreview] = useState<Preview | null>(null);
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ["quotes", "config"], queryFn: () => apiGet<{ data: { financingPlans: FinancingPlan[] } }>("/commercial/quotes/config"), enabled: open });
  const state = useQuery({
    queryKey: ["quote-repayment", quote.id],
    queryFn: () => apiGet<{ data: { hasFinance: boolean; total: number; paidBefore: number; remaining: number; rows: { id: string; amount: number; dueDate: string; description: string | null; locked: boolean }[] } }>(`/commercial/quotes/${quote.id}/repayment`),
    enabled: open,
    staleTime: 0,
  });
  const s = state.data?.data;
  useEffect(() => {
    if (open && s && !parts.length && s.remaining > 0) setParts([emptyPart("PIX", s.remaining)]);
  }, [open, s, parts.length]);
  const send = useMutation({
    mutationFn: (dryRun: boolean) => apiPost<{ data: Preview; message: string }>(`/commercial/quotes/${quote.id}/repayment`, { parts: partsPayload(parts), dryRun }),
    onSuccess: async (r, dryRun) => {
      if (dryRun) return setPreview(r.data);
      toast.success(r.message);
      setOpen(false);
      setParts([]);
      setPreview(null);
      qc.invalidateQueries({ queryKey: ["quote-repayment", quote.id] });
      await onChanged();
    },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível refazer o pagamento")),
  });
  const close = () => { setOpen(false); setParts([]); setPreview(null); };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>Alterar pagamento{quote.number ? ` — ${quote.number}${(quote.version ?? 1) > 1 ? ` v${quote.version}` : ""}` : ""}</DialogTitle></DialogHeader>
          {state.isLoading || !s ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : !s.hasFinance ? (
            <p className="text-sm">Este contrato ainda não tem parcelas no financeiro: o orçamento não foi aceito ou o aceite não lançou as parcelas. Antes do aceite, mude a forma de pagamento no próprio orçamento.</p>
          ) : s.remaining <= 0 ? (
            <p className="text-sm">Todas as parcelas deste contrato já foram pagas.</p>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-md bg-muted p-2"><p className="text-xs text-muted-foreground">Total do contrato</p><p className="font-semibold">{formatCurrency(s.total)}</p></div>
                <div className="rounded-md bg-muted p-2"><p className="text-xs text-muted-foreground">Já recebido (fica como está)</p><p className="font-semibold">{formatCurrency(s.paidBefore)}</p></div>
                <div className="rounded-md bg-primary/10 p-2"><p className="text-xs text-muted-foreground">Saldo a refazer</p><p className="font-semibold">{formatCurrency(s.remaining)}</p></div>
              </div>
              <details className="rounded-md border p-2">
                <summary className="cursor-pointer text-xs font-medium">Parcelas de hoje ({s.rows.length})</summary>
                <ul className="mt-2 divide-y text-xs">
                  {s.rows.map((r) => (
                    <li key={r.id} className="flex justify-between gap-2 py-1">
                      <span className={cn("min-w-0 truncate", r.locked && "text-muted-foreground")}>{r.description}{r.locked ? " · paga (fica)" : " · em aberto (sai)"}</span>
                      <span className="shrink-0 tabular-nums">{dayBR(r.dueDate)} · {formatCurrency(r.amount)}</span>
                    </li>
                  ))}
                </ul>
              </details>
              <div className="space-y-1">
                <p className="font-medium">Como o saldo vai ser pago</p>
                <PaymentPartsEditor parts={parts} onChange={(p) => { setParts(p); setPreview(null); }} total={s.remaining} plans={config.data?.data.financingPlans ?? []} today={new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" })} />
              </div>
              {preview && (
                <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
                  <p className="font-medium">Como fica: {preview.text}</p>
                  <p className="text-xs text-muted-foreground">
                    Saem {preview.removed.receivables} parcela(s) em aberto, {preview.removed.fees} taxa(s) e {preview.removed.commissions} lançamento(s) de comissão em aberto. As comissões continuam com o mesmo valor, agora acompanhando as parcelas novas.
                  </p>
                  <FinanceList rows={preview.create.map((e, i) => ({ key: String(i), type: e.type, description: e.description, day: e.dueDay, amount: e.amount }))} />
                </div>
              )}
              <p className="text-xs text-muted-foreground">{note ?? "Depois de gravar, gere o contrato de novo: ele sai como revisão (ex.: 377-1) com as parcelas novas e o aviso de que substitui o anterior."}</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>Cancelar</Button>
            {s?.hasFinance && s.remaining > 0 && (
              preview ? (
                <Button disabled={send.isPending} onClick={() => send.mutate(false)}>{send.isPending ? "Gravando…" : "Gravar novo pagamento"}</Button>
              ) : (
                <Button disabled={send.isPending || !parts.length} onClick={() => send.mutate(true)}>{send.isPending ? "Calculando…" : "Ver como fica"}</Button>
              )
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function FinanceList({ rows }: { rows: { key: string; type: "RECEITA" | "DESPESA"; description: string | null; day: string; amount: number; status?: string }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nada a lançar.</p>;
  return (
    <ul className="divide-y text-sm">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center justify-between gap-3 py-1.5">
          <span className="min-w-0">
            <span className="block truncate">{r.description}</span>
            <span className="text-xs text-muted-foreground">vence {dayBR(r.day)}{r.status ? ` · ${r.status === "PAGO" ? "pago" : "pendente"}` : ""}</span>
          </span>
          <span className={`shrink-0 font-medium ${r.type === "RECEITA" ? "text-success" : "text-destructive"}`}>
            {r.type === "RECEITA" ? "+" : "-"} {formatCurrency(r.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

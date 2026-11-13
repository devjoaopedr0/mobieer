import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn, formatCurrency } from "@/lib/utils";

/**
 * Pagamento em mais de uma forma (backend: payment-parts.rules.ts): cada parte
 * com forma, valor, plano, parcelas, taxa e primeiro vencimento. A soma precisa
 * fechar no valor a pagar — a tela mostra quanto falta ou passa.
 */
export const PART_METHODS = ["PIX", "AVISTA", "BOLETO", "CARTAO", "FINANCEIRA"] as const;
export type PartMethod = (typeof PART_METHODS)[number];
export const PART_LABEL: Record<PartMethod, string> = { PIX: "PIX", AVISTA: "À vista (dinheiro/transferência)", BOLETO: "Boleto", CARTAO: "Cartão de crédito", FINANCEIRA: "Financeira" };
export type PaymentPart = { method: PartMethod; amount: number; installments: number; feePercent: number; planId: string | null; planName: string | null; firstDueDay: string | null };
export type PartForm = { method: PartMethod; amount: string; planId: string; installments: string; feePercent: string; firstDueDay: string };
type Plan = { id: string; name: string; method: "CARTAO" | "FINANCEIRA"; installments: number; feePercent: number };

const parse = (v: string) => {
  const n = Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const toField = (n: number) => (n ? n.toFixed(2).replace(".", ",") : "");
const single = (m: PartMethod) => m === "PIX" || m === "AVISTA" || m === "FINANCEIRA";
const hasFee = (m: PartMethod) => m === "CARTAO" || m === "FINANCEIRA";

export const emptyPart = (method: PartMethod = "PIX", amount = 0): PartForm => ({ method, amount: toField(amount), planId: "", installments: "1", feePercent: "", firstDueDay: "" });
export const partsFromSaved = (parts: PaymentPart[] | null | undefined): PartForm[] =>
  (parts ?? []).map((p) => ({ method: p.method, amount: toField(p.amount), planId: p.planId ?? "", installments: String(p.installments), feePercent: p.feePercent ? String(p.feePercent).replace(".", ",") : "", firstDueDay: p.firstDueDay ?? "" }));
export const partsPayload = (parts: PartForm[]) =>
  parts.map((p) => ({ method: p.method, amount: parse(p.amount), planId: p.planId || null, installments: Math.max(1, Math.round(parse(p.installments)) || 1), feePercent: parse(p.feePercent), firstDueDay: p.firstDueDay || null }));
export const partsSum = (parts: PartForm[]) => Math.round(parts.reduce((s, p) => s + parse(p.amount), 0) * 100) / 100;

export function PaymentPartsEditor({ parts, onChange, total, plans, disabled, today }: { parts: PartForm[]; onChange: (parts: PartForm[]) => void; total: number; plans: Plan[]; disabled?: boolean; today?: string }) {
  const upd = (i: number, patch: Partial<PartForm>) => onChange(parts.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const left = Math.round((total - partsSum(parts)) * 100) / 100;
  return (
    <div className="space-y-2">
      {parts.map((p, i) => {
        const plan = plans.find((x) => x.id === p.planId) ?? null;
        const n = plan ? plan.installments : single(p.method) ? 1 : Math.max(1, Math.round(parse(p.installments)) || 1);
        return (
          <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2 sm:grid-cols-[1.3fr_1fr_1.2fr_70px_80px_1fr_32px] sm:items-end">
            <div className="space-y-1">
              <Label className="text-xs">Forma {parts.length > 1 ? i + 1 : ""}</Label>
              <select disabled={disabled} aria-label={`Forma ${i + 1}`} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={p.method} onChange={(e) => upd(i, { method: e.target.value as PartMethod, planId: "", installments: single(e.target.value as PartMethod) ? "1" : p.installments })}>
                {PART_METHODS.map((m) => <option key={m} value={m}>{PART_LABEL[m]}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Valor (R$)</Label>
              <Input disabled={disabled} inputMode="decimal" placeholder="0,00" value={p.amount} onChange={(e) => upd(i, { amount: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Plano</Label>
              {hasFee(p.method) ? (
                <select disabled={disabled} aria-label={`Plano da forma ${i + 1}`} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={p.planId} onChange={(e) => upd(i, { planId: e.target.value })}>
                  <option value="">Sem plano (informar)</option>
                  {plans.filter((x) => x.method === p.method).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              ) : <p className="h-9 pt-2 text-xs text-muted-foreground">—</p>}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Parcelas</Label>
              <Input disabled={disabled || single(p.method) || !!plan} inputMode="numeric" value={single(p.method) ? "1" : plan ? String(plan.installments) : p.installments} onChange={(e) => upd(i, { installments: e.target.value.replace(/\D/g, "") })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Taxa (%)</Label>
              <Input disabled={disabled || !hasFee(p.method) || !!plan} inputMode="decimal" placeholder="0" value={!hasFee(p.method) ? "" : plan ? String(plan.feePercent).replace(".", ",") : p.feePercent} onChange={(e) => upd(i, { feePercent: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{single(p.method) && p.method !== "FINANCEIRA" ? "Data" : "1º vencimento"} (opcional)</Label>
              <Input disabled={disabled} type="date" min={today} value={p.firstDueDay} onChange={(e) => upd(i, { firstDueDay: e.target.value })} />
            </div>
            {!disabled && parts.length > 1 ? (
              <Button variant="ghost" size="icon" aria-label={`Remover forma ${i + 1}`} onClick={() => onChange(parts.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
            ) : <span />}
            {n > 1 && parse(p.amount) > 0 && <p className="col-span-full text-xs text-muted-foreground">{n}x de {formatCurrency(Math.round((parse(p.amount) / n) * 100) / 100)}</p>}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {!disabled && parts.length < 10 && (
          <Button type="button" size="sm" variant="outline" onClick={() => onChange([...parts, emptyPart("BOLETO", left > 0 ? left : 0)])}><Plus className="mr-1 h-4 w-4" /> Outra forma</Button>
        )}
        {!disabled && left !== 0 && parts.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => upd(parts.length - 1, { amount: toField(Math.max(0, parse(parts[parts.length - 1].amount) + left)) })}>
            Ajustar a última para fechar
          </Button>
        )}
        <span className={cn("ml-auto text-xs font-medium", left === 0 ? "text-success" : "text-destructive")}>
          {left === 0 ? `Fecha em ${formatCurrency(total)}` : left > 0 ? `Falta distribuir ${formatCurrency(left)}` : `Passou ${formatCurrency(-left)} do valor`}
        </span>
      </div>
    </div>
  );
}

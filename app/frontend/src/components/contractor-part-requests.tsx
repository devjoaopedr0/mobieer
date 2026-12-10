import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiGet, apiPost } from "@/services/api";
import { errorMessage } from "@/lib/errors";

type Project = { id: string; code: string; name: string; clientName: string };
type Row = {
  id: string; number: string; title: string; status: string; statusLabel: string; roomLabel: string | null;
  refusalReason: string | null; createdAt: string; itemCount: number; project: { code: string; name: string } | null;
};
type Piece = { name: string; quantity: string; length: string; width: string; thickness: string; module: string; withModule: boolean };

const emptyPiece = (): Piece => ({ name: "", quantity: "1", length: "", width: "", thickness: "", module: "", withModule: false });
const num = (s: string) => (s.trim() ? Number(s.replace(",", ".")) : null);
const DONE = ["CONCLUIDA", "RECUSADA", "CANCELADA"];

/**
 * Pedido de peças pela área do montador: só o que ele sabe na obra
 * (peça, quantidade, comprimento, largura, espessura e, se precisar, o módulo).
 * Vira uma solicitação de peças já enviada para análise; daí segue para a fábrica.
 */
export function ContractorPartRequests({ projects, rooms }: { projects: Project[]; rooms: Record<string, string[]> }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["me-contractor", "part-requests"], queryFn: () => apiGet<{ data: Row[] }>("/me/contractor/part-requests") });
  const [projectId, setProjectId] = useState("");
  const [room, setRoom] = useState("");
  const [title, setTitle] = useState("");
  const [pieces, setPieces] = useState<Piece[]>([emptyPiece()]);
  const patch = (i: number, p: Partial<Piece>) => setPieces((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const filled = pieces.filter((p) => p.name.trim());

  const send = useMutation({
    mutationFn: async () => {
      const r = await apiPost<{ data: { id: string; number: string } }>("/parts", {
        title: title.trim() || "Pedido de peças pelo montador",
        roomLabel: room.trim() || null,
        projectId: projectId || null,
        items: filled.map((p) => ({
          name: p.name.trim(),
          quantity: Math.max(1, Number(p.quantity) || 1),
          height: num(p.length), // comprimento da peça
          width: num(p.width),
          thickness: num(p.thickness),
          notes: p.withModule && p.module.trim() ? `Módulo: ${p.module.trim()}` : null,
        })),
      });
      await apiPost(`/parts/${r.data.id}/status`, { status: "ENVIADA" });
      return r.data.number;
    },
    onSuccess: (n) => {
      toast.success(`Pedido ${n} enviado para análise`);
      setTitle(""); setPieces([emptyPiece()]);
      void qc.invalidateQueries({ queryKey: ["me-contractor", "part-requests"] });
    },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível enviar o pedido")),
  });

  const roomOptions = projectId ? rooms[projectId] ?? [] : [];
  const rows = list.data?.data ?? [];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Pedir peça</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Obra</Label>
              <select className="h-10 w-full rounded-md border bg-background px-2" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Escolha a obra</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.clientName} · {p.code}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label>Ambiente</Label>
              <Input list="cpr-rooms" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Cozinha, suíte…" />
              <datalist id="cpr-rooms">{roomOptions.map((r) => <option key={r} value={r} />)}</datalist>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>O que aconteceu (opcional)</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Porta veio com medida errada" />
            </div>
          </div>

          {pieces.map((p, i) => (
            <div key={i} className="space-y-2 rounded-md border p-3">
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1"><Label className="text-xs">Peça</Label><Input value={p.name} onChange={(e) => patch(i, { name: e.target.value })} placeholder="Porta, prateleira, lateral…" /></div>
                <div className="w-20 space-y-1"><Label className="text-xs">Qtd.</Label><Input inputMode="numeric" value={p.quantity} onChange={(e) => patch(i, { quantity: e.target.value })} /></div>
                {pieces.length > 1 && <Button size="icon" variant="ghost" aria-label="Tirar peça" onClick={() => setPieces((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1"><Label className="text-xs">Comprimento (mm)</Label><Input inputMode="decimal" value={p.length} onChange={(e) => patch(i, { length: e.target.value })} /></div>
                <div className="space-y-1"><Label className="text-xs">Largura (mm)</Label><Input inputMode="decimal" value={p.width} onChange={(e) => patch(i, { width: e.target.value })} /></div>
                <div className="space-y-1"><Label className="text-xs">Espessura (mm)</Label><Input inputMode="decimal" value={p.thickness} onChange={(e) => patch(i, { thickness: e.target.value })} /></div>
              </div>
              {p.withModule ? (
                <div className="space-y-1"><Label className="text-xs">Módulo</Label><Input value={p.module} onChange={(e) => patch(i, { module: e.target.value })} placeholder="Aéreo 2, gaveteiro…" /></div>
              ) : (
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => patch(i, { withModule: true })}>+ informar o módulo</button>
              )}
            </div>
          ))}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setPieces((l) => [...l, emptyPiece()])}><Plus className="mr-1 h-4 w-4" />Outra peça</Button>
            <Button size="sm" className="ml-auto" disabled={!projectId || !filled.length || send.isPending} onClick={() => send.mutate()}>
              {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Enviar pedido
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Fotos e detalhes podem ser colocados depois em Solicitação de peças.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Meus pedidos</CardTitle></CardHeader>
        <CardContent className="p-0">
          {list.isLoading ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
            : !rows.length ? <p className="px-4 pb-4 text-sm text-muted-foreground">Nenhum pedido ainda.</p>
            : (
              <ul className="divide-y text-sm">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <span className="font-medium">{r.number}</span>
                    <span className="min-w-0 flex-1 truncate">{r.title}{r.roomLabel ? ` · ${r.roomLabel}` : ""}{r.project ? ` · ${r.project.code}` : ""} <span className="text-xs text-muted-foreground">({r.itemCount} {r.itemCount === 1 ? "peça" : "peças"})</span></span>
                    <Badge variant={r.status === "RECUSADA" ? "danger" : DONE.includes(r.status) ? "secondary" : "warning"}>{r.statusLabel}</Badge>
                    {r.refusalReason && <p className="w-full text-xs text-destructive">Motivo: {r.refusalReason}</p>}
                  </li>
                ))}
              </ul>
            )}
        </CardContent>
      </Card>
    </div>
  );
}

import { PROFILE_COLORS, PROFILE_KINDS, parseProfile, profileDescription } from "@/features/requisitions/profile";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, Camera, ClipboardList, Columns3, FileText, List, Loader2, Paperclip, Plus, Printer, Search, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { RequisitionStatusBadge } from "@/components/badges";
import { KpiCard } from "@/components/kpi-card";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Pagination } from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, TableSkeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ProductPicker } from "@/features/stock/product-picker";
import { LabelPhotoDialog, ProjectPicker, RoomInput, roomSuggestions, SUPPLY_TYPES } from "@/features/requisitions/requisition-parts";
import { useAuth } from "@/hooks/use-auth";
import { formatDate } from "@/lib/utils";
import { apiDownload, apiGet, apiPatch, apiPost, apiPostForm, apiUpload } from "@/services/api";
import type { Paginated, Product, Requisition, RequisitionLabelSuggestion, RequisitionPriority, RequisitionProjectOption, RequisitionStatus, Unit } from "@/types";

type Indicators = { open: number; inReview: number; waitingMaterial: number; released: number; inCutting: number; inspection: number; completed: number; overdue: number };
// length = comprimento, width = largura, thickness = espessura
type PieceForm = { room: string; supplyType: string; description: string; material: string; product: Pick<Product, "id" | "name" | "code" | "unit"> | null; thickness: string; length: string; width: string; quantity: string; unit: Unit; edgeFinish: string; note: string; observation: string; pieceCode: string; moduleRef: string; cutPlanRef: string; labelPhotoId: string | null; /** tipo do perfil (Cava, Gola…), quando a peça é perfil */ profileKind: string };
/** na requisição de peças: esta linha é um perfil? */
const isProfile = (piece: Pick<PieceForm, "supplyType">) => piece.supplyType === "PERFIL";
type AttachmentForm = { name: string; url: string; mimeType?: string; size?: number };
/** Prévia da lista de compras lida no backend: nada é gravado antes da conferência. */
type ShoppingRow = { description: string; supplyType: string; quantity: number; unit: Unit; material: string | null; length: number | null; width: number | null; thickness: number | null; edgeFinish: string | null; room: string | null; note: string | null; observation: string | null; raw: string; page: number; line: number; warnings: string[] };
type ShoppingPreview = { items: ShoppingRow[]; warnings: string[]; groups: string[]; lines: number; fileName: string };
const emptyPiece = (): PieceForm => ({ room: "", supplyType: "INSUMO", description: "", material: "", product: null, thickness: "", length: "", width: "", quantity: "1", unit: "UNIT", edgeFinish: "", note: "", observation: "", pieceCode: "", moduleRef: "", cutPlanRef: "", labelPhotoId: null, profileKind: "" });
const statuses: { value: string; label: string }[] = [{ value: "ALL", label: "Todos os status" }, { value: "DRAFT", label: "Rascunho" }, { value: "REQUESTED", label: "Solicitada" }, { value: "IN_REVIEW", label: "Em análise" }, { value: "WAITING_MATERIAL", label: "Aguardando material" }, { value: "RELEASED", label: "Liberada" }, { value: "IN_CUTTING", label: "Em corte" }, { value: "INSPECTION", label: "Conferência" }, { value: "COMPLETED", label: "Concluída" }, { value: "CANCELLED", label: "Cancelada" }];
const priorities: { value: RequisitionPriority; label: string }[] = [{ value: "LOW", label: "Baixa" }, { value: "NORMAL", label: "Normal" }, { value: "HIGH", label: "Alta" }, { value: "URGENT", label: "Urgente" }];
const priorityLabel: Record<RequisitionPriority, string> = { LOW: "Baixa", NORMAL: "Normal", HIGH: "Alta", URGENT: "Urgente" };
const units: { value: Unit; label: string }[] = [{ value: "UNIT", label: "Unidade" }, { value: "METER", label: "Metro" }, { value: "ROLL", label: "Rolo" }, { value: "BOX", label: "Caixa" }, { value: "PACKAGE", label: "Pacote" }, { value: "PAIR", label: "Par" }, { value: "LITER", label: "Litro" }, { value: "KILO", label: "Quilo" }];
/** hoje, para a DATA PEDIDO já vir preenchida */
const todayField = () => new Date().toLocaleDateString("en-CA");

export function RequisitionsPage() {
  const { can } = useAuth(); const navigate = useNavigate(); const queryClient = useQueryClient();
  const [page, setPage] = useState(1); const [search, setSearch] = useState(""); const [status, setStatus] = useState("ALL"); const [priorityFilter, setPriorityFilter] = useState("ALL"); const [sort, setSort] = useState("newest"); const [myOnly, setMyOnly] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false); const [pickerIndex, setPickerIndex] = useState<number | null>(null); const [pieces, setPieces] = useState<PieceForm[]>([emptyPiece()]);
  const [attachments, setAttachments] = useState<AttachmentForm[]>([]);
  const [isDraggingAttachment, setIsDraggingAttachment] = useState(false);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [kindFilter, setKindFilter] = useState("ALL"); const [formKind, setFormKind] = useState<"PECAS" | "INSUMOS">("PECAS"); const supply = formKind === "INSUMOS";
  const [sector, setSector] = useState(""); const [clientName, setClientName] = useState(""); const [projectReference, setProjectReference] = useState(""); const [priority, setPriority] = useState<RequisitionPriority>("NORMAL"); const [orderedAt, setOrderedAt] = useState(todayField); const [neededAt, setNeededAt] = useState(""); const [note, setNote] = useState("");
  // obra: projeto cadastrado (os ambientes dele aparecem no campo Ambiente)
  const [project, setProject] = useState<RequisitionProjectOption | null>(null); const [labelFor, setLabelFor] = useState<number | null>(null);
  // lista de compras em PDF: prévia obrigatória antes de virar requisição
  const [importOpen, setImportOpen] = useState(false); const [importFile, setImportFile] = useState<File | null>(null); const [preview, setPreview] = useState<ShoppingPreview | null>(null); const [reading, setReading] = useState(false); const [importProject, setImportProject] = useState<RequisitionProjectOption | null>(null);
  const rooms = project?.rooms.map((r) => r.name) ?? [];

  const query = useQuery({ queryKey: ["requisitions", page, search, status, priorityFilter, sort, myOnly, kindFilter], queryFn: () => apiGet<Paginated<Requisition[]>>("/requisitions", { page, perPage: 15, kind: kindFilter === "ALL" ? undefined : kindFilter, search: search || undefined, status: status === "ALL" ? undefined : status, priority: priorityFilter === "ALL" ? undefined : priorityFilter, sort, my: myOnly ? "true" : undefined }) });
  const indicators = useQuery({ queryKey: ["requisition-indicators"], queryFn: () => apiGet<{ data: Indicators }>("/requisitions/indicators") });
  const board = useQuery({ queryKey: ["cutting-board"], enabled: can("requisitions.cut"), queryFn: () => apiGet<{ data: Requisition[] }>("/requisitions/cutting-board") });

  // ?editar=<id>: o mesmo formulário abre com a requisição (rascunho ou enviada e ainda não analisada)
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<Requisition | null>(null);
  const editId = params.get("editar");
  useEffect(() => {
    if (!editId) return;
    apiGet<{ data: Requisition }>(`/requisitions/${editId}`)
      .then(({ data: r }) => {
        const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA") : "");
        setEditing(r);
        setFormKind(r.kind);
        setSector(r.sector ?? ""); setClientName(r.clientName ?? ""); setProjectReference(r.projectReference ?? ""); setPriority(r.priority);
        setOrderedAt(day(r.orderedAt)); setNeededAt(day(r.neededAt)); setNote(r.note ?? ""); setAttachments([]);
        setProject(r.project ? { ...r.project, status: "", rooms: [] } : null);
        // os ambientes do projeto vêm da busca de obras
        if (r.project) apiGet<{ data: RequisitionProjectOption[] }>("/requisitions/projects", { search: r.project.code }).then(({ data }) => { const found = data.find((p) => p.id === r.project!.id); if (found) setProject(found); }).catch(() => undefined);
        setPieces(r.items.map((i) => ({
          profileKind: "",
          room: i.room ?? "", supplyType: i.supplyType ?? "INSUMO", description: i.description, material: i.material ?? "", product: i.product,
          thickness: i.thickness == null ? "" : String(i.thickness), length: i.length == null ? "" : String(i.length), width: i.width == null ? "" : String(i.width),
          quantity: String(i.quantity), unit: i.unit, edgeFinish: i.edgeFinish ?? "", note: i.note ?? "",
          observation: i.observation ?? "", pieceCode: i.pieceCode ?? "", moduleRef: i.moduleRef ?? "", cutPlanRef: i.cutPlanRef ?? "",
          labelPhotoId: i.photos?.find((ph) => ph.kind === "ETIQUETA")?.id ?? null,
          ...(r.kind !== "INSUMOS" && i.supplyType === "PERFIL" ? { profileKind: parseProfile(i.description).kind, description: parseProfile(i.description).text } : {}),
        })));
        setDialogOpen(true);
      })
      .catch((e) => toast.error((e as Error).message || "Não foi possível abrir a requisição"));
  }, [editId]);
  const closeForm = (open: boolean) => {
    setDialogOpen(open);
    if (!open && editId) { setEditing(null); setParams({}, { replace: true }); }
  };
  const resetForm = () => { setPieces([emptyPiece()]); setAttachments([]); setSector(""); setClientName(""); setProjectReference(""); setProject(null); setPriority("NORMAL"); setOrderedAt(todayField()); setNeededAt(""); setNote(""); };
  const chooseProject = (p: RequisitionProjectOption | null) => {
    setProject(p);
    if (p) { setClientName(p.client?.name ?? clientName); setProjectReference(`${p.code} — ${p.name}`.slice(0, 150)); }
  };
  // leitura da etiqueta conferida pelo montador: preenche a peça (e o cliente, se vazio)
  const applyLabel = (index: number, r: { photoId: string; suggestion: RequisitionLabelSuggestion | null }) => {
    const sg = r.suggestion;
    const txt = (v: string | null | undefined, cur: string) => (v ? v : cur);
    const num = (v: number | null | undefined, cur: string) => (v == null ? cur : String(v));
    setPieces((current) => current.map((piece, i) => i !== index ? piece : {
      ...piece, labelPhotoId: r.photoId,
      ...(sg ? { room: txt(sg.room, piece.room), description: txt(sg.description, piece.description), pieceCode: txt(sg.pieceCode, piece.pieceCode), material: txt(sg.material, piece.material), edgeFinish: txt(sg.edgeFinish, piece.edgeFinish), moduleRef: txt(sg.moduleRef, piece.moduleRef), cutPlanRef: txt(sg.cutPlanRef, piece.cutPlanRef), length: num(sg.length, piece.length), width: num(sg.width, piece.width), thickness: num(sg.thickness, piece.thickness) } : {}),
    }));
    if (sg?.clientName && !clientName) setClientName(sg.clientName);
  };
  const formBody = () => ({ sector: sector || null, clientName: clientName || null, projectReference: projectReference || null, projectId: project?.id ?? null, priority, orderedAt: orderedAt ? new Date(`${orderedAt}T12:00:00`).toISOString() : null, neededAt: neededAt ? new Date(`${neededAt}T12:00:00`).toISOString() : null, note: note || null, attachments: attachments.filter((item) => item.name && item.url), items: pieces.map((piece) => ({ room: piece.room || null, supplyType: supply || isProfile(piece) ? piece.supplyType : null, description: !supply && isProfile(piece) ? profileDescription(piece.profileKind, piece.description) : piece.description.trim(), material: piece.material || null, productId: piece.product?.id ?? null, thickness: piece.thickness ? Number(piece.thickness) : null, length: piece.length ? Number(piece.length) : null, width: piece.width && (supply || !isProfile(piece)) ? Number(piece.width) : null, quantity: Number(piece.quantity), unit: piece.unit, edgeFinish: (supply || !isProfile(piece)) && piece.edgeFinish ? piece.edgeFinish : null, note: piece.note || null, observation: piece.observation || null, pieceCode: piece.pieceCode || null, moduleRef: piece.moduleRef || null, cutPlanRef: (supply || !isProfile(piece)) && piece.cutPlanRef ? piece.cutPlanRef : null, labelPhotoId: piece.labelPhotoId })) });
  const create = useMutation({
    mutationFn: async (submit: boolean) => {
      if (!editing) return apiPost<{ data: Requisition }>("/requisitions", { kind: formKind, ...formBody(), submit });
      // anexos novos não entram na edição: os que já estão continuam na requisição
      const { attachments: _novos, ...body } = formBody();
      const saved = await apiPatch<{ data: Requisition }>(`/requisitions/${editing.id}`, body);
      if (submit && editing.status === "DRAFT") return apiPatch<{ data: Requisition }>(`/requisitions/${editing.id}/status`, { status: "REQUESTED", note: null });
      return saved;
    },
    onSuccess: (res) => { toast.success(editing ? "Requisição atualizada" : "Requisição criada"); void queryClient.invalidateQueries({ queryKey: ["requisition", res.data.id] }); void queryClient.invalidateQueries({ queryKey: ["requisitions"] }); void queryClient.invalidateQueries({ queryKey: ["requisition-indicators"] }); setDialogOpen(false); setEditing(null); resetForm(); navigate(`/requisicoes/${res.data.id}`); }, onError: (error) => toast.error((error as Error).message) });
  const submit = (send: boolean) => { if (!supply && pieces.some((piece) => isProfile(piece) && (!piece.profileKind || !piece.length))) return toast.error("Escolha o tipo e informe o tamanho de todos os perfis"); if (pieces.some((piece) => ((supply || !isProfile(piece)) && piece.description.trim().length < 2) || !Number.isInteger(Number(piece.quantity)) || Number(piece.quantity) <= 0)) return toast.error(supply ? "Preencha a descrição e a quantidade de todos os insumos" : "Preencha a descrição e a quantidade de todas as peças"); create.mutate(send); };
  const patchPiece = (index: number, patch: Partial<PieceForm>) => setPieces((current) => current.map((piece, i) => i === index ? { ...piece, ...patch } : piece));
  const uploadAttachments = async (files: FileList | File[]) => {
    const selected = Array.from(files);
    if (!selected.length) return;
    setIsUploadingAttachment(true);
    try {
      const uploaded = await Promise.all(selected.map((file) => apiUpload<{ data: AttachmentForm }>("/requisitions/attachments", file)));
      setAttachments((current) => [...current, ...uploaded.map((result) => result.data)]);
      toast.success(`${selected.length} ${selected.length === 1 ? "arquivo anexado" : "arquivos anexados"}`);
    } catch (error) {
      toast.error((error as Error).message || "Não foi possível enviar o arquivo");
    } finally {
      setIsUploadingAttachment(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = "";
    }
  };
  const readShoppingList = async () => {
    if (!importFile) return toast.error("Escolha o PDF da lista de compras");
    setReading(true);
    try {
      const fd = new FormData(); fd.append("file", importFile);
      const r = await apiPostForm<{ data: ShoppingPreview }>("/requisitions/shopping-list/preview", fd);
      setPreview(r.data);
      if (!r.data.items.length) toast.error("Nenhum item foi reconhecido. Confira o PDF e preencha a requisição à mão.");
      else toast.success(`${r.data.items.length} item(ns) lido(s). Confira e corrija antes de salvar.`);
    } catch (error) { toast.error((error as Error).message || "Não foi possível ler o PDF"); }
    finally { setReading(false); }
  };
  const patchRow = (index: number, patch: Partial<ShoppingRow>) => setPreview((cur) => cur ? { ...cur, items: cur.items.map((row, i) => i === index ? { ...row, ...patch } : row) } : cur);
  const applyShoppingList = () => {
    if (!preview?.items.length) return toast.error("Leia a lista e confira os itens primeiro");
    const rows = preview.items.filter((row) => row.description.trim().length >= 2);
    if (!rows.length) return toast.error("Corrija a descrição dos itens antes de continuar");
    resetForm();
    setFormKind("INSUMOS");
    setPieces(rows.map((row) => ({
      ...emptyPiece(), room: row.room ?? "", supplyType: SUPPLY_TYPES.some((t) => t.value === row.supplyType) ? row.supplyType : "INSUMO",
      description: row.description, material: row.material ?? "", quantity: String(row.quantity), unit: units.some((u) => u.value === row.unit) ? row.unit : "UNIT",
      length: row.length == null ? "" : String(row.length), width: row.width == null ? "" : String(row.width), thickness: row.thickness == null ? "" : String(row.thickness),
      edgeFinish: row.edgeFinish ?? "", observation: row.observation ?? "", note: row.note ?? "",
    })));
    chooseProject(importProject);
    setNote(`Lista de compras importada${preview.fileName ? ` (${preview.fileName})` : ""}. Itens conferidos na prévia antes de salvar.`);
    setImportOpen(false); setPreview(null); setImportFile(null); setImportProject(null);
    setDialogOpen(true);
    toast.info("Itens na requisição. Confira e salve para gravar.");
  };
  const rows = query.data?.data ?? []; const metrics = indicators.data?.data;
  const boardColumns: { status: RequisitionStatus; label: string }[] = [{ status: "RELEASED", label: "Liberadas" }, { status: "IN_CUTTING", label: "Em corte" }, { status: "INSPECTION", label: "Conferência" }, { status: "COMPLETED", label: "Concluídas" }];

  return <div className="space-y-6">
    <PageHeader title="Requisições" description="Peças para o corte na fábrica e insumos pedidos ao almoxarifado.">{can("requisitions.create") && <Button variant="outline" onClick={() => { setPreview(null); setImportFile(null); setImportOpen(true); }}><FileText className="h-4 w-4" />Importar lista de compras</Button>}<Button variant="outline" title="PDF com as requisições em aberto, quantas couberem por folha" onClick={() => apiDownload("/requisitions/print", "requisicoes-em-aberto.pdf").catch((e) => toast.error((e as Error).message))}><Printer className="h-4 w-4" />Imprimir em aberto</Button>{can("requisitions.create") && <Button variant="outline" onClick={() => { resetForm(); setFormKind("INSUMOS"); setDialogOpen(true); }}><Plus className="h-4 w-4" />Requisição de insumos</Button>}{can("requisitions.create") && <Button onClick={() => { resetForm(); setFormKind("PECAS"); setDialogOpen(true); }}><Plus className="h-4 w-4" />Requisição de peças</Button>}</PageHeader>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
      <KpiCard title="Abertas" value={metrics?.open ?? 0} icon={ClipboardList} />
      <KpiCard title="Em análise" value={metrics?.inReview ?? 0} icon={Search} />
      <KpiCard title="Aguard. material" value={metrics?.waitingMaterial ?? 0} icon={AlertTriangle} />
      <KpiCard title="Liberadas" value={metrics?.released ?? 0} icon={ClipboardList} />
      <KpiCard title="Em corte" value={metrics?.inCutting ?? 0} icon={Columns3} />
      <KpiCard title="Conferência" value={metrics?.inspection ?? 0} icon={ClipboardList} />
      <KpiCard title="Concluídas" value={metrics?.completed ?? 0} icon={ClipboardList} />
      <KpiCard title="Atrasadas" value={metrics?.overdue ?? 0} icon={CalendarClock} />
    </div>

    <Tabs defaultValue="list"><TabsList><TabsTrigger value="list"><List className="mr-2 h-4 w-4" />Lista</TabsTrigger>{can("requisitions.cut") && <TabsTrigger value="board"><Columns3 className="mr-2 h-4 w-4" />Painel de corte</TabsTrigger>}</TabsList>
      <TabsContent value="list" className="space-y-4">
        <Card><CardContent className="grid gap-3 pt-6 md:grid-cols-6"><Select value={kindFilter} onValueChange={(value) => { setKindFilter(value); setPage(1); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ALL">Peças e insumos</SelectItem><SelectItem value="PECAS">Só peças</SelectItem><SelectItem value="INSUMOS">Só insumos</SelectItem></SelectContent></Select><div className="relative md:col-span-2"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Número, cliente, projeto ou peça" /></div><Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{statuses.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select><Select value={priorityFilter} onValueChange={setPriorityFilter}><SelectTrigger><SelectValue placeholder="Prioridade" /></SelectTrigger><SelectContent><SelectItem value="ALL">Todas as prioridades</SelectItem>{priorities.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select><Select value={sort} onValueChange={setSort}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="newest">Mais recentes</SelectItem><SelectItem value="oldest">Mais antigas</SelectItem><SelectItem value="deadline">Prazo</SelectItem><SelectItem value="priority">Prioridade</SelectItem></SelectContent></Select><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={myOnly} onChange={(e) => setMyOnly(e.target.checked)} />Somente minhas</label></CardContent></Card>
        <Card><CardContent className="p-0">{query.isLoading ? <div className="p-4"><TableSkeleton rows={6} /></div> : rows.length === 0 ? <EmptyState icon={ClipboardList} title="Nenhuma requisição encontrada" description="Crie uma requisição ou ajuste os filtros." /> : <Table><TableHeader><TableRow><TableHead>Número</TableHead><TableHead>Cliente / projeto</TableHead><TableHead>Status</TableHead><TableHead>Prioridade</TableHead><TableHead>Itens</TableHead><TableHead>Prazo</TableHead><TableHead>Solicitante</TableHead></TableRow></TableHeader><TableBody>{rows.map((req) => <TableRow key={req.id} className="cursor-pointer" onClick={() => navigate(`/requisicoes/${req.id}`)}><TableCell className="font-medium">{req.number}<span className="block text-xs font-normal text-muted-foreground">{req.kind === "INSUMOS" ? "Insumos" : "Peças"}</span>{req.overdue && <span className="ml-2 text-xs text-destructive">Atrasada</span>}</TableCell><TableCell>{req.clientName || "—"}<span className="block text-xs text-muted-foreground">{req.projectReference || "Sem projeto"}</span></TableCell><TableCell><RequisitionStatusBadge status={req.status} /></TableCell><TableCell>{priorityLabel[req.priority]}</TableCell><TableCell>{req.totalQty} ({req.progress}%)</TableCell><TableCell>{req.neededAt ? formatDate(req.neededAt) : "—"}</TableCell><TableCell>{req.requester.name}</TableCell></TableRow>)}</TableBody></Table>}</CardContent></Card>
        {query.data?.meta && <Pagination page={query.data.meta.page} pages={query.data.meta.pages} total={query.data.meta.total} perPage={query.data.meta.perPage} onChange={setPage} />}
      </TabsContent>
      <TabsContent value="board"><div className="grid gap-4 xl:grid-cols-4">{boardColumns.map((column) => <div key={column.status} className="rounded-xl bg-muted/40 p-3"><h3 className="mb-3 flex items-center justify-between font-semibold">{column.label}<span className="rounded-full bg-background px-2 py-0.5 text-xs">{board.data?.data.filter((req) => req.status === column.status).length ?? 0}</span></h3><div className="space-y-3">{board.data?.data.filter((req) => req.status === column.status).map((req) => <Card key={req.id} className="cursor-pointer hover:border-primary/50" onClick={() => navigate(`/requisicoes/${req.id}`)}><CardContent className="space-y-2 p-4"><div className="flex justify-between"><strong>{req.number}</strong><span className="text-xs">{priorityLabel[req.priority]}</span></div><p className="text-sm">{req.clientName || req.projectReference || "Sem cliente/projeto"}</p><p className="text-xs text-muted-foreground">{req.totalQty} peças · {req.neededAt ? formatDate(req.neededAt) : "Sem prazo"}</p><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${req.progress}%` }} /></div><p className="text-xs">{req.responsible?.name || req.cutter?.name || "Sem responsável"}</p></CardContent></Card>)}</div></div>)}</div></TabsContent>
    </Tabs>

    <Dialog open={dialogOpen} onOpenChange={closeForm}><DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto"><DialogHeader><DialogTitle>{editing ? `Editar ${editing.number}` : supply ? "Requisição de insumos ao almoxarifado" : "Nova requisição de peças"}</DialogTitle></DialogHeader><div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4"><div className="md:col-span-2 lg:col-span-4"><Label>Obra (projeto cadastrado)</Label><ProjectPicker value={project} onChange={chooseProject} /></div><div><Label>Montador</Label><Input value={sector} onChange={(e) => setSector(e.target.value)} placeholder="Quem vai usar / pediu na obra" /></div><div><Label>Cliente</Label><Input value={clientName} onChange={(e) => setClientName(e.target.value)} /></div><div><Label>Projeto/pedido</Label><Input value={projectReference} onChange={(e) => setProjectReference(e.target.value)} /></div><div><Label>Data do pedido</Label><Input type="date" value={orderedAt} onChange={(e) => setOrderedAt(e.target.value)} /></div><div><Label>Data de entrega</Label><Input type="date" value={neededAt} onChange={(e) => setNeededAt(e.target.value)} /></div><div><Label>Prioridade</Label><Select value={priority} onValueChange={(value) => setPriority(value as RequisitionPriority)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{priorities.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div><div className="md:col-span-2 lg:col-span-2"><Label>Observações</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></div></div>
      <div className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold">{supply ? "Insumos" : "Peças"}</h3><Button type="button" size="sm" variant="outline" onClick={() => setPieces((current) => [...current, emptyPiece()])}><Plus className="h-4 w-4" />{supply ? "Adicionar insumo" : "Adicionar peça"}</Button></div><p className="text-xs text-muted-foreground">{supply ? "Os campos seguem a folha impressa: ambiente, tipo, quantidade, descrição, motivo e observação. Se o item estiver no estoque, associe o produto e a baixa sai sozinha quando o almoxarifado entregar." : "Os campos seguem a folha impressa: ambiente, cor, quantidade, descrição (comprimento × largura × altura), fita, motivo e observação. Com a foto da etiqueta, os campos vêm preenchidos para você conferir."}</p>{/* a mais nova em cima só na tela: a numeração e a ordem salva e impressa não mudam */}{pieces.map((piece, index) => <Card key={index}><CardHeader className="flex-row items-center justify-between py-3"><CardTitle className="text-sm">{supply ? "Insumo" : "Peça"} {index + 1}{piece.labelPhotoId && <span className="ml-2 text-xs font-normal text-primary">com foto da etiqueta</span>}</CardTitle><div className="flex items-center gap-1">{!supply && <Button type="button" size="sm" variant="outline" onClick={() => setLabelFor(index)}><Camera className="h-4 w-4" />Foto da etiqueta</Button>}<Button type="button" size="icon" variant="ghost" disabled={pieces.length === 1} onClick={() => setPieces((current) => current.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button></div></CardHeader>{supply ? <CardContent className="grid gap-3 md:grid-cols-6">
        <div className="md:col-span-2"><Label>Ambiente</Label><RoomInput id={`rooms-${index}`} value={piece.room} rooms={roomSuggestions(rooms, pieces.map((p) => p.room), index)} onChange={(room) => patchPiece(index, { room })} /></div>
        <div className="md:col-span-2"><Label>Tipo</Label><Select value={piece.supplyType} onValueChange={(value) => patchPiece(index, { supplyType: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SUPPLY_TYPES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
        <div><Label>Quantidade *</Label><Input type="number" min="1" step="1" value={piece.quantity} onChange={(e) => patchPiece(index, { quantity: e.target.value })} /></div>
        <div><Label>Unidade</Label><Select value={piece.unit} onValueChange={(value) => patchPiece(index, { unit: value as Unit })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{units.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
        <div className="md:col-span-3"><Label>Descrição *</Label><Input value={piece.description} onChange={(e) => patchPiece(index, { description: e.target.value })} placeholder="Fita branca 65, cola, dobradiça…" /></div>
        {(piece.supplyType === "METALON" || piece.supplyType === "VIDRO") && <>
          <div><Label>Comprimento (mm)</Label><Input type="number" min="0" step="any" value={piece.length} onChange={(e) => patchPiece(index, { length: e.target.value })} /></div>
          <div><Label>Largura (mm)</Label><Input type="number" min="0" step="any" value={piece.width} onChange={(e) => patchPiece(index, { width: e.target.value })} /></div>
          <div><Label>Espessura (mm)</Label><Input type="number" min="0" step="any" value={piece.thickness} onChange={(e) => patchPiece(index, { thickness: e.target.value })} /></div>
        </>}
        <div className="md:col-span-3"><Label>Produto do estoque (opcional)</Label><div className="flex gap-1"><Button type="button" variant="outline" className="w-full justify-start overflow-hidden" onClick={() => setPickerIndex(index)}>{piece.product ? `${piece.product.name} (${piece.product.code})` : "Associar produto"}</Button>{piece.product && <Button type="button" size="icon" variant="ghost" aria-label="Tirar produto" onClick={() => patchPiece(index, { product: null })}><Trash2 className="h-4 w-4" /></Button>}</div></div>
        <div className="md:col-span-3"><Label>Motivo</Label><Input value={piece.note} onChange={(e) => patchPiece(index, { note: e.target.value })} placeholder="Peça foi menor, complemento, faltou…" /></div>
        <div className="md:col-span-3"><Label>Observação</Label><Input value={piece.observation} onChange={(e) => patchPiece(index, { observation: e.target.value })} placeholder="Detalhe da abreviação: CORREDIÇA 45 LIGHT…" /></div>
      </CardContent> : <CardContent className="grid gap-3 md:grid-cols-6">
        <div className="flex gap-4 text-sm md:col-span-6">{([["Peça", false], ["Perfil", true]] as const).map(([label, value]) => <label key={label} className="flex items-center gap-1.5"><input type="radio" name={`piece-kind-${index}`} checked={isProfile(piece) === value} onChange={() => patchPiece(index, { supplyType: value ? "PERFIL" : "INSUMO" })} />{label}</label>)}</div>
        <div className="md:col-span-2"><Label>Ambiente</Label><RoomInput id={`rooms-${index}`} value={piece.room} rooms={roomSuggestions(rooms, pieces.map((p) => p.room), index)} onChange={(room) => patchPiece(index, { room })} /></div>
        <div className="md:col-span-2"><Label>Cor</Label>{isProfile(piece) ? <Select value={piece.material} onValueChange={(material) => patchPiece(index, { material })}><SelectTrigger><SelectValue placeholder="Escolha a cor" /></SelectTrigger><SelectContent>{[...PROFILE_COLORS, ...(piece.material && !PROFILE_COLORS.includes(piece.material) ? [piece.material] : [])].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select> : <Input value={piece.material} onChange={(e) => patchPiece(index, { material: e.target.value })} placeholder="Branco TX, Almeria…" />}</div>
        <div className="md:col-span-2"><Label>Quantidade *</Label><Input type="number" min="1" step="1" value={piece.quantity} onChange={(e) => patchPiece(index, { quantity: e.target.value })} /></div>
        {isProfile(piece) && <div className="md:col-span-2"><Label>Tipo de perfil *</Label><Select value={piece.profileKind} onValueChange={(profileKind) => patchPiece(index, { profileKind })}><SelectTrigger><SelectValue placeholder="Escolha o tipo" /></SelectTrigger><SelectContent>{PROFILE_KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent></Select></div>}
        <div className={isProfile(piece) ? "md:col-span-2" : "md:col-span-3"}><Label>{isProfile(piece) ? "Descrição" : "Descrição *"}</Label><Input value={piece.description} onChange={(e) => patchPiece(index, { description: e.target.value })} placeholder={isProfile(piece) ? "Onde vai, detalhe…" : "Tamponamento lateral, bandeirola…"} /></div>
        <div className={isProfile(piece) ? "md:col-span-2" : "md:col-span-3"}><Label>Código da peça</Label><Input value={piece.pieceCode} onChange={(e) => patchPiece(index, { pieceCode: e.target.value })} placeholder="PRA8604A" /></div>
        <div className={isProfile(piece) ? "md:col-span-2" : undefined}><Label>{isProfile(piece) ? "Tamanho (mm) *" : "Comprimento (mm)"}</Label><Input type="number" min="0" step="any" value={piece.length} onChange={(e) => patchPiece(index, { length: e.target.value })} /></div>
        {!isProfile(piece) && <div><Label>Largura (mm)</Label><Input type="number" min="0" step="any" value={piece.width} onChange={(e) => patchPiece(index, { width: e.target.value })} /></div>}
        <div className={isProfile(piece) ? "md:col-span-2" : undefined}><Label title={isProfile(piece) ? "MDF em que o perfil encaixa" : "Espessura da chapa"}>{isProfile(piece) ? "Espessura do MDF (mm)" : "Espessura (mm)"}</Label><Input type="number" min="0" step="any" value={piece.thickness} onChange={(e) => patchPiece(index, { thickness: e.target.value })} placeholder={isProfile(piece) ? "15, 18 ou 25" : undefined} /></div>
        <div className={isProfile(piece) ? "md:col-span-2" : undefined}><Label>Módulo</Label><Input value={piece.moduleRef} onChange={(e) => patchPiece(index, { moduleRef: e.target.value })} placeholder="8421" /></div>
        {!isProfile(piece) && <><div className="md:col-span-2"><Label>Plano de corte</Label><Input value={piece.cutPlanRef} onChange={(e) => patchPiece(index, { cutPlanRef: e.target.value })} placeholder="Chapa 2 / posição 20.C" /></div>
        <div className="md:col-span-2"><Label>Fita</Label><Input value={piece.edgeFinish} onChange={(e) => patchPiece(index, { edgeFinish: e.target.value })} placeholder="4 lados, 1 lado maior…" /></div></>}
        <div className="md:col-span-2"><Label>Motivo</Label><Input value={piece.note} onChange={(e) => patchPiece(index, { note: e.target.value })} placeholder="Peça foi menor, complemento…" /></div>
        <div className="md:col-span-4"><Label>Observação</Label><Input value={piece.observation} onChange={(e) => patchPiece(index, { observation: e.target.value })} placeholder="Detalhe da abreviação: FLANGE PRAT = flange da prateleira…" /></div>
        <div className="md:col-span-2"><Label>Produto do estoque (opcional)</Label><Button type="button" variant="outline" className="w-full justify-start overflow-hidden" onClick={() => setPickerIndex(index)}>{piece.product ? piece.product.name : "Associar produto"}</Button></div>
      </CardContent>}</Card>).reverse()}</div>
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 font-semibold"><Paperclip className="h-4 w-4" />Anexos</h3>
        <input ref={attachmentInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" className="sr-only" onChange={(event) => void uploadAttachments(event.target.files ?? [])} />
        <button
          type="button"
          className={`flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${isDraggingAttachment ? "border-primary bg-primary/5" : "border-muted-foreground/30 hover:border-primary/60 hover:bg-muted/30"}`}
          onClick={() => attachmentInputRef.current?.click()}
          onDragEnter={(event) => { event.preventDefault(); setIsDraggingAttachment(true); }}
          onDragOver={(event) => { event.preventDefault(); setIsDraggingAttachment(true); }}
          onDragLeave={(event) => { event.preventDefault(); setIsDraggingAttachment(false); }}
          onDrop={(event) => { event.preventDefault(); setIsDraggingAttachment(false); void uploadAttachments(event.dataTransfer.files); }}
          disabled={isUploadingAttachment}
        >
          {isUploadingAttachment ? <Loader2 className="mb-2 h-8 w-8 animate-spin text-primary" /> : <UploadCloud className="mb-2 h-8 w-8 text-primary" />}
          <span className="font-medium">{isUploadingAttachment ? "Enviando arquivos..." : "Arraste e solte os arquivos aqui"}</span>
          <span className="mt-1 text-sm text-muted-foreground">ou clique para procurar arquivos e fotos no dispositivo</span>
          <span className="mt-2 text-xs text-muted-foreground">Imagens, PDF, Word, Excel, CSV ou TXT — até 10 MB por arquivo</span>
        </button>
        {attachments.map((attachment, index) => <div key={`${attachment.url}-${index}`} className="flex items-center gap-3 rounded-md border p-3"><FileText className="h-5 w-5 shrink-0 text-muted-foreground" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{attachment.name}</p>{attachment.size != null && <p className="text-xs text-muted-foreground">{(attachment.size / 1024 / 1024).toFixed(2)} MB</p>}</div><Button type="button" size="icon" variant="ghost" aria-label={`Remover ${attachment.name}`} onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button></div>)}
      </div>
      <DialogFooter>{editing && editing.status !== "DRAFT" ? <Button disabled={create.isPending} onClick={() => submit(false)}>{create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar alterações</Button> : <><Button variant="outline" disabled={create.isPending} onClick={() => submit(false)}>Salvar rascunho</Button><Button disabled={create.isPending} onClick={() => submit(true)}>{create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{editing ? "Salvar e enviar" : "Criar e enviar"}</Button></>}</DialogFooter></DialogContent></Dialog>
    <Dialog open={importOpen} onOpenChange={(open) => { setImportOpen(open); if (!open) { setPreview(null); setImportFile(null); } }}>
      <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto">
        <DialogHeader><DialogTitle>Importar lista de compras (PDF)</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">O PDF é lido no servidor e vira uma prévia. As colunas podem sair desalinhadas: confira e corrija cada linha antes de continuar. Nada é gravado nesta etapa.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1"><Label>Obra da requisição</Label><ProjectPicker value={importProject} onChange={setImportProject} /></div>
          <div className="space-y-1"><Label>PDF da lista de compras</Label><div className="flex gap-2"><Input type="file" accept="application/pdf,.pdf" onChange={(e) => { setImportFile(e.target.files?.[0] ?? null); setPreview(null); }} /><Button variant="outline" disabled={reading || !importFile} onClick={() => void readShoppingList()}>{reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}Ler PDF</Button></div></div>
        </div>
        {preview && <>
          <p className="text-sm font-medium">{preview.items.length} item(ns) reconhecido(s){preview.groups.length ? ` · grupos: ${preview.groups.join(", ")}` : ""}</p>
          {!!preview.warnings.length && <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">{preview.warnings.join(" ")}</div>}
          <div className="max-h-[45vh] overflow-y-auto rounded-md border">
            <Table><TableHeader><TableRow><TableHead>Descrição (como veio)</TableHead><TableHead>Tipo</TableHead><TableHead>Qtd</TableHead><TableHead>Un</TableHead><TableHead>C × L × E (mm)</TableHead><TableHead>Material</TableHead><TableHead>Avisos</TableHead></TableRow></TableHeader>
              <TableBody>{preview.items.map((row, index) => <TableRow key={`${row.page}-${row.line}`} className={row.warnings.length ? "bg-warning/5" : ""}>
                <TableCell className="min-w-[220px]"><Input className="h-8" value={row.description} onChange={(e) => patchRow(index, { description: e.target.value })} /><span className="text-[10px] text-muted-foreground" title={row.raw}>pág. {row.page} · {row.raw.slice(0, 60)}</span></TableCell>
                <TableCell><Select value={row.supplyType} onValueChange={(v) => patchRow(index, { supplyType: v })}><SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger><SelectContent>{SUPPLY_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent></Select></TableCell>
                <TableCell><Input className="h-8 w-20" type="number" min="1" step="1" value={row.quantity} onChange={(e) => patchRow(index, { quantity: Number(e.target.value) })} /></TableCell>
                <TableCell><Select value={row.unit} onValueChange={(v) => patchRow(index, { unit: v as Unit })}><SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger><SelectContent>{units.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}</SelectContent></Select></TableCell>
                <TableCell><div className="flex gap-1">{(["length", "width", "thickness"] as const).map((k) => <Input key={k} className="h-8 w-16" type="number" step="any" aria-label={k} value={row[k] ?? ""} onChange={(e) => patchRow(index, { [k]: e.target.value === "" ? null : Number(e.target.value) })} />)}</div></TableCell>
                <TableCell><Input className="h-8 w-28" value={row.material ?? ""} onChange={(e) => patchRow(index, { material: e.target.value || null })} /></TableCell>
                <TableCell className="text-xs text-warning">{row.warnings.join(" ") || "—"}</TableCell>
              </TableRow>)}</TableBody></Table>
          </div>
        </>}
        <DialogFooter><Button variant="outline" onClick={() => setImportOpen(false)}>Cancelar</Button><Button disabled={!preview?.items.length} onClick={applyShoppingList}>Conferido — levar para a requisição</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <LabelPhotoDialog open={labelFor !== null} onOpenChange={(open) => { if (!open) setLabelFor(null); }} onUse={(r) => { if (labelFor !== null) applyLabel(labelFor, r); setLabelFor(null); }} />
    <ProductPicker open={pickerIndex !== null} onOpenChange={(open) => { if (!open) setPickerIndex(null); }} onSelect={(product) => { if (pickerIndex !== null) patchPiece(pickerIndex, { product, material: pieces[pickerIndex].material || (!supply && isProfile(pieces[pickerIndex]) ? "" : product.name), unit: product.unit, ...(supply ? { description: pieces[pickerIndex].description || product.name } : {}) }); setPickerIndex(null); }} />
  </div>;
}

import type { LucideIcon } from "lucide-react";
import {
  Contact,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BarChart3,
  CalendarClock,
  GanttChartSquare,
  MessagesSquare,
  PieChart,
  Timer,
  Gauge,
  HandCoins,
  MonitorPlay,
  HardHat,
  CalendarDays,
  ClipboardCheck,
  FileClock,
  FileSignature,
  Factory,
  LayoutDashboard,
  SquareKanban,
  ScanBarcode,
  Route,
  ListTodo,
  NotebookPen,
  Building2,
  Package,
  Ruler,
  ScrollText,
  Scissors,
  Settings,
  ShoppingCart,
  ShieldCheck,
  Wallet,
  Target,
  Tags,
  Truck,
  Users,
  Headphones,
  CalendarRange,
  Scale,
  Clock,
  Smartphone,
} from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useChatUnread, usePortalChatUnread } from "@/hooks/use-chat-unread";
import { Logo } from "./logo";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

type NavItem = {
  label: string;
  to: string;
  icon: LucideIcon;
  permission?: string;
  /** Basta ter uma destas. */
  anyPermission?: string[];
  /** Só aparece para estes perfis. */
  roles?: string[];
  /** Esconde destes perfis. */
  hideForRoles?: string[];
  end?: boolean;
  badge?: "chat" | "portal";
};

type NavGroup = {
  label?: string;
  items: NavItem[];
};

// O menu segue como a loja se organiza: primeiro a agenda de cada um (igual para todos),
// depois o caminho do cliente — comercial, projetos, produção, montagens, pós-venda,
// financeiro — e por fim o apoio (almoxarifado, equipe, administração).
const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { label: "Dashboard", to: "/", icon: LayoutDashboard, permission: "dashboard.read", end: true },
      { label: "Painel da loja", to: "/painel-loja", icon: PieChart, anyPermission: ["finance.read", "commercial.read"] },
      { label: "Central de operações", to: "/painel-operacao", icon: MonitorPlay, anyPermission: ["dashboard.read", "reports.read", "commercial.read.all"] },
      { label: "Pipeline da loja", to: "/pipeline", icon: GanttChartSquare, permission: "organization.read", hideForRoles: ["MONTADOR"] },
      { label: "Minha montagem", to: "/montador", icon: Timer, roles: ["MONTADOR"] },
      { label: "Chat", to: "/chat", icon: MessagesSquare, permission: "chat.use", badge: "chat", end: true },
      { label: "Conversas com clientes", to: "/chat/clientes", icon: Headphones, permission: "organization.read", hideForRoles: ["MONTADOR"], badge: "portal" },
    ],
  },
  {
    label: "Minha agenda",
    items: [
      { label: "Meu planner e notas", to: "/meu-espaco", icon: NotebookPen },
      { label: "Minhas tarefas", to: "/minhas-tarefas", icon: ListTodo, permission: "organization.read" },
      { label: "Meu ponto", to: "/meu-ponto", icon: Clock, permission: "hr.timeclock.self" },
      { label: "Instalar no celular", to: "/instalar", icon: Smartphone },
      { label: "Agenda", to: "/agenda", icon: CalendarDays, permission: "agenda.read" },
      { label: "Quadros da equipe", to: "/organizacao", icon: SquareKanban, permission: "organization.read" },
      { label: "Semana da Mobieer", to: "/semana", icon: CalendarDays, permission: "organization.read" },
    ],
  },
  {
    label: "Comercial",
    items: [
      { label: "Comercial", to: "/comercial", icon: Target, permission: "commercial.read" },
      { label: "Central de clientes", to: "/clientes", icon: Contact, permission: "commercial.read" },
      { label: "Medições", to: "/medicoes", icon: Ruler, permission: "organization.read" },
    ],
  },
  {
    label: "Projetos dos clientes",
    items: [
      { label: "Clientes e projetos", to: "/clientes-projetos", icon: Building2, permission: "organization.read" },
      { label: "Modelos de documentos", to: "/modelos", icon: FileSignature, permission: "documents.read" },
    ],
  },
  {
    label: "Produção",
    items: [
      { label: "Produção", to: "/producao", icon: Factory, permission: "organization.read", end: true },
      { label: "Planejamento da semana", to: "/producao/planejamento", icon: CalendarRange, permission: "organization.read" },
      { label: "Fábrica", to: "/producao/fabrica", icon: SquareKanban, permission: "organization.read" },
      { label: "Leitor de etiquetas", to: "/producao/leitor", icon: ScanBarcode, permission: "organization.read" },
      { label: "Roteiro por peça", to: "/producao/roteiro", icon: Route, permission: "organization.read" },
      { label: "Requisições (peças e insumos)", to: "/requisicoes", icon: Scissors, permission: "requisitions.read" },
      { label: "Compras de materiais", to: "/materiais", icon: ShoppingCart, permission: "organization.read" },
      { label: "Solicitação de peças", to: "/solicitacao-pecas", icon: Package, permission: "parts.read" },
    ],
  },
  {
    label: "Montagens",
    items: [
      { label: "Montagens", to: "/montagens", icon: Truck, permission: "agenda.read" },
      { label: "Montadores externos", to: "/montadores", icon: HardHat, permission: "hr.read" },
    ],
  },
  {
    label: "Pós-venda e assistência",
    items: [
      { label: "Pós-venda", to: "/pos-venda", icon: ShieldCheck, permission: "organization.read" },
      { label: "Assistências", to: "/assistencias", icon: Headphones, permission: "organization.read" },
    ],
  },
  {
    label: "Financeiro",
    items: [
      { label: "Financeiro", to: "/financeiro", icon: Wallet, permission: "finance.read" },
      { label: "Planner do financeiro", to: "/financeiro/planner", icon: CalendarDays, permission: "finance.read" },
      { label: "Ponto de equilíbrio", to: "/financeiro/ponto-de-equilibrio", icon: Scale, permission: "finance.read" },
      { label: "Indicadores da empresa", to: "/financeiro/indicadores", icon: Gauge, permission: "finance.read" },
      { label: "Notas fiscais", to: "/notas-fiscais", icon: ScrollText, permission: "finance.read" },
      { label: "Solicitar ao financeiro", to: "/solicitacoes-financeiras", icon: HandCoins, permission: "finance.request" },
    ],
  },
  {
    label: "Almoxarifado",
    items: [
      { label: "Entrada de Materiais", to: "/entrada", icon: ArrowDownToLine, permission: "stock.entry" },
      { label: "Saída de Materiais", to: "/saida", icon: ArrowUpFromLine, permission: "stock.exit.supplies" },
      { label: "Movimentações", to: "/movimentacoes", icon: ArrowLeftRight, permission: "stock.movements" },
      { label: "Produtos", to: "/produtos", icon: Package, permission: "products.read" },
      { label: "Categorias", to: "/categorias", icon: Tags, permission: "categories.read" },
      { label: "Fornecedores", to: "/fornecedores", icon: Truck, permission: "suppliers.read" },
      { label: "Compras", to: "/compras", icon: ShoppingCart, permission: "purchases.read" },
      { label: "Inventário", to: "/inventario", icon: ClipboardCheck, permission: "inventory.read" },
      { label: "Alertas de Estoque", to: "/alertas", icon: AlertTriangle, permission: "stock.read" },
    ],
  },
  {
    label: "Equipe",
    items: [
      { label: "Atividades", to: "/atividades", icon: FileClock, permission: "activities.read" },
      { label: "RH — Férias", to: "/rh", icon: CalendarClock, permission: "hr.read" },
      { label: "Produtividade", to: "/produtividade", icon: Gauge, hideForRoles: ["MONTADOR"] },
    ],
  },
  {
    label: "Administração",
    items: [
      { label: "Relatórios", to: "/relatorios", icon: BarChart3, permission: "reports.read" },
      { label: "Usuários", to: "/usuarios", icon: Users, permission: "users.read" },
      { label: "Auditoria", to: "/auditoria", icon: ScrollText, permission: "audit.read" },
      { label: "Configurações", to: "/configuracoes", icon: Settings },
    ],
  },
];

export function Sidebar({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { can, user } = useAuth();
  const location = useLocation();
  const chatUnread = useChatUnread(can("chat.use"));
  const portalUnread = usePortalChatUnread(can("organization.read") && user?.role !== "MONTADOR");
  const badgeCount = (b: NavItem["badge"]) => (b === "chat" ? chatUnread : b === "portal" ? portalUnread : 0);

  const userRoles: string[] = user ? user.roles ?? [user.role] : [];
  const visible = (i: NavItem) =>
    (!i.permission || can(i.permission)) &&
    (!i.anyPermission || i.anyPermission.some((p) => can(p))) &&
    // com mais de um cargo: aparece se qualquer cargo pede o item; some só se todos os cargos escondem
    (!i.roles || userRoles.some((r) => i.roles!.includes(r))) &&
    (!i.hideForRoles || !user || !userRoles.every((r) => i.hideForRoles!.includes(r)));

  const groups = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(visible),
  })).filter((g) => g.items.length > 0);

  const link = (item: NavItem) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
          collapsed && "justify-center px-0",
          isActive
            ? "bg-primary/15 text-white"
            : "text-sidebar-foreground/75 hover:bg-sidebar-muted/20 hover:text-white"
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-primary" />}
          <item.icon className={cn("h-[18px] w-[18px] shrink-0", isActive ? "text-primary" : "text-sidebar-foreground/60 group-hover:text-sidebar-foreground")} />
          {!collapsed && <span className="flex-1">{item.label}</span>}
          {badgeCount(item.badge) > 0 && (
            <span
              className={cn(
                "rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground",
                collapsed && "absolute right-1 top-1"
              )}
            >
              {badgeCount(item.badge) > 99 ? "99+" : badgeCount(item.badge)}
            </span>
          )}
        </>
      )}
    </NavLink>
  );

  const content = (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-16 items-center border-b border-sidebar-border px-4", collapsed && "justify-center px-0")}>
        <Logo collapsed={collapsed} />
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4 scrollbar-thin">
        {groups.map((group, gi) => (
          <div key={gi} className="space-y-1">
            {group.label && !collapsed && (
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/40">
                {group.label}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) =>
                collapsed ? (
                  <TooltipProvider key={item.to} delayDuration={200}>
                    <Tooltip>
                      <TooltipTrigger asChild>{link(item)}</TooltipTrigger>
                      <TooltipContent side="right" className="bg-white text-foreground border">
                        {item.label}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                ) : (
                  link(item)
                )
              )}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-sidebar-border p-3">
        <div className={cn("rounded-lg bg-sidebar-muted/15 p-3", collapsed && "p-2 text-center")}>
          {!collapsed ? (
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-primary" />
              <div className="text-[11px] leading-tight text-sidebar-foreground/70">
                <p className="font-medium text-sidebar-foreground">MOBIEER</p>
                <p>Gestão empresarial</p>
              </div>
            </div>
          ) : (
            <AlertTriangle className="h-4 w-4 text-primary" />
          )}
        </div>
      </div>
    </div>
  );

  return <>{content}</>;
}

export { NAV_GROUPS };

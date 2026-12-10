import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Coffee, Info, Loader2, LogIn, LogOut, MapPin, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageSkeleton } from "@/components/ui/states";
import { apiGet, apiPost } from "@/services/api";
import { errorMessage } from "@/lib/utils";

type TimeEntryKind = "IN" | "BREAK_OUT" | "BREAK_IN" | "OUT";
type SelfEntry = {
  id: string;
  timestamp: string;
  kind: TimeEntryKind;
  source: "DEVICE_IMPORT" | "MANUAL" | "MOBILE";
  note: string | null;
  location: { lat: number; lng: number; accuracy: number | null } | null;
  locationConsent: boolean;
};
type SelfStatus = {
  employee: {
    id: string;
    fullName: string;
    registration: string;
    status: "ACTIVE" | "ON_LEAVE" | "TERMINATED";
    terminatedAt: string | null;
    selfTimeclockEnabled: boolean;
    weeklyHours: number;
  } | null;
  serverNow: string;
  day: string;
  entries: SelfEntry[];
  nextKind: TimeEntryKind;
  canPunch: boolean;
  blockReason: string | null;
  retryAt: string | null;
  minGapMinutes: number;
};

const NOTICE_KEY = "mobieer:timeclock:location-notice";

const KIND: Record<TimeEntryKind, { label: string; icon: typeof LogIn; variant: "success" | "warning" | "secondary" | "danger" }> = {
  IN: { label: "Entrada", icon: LogIn, variant: "success" },
  BREAK_OUT: { label: "Saída para o intervalo", icon: Coffee, variant: "warning" },
  BREAK_IN: { label: "Volta do intervalo", icon: Coffee, variant: "secondary" },
  OUT: { label: "Saída", icon: LogOut, variant: "danger" },
};

const SOURCE: Record<SelfEntry["source"], string> = {
  MOBILE: "Celular",
  DEVICE_IMPORT: "Relógio",
  MANUAL: "Manual",
};

const actionLabel = (kind: TimeEntryKind, count: number) => {
  if (count === 0) return "Bater entrada";
  if (count >= 4 && kind === "IN") return "Registrar nova entrada";
  if (kind === "IN") return "Bater entrada";
  if (kind === "BREAK_OUT") return "Sair para o intervalo";
  if (kind === "BREAK_IN") return "Voltar do intervalo";
  return "Bater saída";
};

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Fortaleza", hour: "2-digit", minute: "2-digit" });

const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

/** Pede a posição só quando a pessoa marcou para compartilhar; falha vira "sem localização". */
function currentPosition(): Promise<GeolocationCoordinates | null> {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos.coords),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  });
}

export function MyTimeClockPage() {
  const qc = useQueryClient();
  const [shareLocation, setShareLocation] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(() => {
    try {
      return !localStorage.getItem(NOTICE_KEY);
    } catch {
      return true;
    }
  });

  const status = useQuery({
    queryKey: ["hr", "self-timeclock"],
    queryFn: () => apiGet<{ data: SelfStatus }>("/hr/timeclock/me"),
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });

  const punch = useMutation({
    mutationFn: async () => {
      const raw = shareLocation ? await currentPosition() : null;
      // aparelho sem fixação pode devolver 0,0; nesse caso o ponto vale sem localização
      const coords =
        raw && Number.isFinite(raw.latitude) && Number.isFinite(raw.longitude) && !(raw.latitude === 0 && raw.longitude === 0)
          ? raw
          : null;
      return apiPost<{ data: { entry: SelfEntry; nextKind: TimeEntryKind; retryAt: string }; message?: string }>(
        "/hr/timeclock/me/punch",
        {
          consent: shareLocation,
          lat: coords?.latitude ?? null,
          lng: coords?.longitude ?? null,
          accuracy: coords?.accuracy ?? null,
        }
      );
    },
    onSuccess: (r) => {
      if (shareLocation && !r.data.entry.location) {
        toast.warning("Ponto registrado, mas o aparelho não informou a localização.");
      } else {
        toast.success(r.message ?? "Ponto registrado");
      }
      qc.invalidateQueries({ queryKey: ["hr", "self-timeclock"] });
    },
    onError: (e) => toast.error(errorMessage(e, "Não foi possível registrar o ponto")),
  });

  const acknowledgeNotice = () => {
    try {
      localStorage.setItem(NOTICE_KEY, "1");
    } catch {
      // sem armazenamento: o aviso volta na próxima visita, sem travar o ponto
    }
    setNoticeOpen(false);
  };

  const data = status.data?.data;
  const entries = data?.entries ?? [];
  const last = useMemo(() => entries[entries.length - 1] ?? null, [entries]);
  const next = data?.nextKind ?? "IN";
  const action = actionLabel(next, entries.length);
  const releaseLabel = !data?.employee
    ? ""
    : !data.employee.selfTimeclockEnabled
      ? "Aguardando liberação"
      : data.employee.status !== "ACTIVE" || data.employee.terminatedAt
        ? "Ficha inativa"
        : "Ponto liberado";

  return (
    <div className="space-y-6">
      <PageHeader title="Meu ponto" description="Registre entrada, intervalo, volta e saída pelo celular." />

      {status.isLoading ? (
        <PageSkeleton />
      ) : status.isError ? (
        <EmptyState title="Não foi possível carregar seu ponto" description={errorMessage(status.error, "Tente novamente em instantes.")} />
      ) : !data?.employee ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Info className="h-8 w-8 text-muted-foreground" />
            <p className="font-medium">Seu usuário não está vinculado a uma ficha de colaborador</p>
            <p className="max-w-md text-sm text-muted-foreground">
              Peça ao RH para vincular seu usuário na ficha do colaborador e liberar o ponto pelo celular.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-lg">{data.employee.fullName}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Matrícula {data.employee.registration} · {dayLabel(data.day)}
                    </p>
                  </div>
                  <Badge variant={releaseLabel === "Ponto liberado" ? "success" : "warning"}>{releaseLabel}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border bg-muted/30 p-4 text-center">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Hora do servidor</p>
                  <p className="mt-1 font-mono text-3xl font-semibold tabular-nums">{timeOf(data.serverNow)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {last ? `Última batida: ${KIND[last.kind].label.toLowerCase()} às ${timeOf(last.timestamp)}` : "Nenhuma batida hoje"}
                  </p>
                </div>

                <Button
                  className="h-14 w-full text-base"
                  size="lg"
                  disabled={!data.canPunch || punch.isPending}
                  onClick={() => punch.mutate()}
                >
                  {punch.isPending ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Clock className="mr-2 h-5 w-5" />}
                  {action}
                </Button>
                {data.blockReason && (
                  <p className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
                    {data.blockReason}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  A hora é a do servidor. Para evitar batida duplicada, o sistema espera {data.minGapMinutes} minutos entre uma
                  marcação e outra.
                </p>

                <div className="space-y-3 rounded-md border p-3">
                  <div className="flex items-start gap-2">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="space-y-1">
                      <p className="text-sm font-medium">Localização (opcional)</p>
                      <p className="text-xs text-muted-foreground">
                        Com a caixa marcada, o sistema guarda a latitude e a longitude do aparelho neste momento para comprovar
                        o local do registro. Sem a caixa marcada, o ponto funciona normalmente e nenhuma localização é gravada.
                        A localização é usada só para o ponto, não é compartilhada com outras empresas e pode ser recusada a
                        qualquer momento. Base legal: consentimento (LGPD, art. 7º, I).
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={shareLocation} onCheckedChange={(v) => setShareLocation(v === true)} />
                    Compartilhar minha localização neste registro
                  </label>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Batidas de hoje</CardTitle>
              </CardHeader>
              <CardContent>
                {entries.length === 0 ? (
                  <EmptyState title="Nenhuma batida hoje" description="A primeira batida do dia será a entrada." />
                ) : (
                  <ol className="space-y-3">
                    {entries.map((entry) => {
                      const meta = KIND[entry.kind];
                      const Icon = meta.icon;
                      return (
                        <li key={entry.id} className="flex items-start gap-3">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted">
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{meta.label}</span>
                              <Badge variant={meta.variant}>{timeOf(entry.timestamp)}</Badge>
                              <span className="text-xs text-muted-foreground">{SOURCE[entry.source] ?? entry.source}</span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {entry.location
                                ? "Localização registrada com consentimento."
                                : entry.locationConsent
                                  ? "Consentimento de localização, mas o aparelho não informou a posição."
                                  : "Sem localização."}
                            </p>
                          </div>
                          <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-success" />
                        </li>
                      );
                    })}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="flex items-start gap-2 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              O ponto pelo celular precisa estar liberado pelo RH para a sua ficha. Em caso de erro, procure o RH para ajustar
              a marcação no espelho de ponto.
            </p>
          </div>
        </>
      )}

      {data?.employee && (
        <Dialog open={noticeOpen}>
          <DialogContent hideCloseButton>
          <DialogHeader>
            <DialogTitle>Aviso de localização no ponto</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>
              Antes de bater o ponto, é importante saber: a localização é <strong>opcional</strong>. Se você marcar a caixa
              “Compartilhar minha localização neste registro”, o sistema guarda a latitude, a longitude e a precisão do
              aparelho no momento da batida, apenas para comprovar o local de trabalho.
            </p>
            <p>
              Sem essa marcação, o ponto é registrado normalmente e nenhuma localização é gravada. Você pode recusar ou
              desmarcar a opção a qualquer momento, sem prejuízo ao registro do ponto.
            </p>
            <p>
              Os dados de localização ficam restritos ao RH da Mobieer e não são usados para outros fins. Base legal:
              consentimento (LGPD, art. 7º, I).
            </p>
          </div>
          <DialogFooter>
            <Button onClick={acknowledgeNotice}>Li e entendi</Button>
          </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

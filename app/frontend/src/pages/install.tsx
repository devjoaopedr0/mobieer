import { Download, Smartphone } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function InstallPage() {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isAndroid = /android/i.test(navigator.userAgent);
  return (
    <div className="space-y-4">
      <PageHeader title="Instalar no celular" description="Use a Mobieer como aplicativo no celular — bom para o ponto e para o check-in de montagem." />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Smartphone className="h-4 w-4" /> Android (Chrome)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>1. Abra este site no <b>Chrome</b> no celular.</p>
            <p>2. Toque no menu <b>⋮</b> (canto superior).</p>
            <p>3. Toque em <b>“Instalar app”</b> ou <b>“Adicionar à tela inicial”</b>.</p>
            <p>4. Confirme. O ícone da Mobieer vai aparecer na sua tela.</p>
            {isAndroid && <p className="text-foreground">Você está no Android — use o menu do Chrome para instalar.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Smartphone className="h-4 w-4" /> iPhone (Safari)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>1. Abra este site no <b>Safari</b> no iPhone.</p>
            <p>2. Toque no botão <b>Compartilhar</b> (quadrado com seta para cima).</p>
            <p>3. Role e toque em <b>“Adicionar à Tela de Início”</b>.</p>
            <p>4. Confirme. O ícone da Mobieer vai aparecer na sua tela.</p>
            {isIos && <p className="text-foreground">Você está no iPhone — use o botão Compartilhar do Safari.</p>}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardContent className="space-y-2 pt-6 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Depois de instalar</p>
          <p>Abra pelo ícone. O app abre em tela cheia e fica mais fácil de usar para <b>Meu ponto</b> (bater ponto) e para a <b>Área do montador</b> (check-in/check-out da montagem).</p>
          <p>Se você for bater ponto pelo celular, o RH precisa liberar o ponto no seu cadastro antes.</p>
        </CardContent>
      </Card>
    </div>
  );
}
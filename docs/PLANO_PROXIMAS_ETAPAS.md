# Plano de implementação — próximas etapas

Atualizado em 10/12/2026. Base: pedidos da Jéssica de 16/11 a 09/12 (lista de 25 itens) e o que já está no código.

## Onde estamos

| Situação | Itens |
|---|---|
| Na `main` | 1, 2, 4, 7, 10, 13, 18, 20; ponto por dia da semana; RT em "Acertar comissões"; cronograma de montagem com ambientes do contrato; relatório anual de contratos; pendências da montagem e diário de obra (PR #65) |
| Na `development`, PR #66 aberto, **falta o merge na `main`** | 14 (gasto por obra), 15 (custo do dia), 17 (boletos a emitir), dívida sem acordo → acordo, montadores no custo fixo, 19 (metalon e vidro na requisição), 22 e 23 (pedido de peças na área do montador, com comprimento, largura, espessura e módulo opcional) |
| Pronto, falta testar com dados reais | 12 (RT no orçamento), 16 (parcelas do contrato no financeiro) |
| Depende de resposta da Jéssica | 5, 6, 8, 9, 11 |
| A fazer | 3, 21, 24, 25, ponto pelo celular |
| Decisão do responsável pelo projeto | Consultor ler só contratos da própria carteira; acesso da Camila; check "Workers Builds: mobieer-landing" falhando |

Regras de trabalho: tudo vai primeiro para `development`; `main` só quando pedido. Migration só com aprovação, aplicada pela porta 5432, e o código que usa as colunas novas só sobe depois dela. O `.env` local aponta para o banco de produção: testar telas com a API falsa (porta 3333), nunca com login real.

## Etapa 1 — Publicar e conferir (curto)

1. Merge do PR #66 na `main` quando autorizado e com os checks da Vercel verdes.
2. Conferir em produção, com usuário do financeiro:
   - Ponto de equilíbrio: soma dos fixos + montadores; custo por dia útil e corrido.
   - Financeiro → Por obra: obras com despesas ligadas. Se aparecer vazio, os lançamentos não têm a obra ligada (orientar o financeiro).
   - Boletos a emitir: depende de a forma de pagamento das parcelas conter "boleto".
3. Testar 12 e 16 num orçamento real: RT com porcentagem e parcelas entrando no financeiro no aceite.
4. Montador: abrir a aba Peças, enviar um pedido e acompanhar até "Em produção" (é aí que entra no pedido de produção da obra, `parts-production.service.ts`).

## Etapa 2 — Item 3: PDF só com os ambientes escolhidos depois do envio

Problema: a seleção de ambientes fica bloqueada depois que o orçamento é enviado e exige nova versão ("trabalho triplicado").

- Separar "ambientes vendidos/do orçamento" de "ambientes que saem no PDF": a escolha do PDF vira só um filtro de impressão, editável em qualquer status, sem nova versão e sem mexer em valores aceitos.
- Backend: aceitar a lista de ambientes como parâmetro do PDF (`?rooms=`) ou guardar a última escolha no orçamento (campo novo → migration).
- Frontend (`quotes.tsx`): checkboxes "Sair no PDF" liberados após o envio; totais do PDF recalculados só com os marcados, com aviso de que o orçamento salvo não muda.
- Teste: regra de totais com ambientes filtrados.
- Antes: confirmar com a Jéssica (pergunta 7) se ela quer mudar a seleção depois do envio só para o PDF ou também para o valor.

## Etapa 3 — Itens 24 e 25: medição e montagem por ambiente

Hoje: a visita de medição (`MeasurementVisit`) tem uma data e pode cobrir vários ambientes; o cronograma de montagem já lista os ambientes do contrato (PR #63), mas a montagem na agenda não é ligada aos ambientes.

- 24 (medição): permitir agendar visitas separadas por ambiente, mostrando na obra quais ambientes já foram medidos e quais faltam. Provavelmente só tela, usando visitas separadas; verificar se a ligação visita × ambiente já existe antes de criar coluna.
- 25 (montagem): ligar a montagem agendada aos ambientes, com data prevista e prazo especial por ambiente.
  - Migration: tabela de ligação (montagem × ambiente, com data prevista e prazo) ou campos no item do cronograma.
  - Agenda → Montagens: filtro e cor por ambiente; atraso por ambiente.
  - Área do montador: tarefas do dia já trazem o ambiente; aproveitar.
- Teste: regra de atraso por ambiente.

## Etapa 4 — Item 21: importar a lista de compras (PDF "ListaCompra")

- Ler o PDF (chapas, bordas, acessórios) no backend e montar uma prévia em tabela.
- Como as colunas saem desalinhadas na extração, a prévia é obrigatória: alguém confere e corrige antes de salvar.
- Destino depende da pergunta 5 (requisição, lista de compras ou as duas). Sugestão: gerar requisição de insumos com tipo (chapa → INSUMO, borda → INSUMO/fita, acessórios → FERRAGEM/ACESSORIOS).
- Usar o PDF de 30/11 como amostra de teste (sem dados do cliente no repositório: anonimizar).

## Etapa 5 — Ponto dos funcionários pelo celular

Hoje o ponto vem da importação do aparelho (`/hr/timeclock/import`) e de marcação manual do RH.

- Botão "Bater ponto" para o próprio funcionário (entrada, intervalo, volta, saída), com hora do servidor.
- Registrar localização (com consentimento) e, opcional, foto; marcar a origem "celular" para separar do aparelho.
- Regras: impedir marcação duplicada em poucos minutos; o tipo segue a ordem do dia, como na importação.
- Permissão própria (ex.: `hr.timeclock.self`) e liberação por funcionário.
- Migration provável: origem e localização na marcação. Confirmar com o responsável se pode guardar localização (LGPD).

## Etapa 6 — Depois das respostas da Jéssica

| Item | Pergunta pendente | O que fazer depois |
|---|---|---|
| 5 | Número de contrato cancelado fica reservado ou pode ser reusado? Sugestão: não reusar | Ajustar a geração do número |
| 6 | O que era "corrigir isto do contrato" (26/11)? | — |
| 8 | Quais observações não saíram, em qual contrato? | Reproduzir e corrigir |
| 9 | Trocar o vendedor também muda responsável e comissão? | Campo de vendedor no contrato/orçamento |
| 11 | Margem de erro e mão de obra: % ou R$, por ambiente ou total, entra no preço? | Nova aba no orçamento, sem cobrar a mão de obra duas vezes |

## Ordem sugerida

1. Etapa 1 (publicar e conferir).
2. Mandar à Jéssica as perguntas das etapas 2 e 6 de uma vez.
3. Etapa 3 (montagem e medição por ambiente) — maior impacto na operação.
4. Etapa 5 (ponto pelo celular).
5. Etapa 4 (lista de compras), depois da resposta sobre o destino.
6. Etapa 2 e itens da etapa 6, conforme as respostas chegarem.

# Plano de implementação — próximas etapas

Atualizado em 15/12/2026, com as respostas do responsável pelo projeto. Base: pedidos da Jéssica de 16/11 a 09/12 (lista de 25 itens) e o que já está no código.

## Onde estamos

| Situação | Itens |
|---|---|
| Na `main` | 1, 2, 4, 7, 10, 13, 18, 20; ponto por dia da semana; RT em "Acertar comissões"; cronograma de montagem com ambientes do contrato; relatório anual de contratos; pendências da montagem e diário de obra (PR #65) |
| Na `main` desde 10/12 (PR #66, merge `4cdfb7f`) | 14 (gasto por obra), 15 (custo do dia), 17 (boletos a emitir), dívida sem acordo → acordo, montadores no custo fixo, 19 (metalon e vidro na requisição), 22 e 23 (pedido de peças na área do montador, com comprimento, largura, espessura e módulo opcional) |
| Pronto, falta testar com dados reais | 12 (RT no orçamento), 16 (parcelas do contrato no financeiro) |
| Na branch `feat/pdf-ambientes-escolhidos` desde 10/12 | Item 3 (PDF do orçamento só com os ambientes escolhidos, sem nova versão; vira documento separado, sem substituir o PDF completo) |
| Na `main` desde 10/12 (PR #67, merge `723ba2b`) | 24 e 25 (medição e montagem por ambiente; migration `20261210120000_medicao_e_montagem_por_ambiente` aplicada em 10/12 pela porta 5432) |
| Na `development` desde 10/12 (PR #68, merge `f4ab832`) | Etapa 5 (ponto pelo celular; migration `20261210130000_ponto_pelo_celular` aplicada em 10/12 pela porta 5432) |
| Na `development` desde 15/12 | Etapas 4 e 6: item 21 (importar lista de compras em PDF para requisição de insumos, com prévia obrigatória — sem migration); itens 5, 9 e 11 (numeração sem reuso, trocar vendedor, margem de erro e mão de obra; migration `20261211120000_margem_erro_mao_obra` aplicada em 11/12 pela porta 5432) |
| Ainda sem resposta | 6 e 8 (contrato) |
| Decisão do responsável pelo projeto | Consultor ler só contratos da própria carteira; acesso da Camila; check "Workers Builds: mobieer-landing" falhando |

## Decisões (respondidas em 10/12/2026)

| Item | Pergunta | Decisão |
|---|---|---|
| 5 | Número de contrato cancelado ou excluído pode ir para outro contrato? | **Não reusar.** O número fica com o cancelado e o próximo segue a sequência |
| 9 | Trocar o vendedor muda a comissão? | **Muda tudo:** nome no contrato, responsável pela venda e quem recebe a comissão |
| 11 | Margem de erro e mão de obra | **% sobre o custo de cada ambiente**, aumentando o preço. O custo do ambiente passa a ser lançado sem a mão de obra, para não cobrar duas vezes |
| 3 | O que a escolha de ambientes muda depois do envio? | **Só o PDF**, a qualquer momento, sem nova versão e sem mudar o valor salvo |
| 21 | Lista de compras em PDF vira o quê? | **Requisição de insumos** da obra, com os tipos preenchidos |
| Ponto | Guardar localização? | **Sim, com aviso** ao funcionário. Sem foto |
| 25 | Como agendar montagem por ambiente? | **Vários ambientes por montagem**, cada ambiente com data prevista e prazo especial próprio |

Ainda em aberto: itens 6 ("corrigir isto do contrato", 26/11) e 8 (quais observações não saíram e em qual contrato); Consultor ver só a própria carteira; acesso da Camila; check da landing.

Regras de trabalho: tudo vai primeiro para `development`; `main` só quando pedido. Migration só com aprovação, aplicada pela porta 5432, e o código que usa as colunas novas só sobe depois dela. O `.env` local aponta para o banco de produção: testar telas com a API falsa (porta 3333), nunca com login real.

## Etapa 1 — Publicar e conferir (curto)

1. ~~Merge do PR #66 na `main`~~ feito em 10/12.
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
- Decidido: só o PDF muda; o valor salvo do orçamento fica como está.

## Etapa 3 — Itens 24 e 25: medição e montagem por ambiente

Status em 10/12: implementado na `development` (visitas com ambientes próprios, cobertura da medição, ambientes da montagem com data prevista/prazo e atraso por ambiente, filtro na linha do tempo). A migration `20261210120000_medicao_e_montagem_por_ambiente` foi aplicada em 10/12 pela porta 5432 e o commit `91a405c` entrou na `main` pelo PR #67 (merge `723ba2b`).

Hoje: a visita de medição (`MeasurementVisit`) tem uma data e pode cobrir vários ambientes; o cronograma de montagem já lista os ambientes do contrato (PR #63), mas a montagem na agenda não é ligada aos ambientes.

- 24 (medição): permitir agendar visitas separadas por ambiente, mostrando na obra quais ambientes já foram medidos e quais faltam. Provavelmente só tela, usando visitas separadas; verificar se a ligação visita × ambiente já existe antes de criar coluna.
- 25 (montagem): cada montagem agendada escolhe vários ambientes; cada ambiente tem data prevista e prazo especial próprio (decidido).
  - Migration: tabela de ligação (montagem × ambiente, com data prevista e prazo) ou campos no item do cronograma.
  - Agenda → Montagens: filtro e cor por ambiente; atraso por ambiente.
  - Área do montador: tarefas do dia já trazem o ambiente; aproveitar.
- Teste: regra de atraso por ambiente.

## Etapa 4 — Item 21: importar a lista de compras (PDF "ListaCompra")

Status em 15/12: implementado na `development`. `POST /api/requisitions/shopping-list/preview` lê o PDF com as posições das colunas (reaproveita `extractPdfLines`) e devolve itens, grupos, avisos e o texto original de cada linha; `POST /api/requisitions/shopping-list` grava sempre como requisição de `INSUMOS`. A tela de requisições abre o PDF, mostra a tabela editável (descrição, tipo, quantidade, unidade, C×L×E e material) e só leva os itens ao formulário depois da conferência; nada é salvo na leitura. Sem migration: `kind`, `projectId`, `supplyType` e medidas já existiam. Testes com linhas sintéticas em `tests/lista-compras-pdf.test.ts`. Falta conferir com o PDF real de 30/11 (anonimizado), que não está no repositório.

- Ler o PDF (chapas, bordas, acessórios) no backend e montar uma prévia em tabela.
- Como as colunas saem desalinhadas na extração, a prévia é obrigatória: alguém confere e corrige antes de salvar.
- Destino decidido: requisição de insumos da obra, com tipo (chapa → INSUMO, borda → INSUMO/fita, acessórios → FERRAGEM/ACESSORIOS).
- Usar o PDF de 30/11 como amostra de teste (sem dados do cliente no repositório: anonimizar).

## Etapa 5 - Ponto dos funcionários pelo celular

Status em 10/12: implementado na `development` pelo PR #68 (merge `f4ab832`) — página "Meu ponto", permissão `hr.timeclock.self`, liberação individual na ficha do colaborador, origem `MOBILE`, hora do servidor, sequência automática entrada/intervalo/volta/saída, bloqueio de batida repetida por 2 minutos e localização opcional com consentimento explícito e aviso LGPD antes da primeira marcação. Backend com 838 testes passando, typecheck do backend e do frontend e build do frontend conferidos. A migration `20261210130000_ponto_pelo_celular` foi aplicada em 10/12 pela porta 5432.

Hoje o ponto vem da importação do aparelho (`/hr/timeclock/import`) e de marcação manual do RH.

- Botão "Bater ponto" para o próprio funcionário (entrada, intervalo, volta, saída), com hora do servidor.
- Registrar a localização com aviso ao funcionário (decidido; sem foto); marcar a origem "celular" para separar do aparelho.
- Regras: impedir marcação duplicada em poucos minutos; o tipo segue a ordem do dia, como na importação.
- Permissão própria (ex.: `hr.timeclock.self`) e liberação por funcionário.
- Migration: origem e localização na marcação. Texto do aviso de localização na tela antes da primeira marcação (LGPD).

## Etapa 6 — Contrato e orçamento (decididos)

Status em 15/12: itens 5, 9 e 11 implementados na `development`. A migração `20261211120000_margem_erro_mao_obra` foi aplicada pela porta 5432; `tsc`, 851 testes do backend, typecheck do frontend e build do frontend passaram.

- **5 — Numeração:** nunca reusar número. A geração passa a olhar o maior número já emitido, incluindo cancelados e excluídos (guardar o número em uso no registro de auditoria ao excluir). Teste: sequência com cancelado no meio.
- **9 — Trocar vendedor:** ação "Trocar vendedor" no orçamento aceito/contrato (permissão de gestão comercial). Muda o responsável do orçamento, o nome impresso no contrato e refaz as comissões em aberto para o novo vendedor; comissão já paga fica como está e gera aviso. Registro em auditoria.
- **11 — Margem de erro e mão de obra:** dois percentuais por ambiente (com padrão da loja nas configurações) aplicados sobre o custo antes do markup. Aviso na tela de que o custo deve vir sem mão de obra. Mostrar no resultado da venda quanto é margem de erro e quanto é mão de obra. Teste: cálculo do preço com os dois percentuais.
- **6 e 8:** aguardando resposta (o que corrigir em 26/11; quais observações e em qual contrato).

Implementado em 15/12:

- **5:** `contract-number.ts` passa a considerar também os números guardados na auditoria (`CONTRACT_GENERATED`, `CONTRACT_CANCELLED`, `PROJECT_DOCUMENT_DELETED`, `QUOTE_DELETED`); um contrato cancelado não devolve o número ao mesmo cliente/projeto, e a exclusão de documento guarda o número. Orçamento avança a sequência no momento da criação, então rascunho excluído não devolve número. Teste: `tests/contrato-numeracao.test.ts`.
- **9:** `PATCH /api/commercial/quotes/:id/seller` (permissão `commercial.manage`) troca o vendedor de contrato aceito, atualiza a comissão de VENDEDOR e quem recebe as comissões em aberto no financeiro; já pagas ficam como estão e geram aviso. Bloqueia comissão consolidada. Ação "Trocar vendedor" na tela de ações do orçamento.
- **11:** dois percentuais por ambiente (`errorMarginPercent`, `laborPercent`), com padrão da loja em Configuração de preços; mão de obra entra primeiro e a margem de erro incide sobre custo + mão de obra, antes do mark-up. O custo gravado continua sem mão de obra; o Resultado mostra os dois valores. Teste: `tests/orcamento-margem-mao-obra.test.ts`.

## Ordem sugerida

1. Etapa 1 (publicar e conferir).
2. Pedir à Jéssica os detalhes dos itens 6 e 8.
3. Etapa 3 (montagem e medição por ambiente) — maior impacto na operação.
4. Etapa 5 (ponto pelo celular).
5. ~~Etapa 4 (lista de compras)~~ feita em 15/12 (falta só testar com o PDF real de 30/11).
6. ~~Etapa 6 (numeração, trocar vendedor, margem e mão de obra)~~ e ~~etapa 2 (PDF por ambiente)~~ feitas; itens 6 e 8 seguem aguardando resposta.

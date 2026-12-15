# Pedidos da Jéssica de 01 a 15/12/2026 — plano de implementação

Feito em 15/12/2026 a partir da exportação do WhatsApp (só texto: **6 áudios, 5 vídeos e 2 imagens não vieram**; 2 links do Instagram não foram abertos). O código foi conferido nas branches `main`, `development` e no trabalho local ainda não publicado (commit `3274acb` e PR #70).

## 1. O que ela pediu e onde está

| # | Data | Pedido | Situação |
|---|---|---|---|
| A | 03/12 | Vencimentos das parcelas "ainda não alterando direito" | **Feito**: mudar forma de pagamento pelo editor do contrato (PR #64). Conferir com ela num contrato real |
| B | 04 e 09/12 | Diário de obra em montagens (modelo da planilha de visita) e aba de pendências de finalização (planilha "Plano de ação" e PDF pós-montagem) | **Feito** (PR #65) |
| C | 07 e 08/12 | Ponto considerando domingo; poder editar o dia | **Feito**: jornada por dia da semana e feriados (PR #63); ajuste manual de marcação no RH |
| D | 03/12 | "Transformar em app" para check-in e checkout | **Em parte**: o site já tem manifesto e pode ser instalado na tela inicial; o ponto pelo celular está na `main` (PR #68/#69) e o check-in do montador existe na área do montador. Falta o passo a passo de instalação e liberar o ponto de cada funcionário no RH |
| E | 08/12 | Relatório anual dos contratos fechados | **Feito** (PR #63, CSV na aba Contratos) |
| F | 08 e 11/12 | Anexar o boleto ou ler o código e ele ir para contas a pagar | **Já existe**: Financeiro → Documentos → "Ler boleto" (digitando, câmera, foto ou PDF) cria a conta a pagar com o boleto anexado. Ela pode não ter achado: ver etapa 2 |
| G | 09/12 | RT "ainda não conseguimos acrescentar" | **Feito** (PR #63: RT no "Acertar comissões" de orçamento enviado/aceito). Falta testar com ela (item 12) |
| H | 09/12 | Edição do contrato | **Feito** (PR #64); itens 6 e 8 seguem sem resposta |
| I | 10/12 | "E o relatório financeiro" | **Não está claro** qual relatório (pergunta 4) |
| J | 10 e 14/12 | Margem de erro no orçamento, em % "em cima do projeto" | **Em andamento** no commit local `3274acb` (margem de erro e mão de obra por ambiente, com padrão da loja). Falta o campo único para o projeto inteiro (etapa 3) |
| K | 11/12 | Os contratos entram na previsibilidade? (respondido "entram sim") | **A conferir**: as parcelas só entram no fluxo de caixa previsto se o aceite gerou o financeiro (opção marcada no aceite). Ver etapa 1 |
| L | 13/12 | Opção de mudar o responsável do orçamento | **Em andamento** no commit local `3274acb` ("Trocar vendedor": responsável, nome no contrato e comissões em aberto) |
| M | 14/12 | Ver a métrica dos orçamentos em aberto | **Em parte**: o consultor vê os seus em "Meu dia" e o painel de operação mostra a contagem. Falta a visão da equipe (etapa 4) |
| N | 14/12 | Opção "fora do estado" no orçamento | **A fazer, depende da pergunta 1** |
| O | 14/12 | Ao gerar o orçamento, não apagar os demais ambientes (o cliente volta a comprar) | **Em andamento**: PR #70 (PDF só com os ambientes escolhidos, sem mexer no orçamento) e o botão "Orçar os ambientes que ficaram de fora" (PR #60). Falta confirmar com ela que é isso |

Fora do sistema: reunião pendente (ela só pode pela manhã); entrega do notebook.

## 2. Perguntas para a Jéssica

1. **Fora do estado (N):** o que muda quando a obra é fora do estado? Frete/deslocamento, hospedagem e diária da equipe, imposto (diferença de ICMS), prazo de entrega? É um valor fixo, um % sobre o projeto ou depende da distância?
2. **Margem de erro (J):** um único % para o projeto inteiro resolve, ou às vezes precisa de um % diferente em algum ambiente?
3. **Métrica dos orçamentos em aberto (M):** o que ela quer ver? Sugestão: quantidade e valor em aberto, por consultor, por idade (até 7, 15, 30 e mais de 30 dias) e taxa de fechamento do mês.
4. **Relatório financeiro (I):** qual relatório? DRE do mês, fluxo de caixa, contas a pagar e receber, gasto por obra (Financeiro → Por obra)?
5. **Áudios:** pedir a exportação com mídia ("Incluir mídia") para ouvir os áudios de 09/12 (3), 11/12 (boletos) e 13/12 (responsável do orçamento).

## 3. Etapas

### Etapa 1 — Publicar e conferir com ela (curto, sem código novo)
- Concluir o merge em andamento (PR #70 na `development`), publicar o commit `3274acb` (tem migration: aprovar antes de rodar) e levar à `main` junto com o PR #71.
- Na reunião, mostrar: Ler boleto (F), RT no acerto de comissões (G), mudar forma de pagamento no contrato (A/H), ponto por dia da semana (C), diário e pendências (B), relatório anual (E), Por obra e custo do dia.
- Previsibilidade (K): conferir no fluxo de caixa previsto se as parcelas dos contratos aceitos aparecem. Se algum contrato aceito não gerou o financeiro, gerar pelo "Acertar comissões"/parcelas do orçamento.

### Etapa 2 — Boleto para contas a pagar mais à mão (F)
- Botão "Ler boleto" também no topo de Contas a pagar e no painel do Financeiro, não só em Documentos.
- Arrastar um ou vários PDFs de boleto de uma vez: cada um vira uma prévia (fornecedor, valor, vencimento) para confirmar antes de salvar.
- Avisar quando o mesmo código de barras já foi lançado (boleto em dobro).
- Teste: leitura de vários PDFs e bloqueio do código repetido.

### Etapa 3 — Margem de erro do projeto (J), depois do `3274acb`
- No orçamento, campo "Margem de erro do projeto (%)" que aplica o mesmo % a todos os ambientes; o ambiente ainda pode ter o seu.
- Mostrar no resumo do orçamento quanto a margem de erro somou ao preço.
- Sem migration se o % do projeto só preencher os ambientes; com migration se precisar guardar o % no orçamento.

### Etapa 4 — Orçamentos em aberto (M)
- Painel em Comercial: orçamentos enviados e não aceitos/recusados, com quantidade, valor, idade, consultor e próximo retorno.
- Filtros por consultor e período; atalho para abrir o orçamento.
- Taxa de fechamento do mês (aceitos ÷ enviados) e valor perdido (recusados).
- Teste: regra das faixas de idade e da taxa de fechamento.

### Etapa 5 — Fora do estado (N), depois da pergunta 1
- Marcar "obra fora do estado" no orçamento (ou deduzir do endereço da obra) e aplicar o que ela definir: acréscimo em % ou valor, frete/deslocamento e diárias, prazo maior.
- O acréscimo aparece no PDF e no contrato como item separado ou embutido, conforme ela escolher.
- Provável migration (campo no orçamento).

### Etapa 6 — "App" para check-in e checkout (D)
- Página curta "Instalar no celular" (Android e iPhone) e aviso de instalação no primeiro acesso pelo celular.
- Conferir no celular: área do montador (check-in/checkout) e Meu ponto em tela cheia.
- App de loja (Play Store/App Store) só se ela pedir: é outro projeto.

## 4. Ordem sugerida
1. Etapa 1 e mandar as perguntas da seção 2.
2. Etapa 2 (boleto) e etapa 4 (orçamentos em aberto), que não dependem de resposta.
3. Etapa 3 assim que o `3274acb` estiver publicado.
4. Etapa 6.
5. Etapa 5 depois da resposta sobre "fora do estado".

## 5. Respostas de 15/12/2026 e o que foi feito

| Pergunta | Resposta | Feito |
|---|---|---|
| Fora do estado | Não muda nada por enquanto: só a opção | Marcação "Obra fora do estado" no orçamento (migration `20261215120000_orcamento_fora_do_estado`) |
| Margem de erro | Uma margem de erro só | Campo "Margem de erro do projeto (%)" aplicado a todos os ambientes; saiu o campo por ambiente |
| Métricas | Reunir métricas importantes da empresa, mensal ou anual | Financeiro → Indicadores da empresa (vendas, orçamentos, financeiro, operação, comparação com o período anterior) |
| Relatório financeiro | O relatório financeiro do sistema | Botão "Relatório financeiro (PDF)" nos indicadores: resumo, contas em aberto, caixa por mês, DRE, categorias e vendas por consultor |

Commit `e4b01af` na `development`. Falta: aplicar a migration, publicar e mostrar à Jéssica; etapas 2 (boleto mais à mão) e 6 (instalar no celular) continuam.

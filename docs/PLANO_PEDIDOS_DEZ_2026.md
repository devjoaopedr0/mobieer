# Pedidos da Jéssica de 01 a 15/12/2026 — plano de implementação

Feito em 15/12/2026 a partir da exportação do WhatsApp (só texto: **6 áudios, 5 vídeos e 2 imagens não vieram**; 2 links do Instagram não foram abertos). O código foi conferido nas branches `main`, `development` e no trabalho local ainda não publicado (commit `3274acb` e PR #70).

## 1. O que ela pediu e onde está

| # | Data | Pedido | Situação |
|---|---|---|---|
| A | 03/12 | Vencimentos das parcelas "ainda não alterando direito" | **Feito**: mudar forma de pagamento pelo editor do contrato (PR #64). Conferir com ela num contrato real |
| B | 04 e 09/12 | Diário de obra em montagens (modelo da planilha de visita) e aba de pendências de finalização (planilha "Plano de ação" e PDF pós-montagem) | **Feito** (PR #65) |
| C | 07 e 08/12 | Ponto considerando domingo; poder editar o dia | **Feito**: jornada por dia da semana e feriados (PR #63); ajuste manual de marcação no RH |
| D | 03/12 | "Transformar em app" para check-in e checkout | **Feito**: site instalável, ponto no celular (PR #68/#69), check-in do montador e página "Instalar no celular" com passo a passo (etapa 6). Falta só liberar o ponto de cada funcionário no RH |
| E | 08/12 | Relatório anual dos contratos fechados | **Feito** (PR #63, CSV na aba Contratos) |
| F | 08 e 11/12 | Anexar o boleto ou ler o código e ele ir para contas a pagar | **Feito**: leitura no Financeiro/Documentos, aviso e bloqueio de boleto duplicado e importação de vários PDFs com prévia (etapa 2) |
| G | 09/12 | RT "ainda não conseguimos acrescentar" | **Feito** (PR #63: RT no "Acertar comissões" de orçamento enviado/aceito). Falta testar com ela (item 12) |
| H | 09/12 | Edição do contrato | **Feito** (PR #64); itens 6 e 8 seguem sem resposta |
| I | 10/12 | "E o relatório financeiro" | **Feito**: "Relatório financeiro (PDF)" em Indicadores da empresa (commit `e4b01af`) |
| J | 10 e 14/12 | Margem de erro no orçamento, em % "em cima do projeto" | **Feito**: campo único "Margem de erro do projeto (%)" aplicado a todos os ambientes (commit `e4b01af`) |
| K | 11/12 | Os contratos entram na previsibilidade? (respondido "entram sim") | **A conferir**: as parcelas só entram no fluxo de caixa previsto se o aceite gerou o financeiro (opção marcada no aceite). Ver etapa 1 |
| L | 13/12 | Opção de mudar o responsável do orçamento | **Feito**: "Trocar vendedor" no orçamento (`3274acb`, já publicado) |
| M | 14/12 | Ver a métrica dos orçamentos em aberto | **Feito**: aba "Em aberto" em Comercial, com visão da equipe, filtros e atalho (etapa 4) |
| N | 14/12 | Opção "fora do estado" no orçamento | **Feito**: marcação "Obra fora do estado" (`e4b01af`); só não muda preço/prazo, conforme resposta de 15/12 |
| O | 14/12 | Ao gerar o orçamento, não apagar os demais ambientes (o cliente volta a comprar) | **Feito**: PR #70 (PDF só com os ambientes escolhidos, sem mexer no orçamento) e o botão "Orçar os ambientes que ficaram de fora" (PR #60). Falta confirmar com ela que é isso |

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
- Taxa de fechamento do período (aceitos ÷ (aceitos + recusados)) e valor perdido (recusados).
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

Commit `e4b01af` na `development`. A migration `20261215120000_orcamento_fora_do_estado` já foi aplicada (`prisma migrate status`: banco em dia).

## 6. Fechamento em 17/12/2026

Etapas 2, 4 e 6 concluídas em `development` (aguardando publicação):

| Etapa | O que entrou |
|---|---|
| 2 — boleto mais à mão | Aviso de código de barras já lançado na leitura e bloqueio no cadastro de boleto/fatura com o mesmo `docNumber`; importação de vários PDFs com prévia (fornecedor, valor, vencimento, categoria, descrição) e opção de salvar um ou todos; "Ler boleto" e "Importar boletos (PDF)" no topo do Financeiro e na aba Documentos |
| 4 — orçamentos em aberto | Aba "Em aberto" em Comercial: enviados não aceitos/recusados (última versão), quantidade/valor/idade/consultor/retorno combinado e lembrete, filtros por consultor e período (mês/ano/todos), atalho para abrir o orçamento, taxa de fechamento e valor perdido. Reusa `indicators.rules.ts`; 3 testes novos cobrem faixas de idade, lista e fechamento |
| 6 — instalar no celular | Página "Instalar no celular" (Android/Chrome e iPhone/Safari), rota `/instalar` e item no menu |

Validação: `npm run build --workspace backend` OK, `npm test --workspace backend` (860 testes) OK, `npm run typecheck --workspace frontend` OK, `npm run build --workspace frontend` OK.

Ainda pendente (fora do código): publicar e mostrar à Jéssica, conferir previsibilidade (K) com caso real, respostas sobre os itens 6 e 8 do contrato e exportação dos áudios do WhatsApp com mídia.

## 7. Pedidos de 15 a 21/12/2026 (conferência, atualizada em 22/12)

| Pedido | Situação |
|---|---|
| Margem de erro (17/12) | Pronto na main: uma margem só por projeto |
| Quantidade de orçamentos (16/12) | Pronto na main: Indicadores da empresa (criados, enviados, aceitos, recusados, em aberto) |
| Transformar o site em app (17/12) | Instalação pelo navegador na main (etapa 6); app de loja ainda não |
| Peças especiais com valor e descrição (17/12) | Já existe: ambiente marcado "Item especial" com custo e descrição; confirmar com ela se quer outra coisa (ex.: peça avulsa dentro do ambiente) |
| Especificações dos ambientes no contrato (21/12) | Pronto na main (`62398a2`) |
| Desconto não atualiza o contrato (21/12) | Pronto na main (`62398a2`): contrato salvo passa a acompanhar total e desconto |
| Motivo do cliente não querer o orçamento (16/12) | Pronto na main (`4ad20de`): "Cliente recusou" pede o motivo, e os Indicadores mostram os motivos do período |
| Produção em andamento por ambiente (17/12) | Pronto na main (`40cdec9`): quadro "Produção por ambiente" no pedido da fábrica |
| Métrica de cortes, fitamento etc. (17/12) | Pronto na main (`4ad20de`): Produtividade mostra peças, unidades e quem fez em cada etapa. Os m² cortados e os metros de fita entraram na development em 22/12 (metros só para peças vindas do CSV do Promob com os cantos) |
| "Opção pra colocar todos" (15/12, imagem) | Não dá para saber pela exportação (imagem oculta) |
| Ajuste do contrato só via Word (21/12) | Ver com ela no vídeo; o editor do sistema deve cobrir depois da correção acima |

### O que falta (depende de resposta)

| Assunto | Pergunta |
|---|---|
| "Opção pra colocar todos" (15/12) | Todos o quê, e em qual tela? A imagem não veio na exportação |
| Peças especiais (17/12) | O ambiente "Item especial" resolve, ou é peça avulsa dentro de um ambiente? |
| Contrato pelo Word (21/12) | Depois da correção das especificações e do desconto, ainda precisa do Word? Para quê? |
| Itens 6 e 8 do contrato | O que corrigir (26/11) e quais observações não saíram, em qual contrato? |
| App de loja (17/12) | O site instalado no celular basta, ou quer Play Store/App Store? |
| Contratos por carteira | Respondido em 22/12 e feito na development: o consultor vê e baixa só os contratos das próprias vendas; ADM, Comercial e os outros setores veem todos |
| Acesso da Camila | Resolvido (22/12) |

## 8. Pedidos de 22/12/2026 (feitos em 23/12, sem migration)

- **Perfil na requisição de peças:** cada peça escolhe "Peça" ou "Perfil". Perfil tem tipo, cor, tamanho e espessura do MDF; continuam ambiente, quantidade, código, módulo, descrição, motivo e observação; saem largura, plano de corte e fita. O tipo é gravado no começo da descrição ("Perfil Cava — ...") e na folha o tamanho vem logo depois dele.
- **Contrato por ambiente (opcional):** em "Gerar ou editar contrato", a venda com mais de um ambiente pode sair num contrato só ou num para cada. Cada um tem número, texto e assinatura próprios; desconto e parcelas são proporcionais e a soma fecha com a venda. Inteiro e por ambiente não valem juntos: gerar um tira o outro do portal, e contrato assinado bloqueia a troca. Adendo não entra nos contratos por ambiente. As parcelas do financeiro não mudam.

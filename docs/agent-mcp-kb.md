# Agent KB: CLI como MCP

Este guia capacita agentes a usarem a CLI `cange` como se fosse um conjunto de tools MCP.

## Modelo operacional

- Cada comando da CLI é uma chamada de tool.
- `read-only`:
  - consulta estado/contexto
  - não altera dados
- `mutation`:
  - altera dados no Cange
  - sempre executar com validação e dry-run quando aplicável

Comando base recomendado para agentes:

```bash
pnpm cli --output json <comando>
```

> **Fonte de verdade em runtime:** antes de adivinhar de memória, rode
> `pnpm cli manifest --output json`. Ele lista TODOS os comandos, flags (com
> required/tipo), o envelope de saída e um exemplo por comando — gerado do
> registry, sempre atualizado com o kit. Para um comando específico:
> `pnpm cli <comando> --help` já documenta o envelope que ele retorna.
>
> **stdout é só o dado.** O JSON sai limpo em pipe **sem `--silent`** (o banner
> do pnpm foi silenciado via `.npmrc`). Sem `--output`, o modo é **json quando
> a saída é um pipe** e pretty no terminal. Logs/avisos/erros vão para **stderr**.

## Exit codes (categoria do erro)

Estáveis e distintos — roteie retry/correção pelo code, sem parsear a mensagem:

| code | categoria |
|---|---|
| 0 | sucesso |
| 1 | erro inesperado / não categorizado |
| 2 | uso ou validação (comando/flag inválido, payload inválido) |
| 3 | autenticação (credenciais ausentes/inválidas) |
| 4 | rede ou API do Cange |
| 5 | **sucesso PARCIAL em lote** (parte processada, parte não) |
| 6 | **ferramenta de API falhou** (`cange tool call` com `success:false`: o serviço externo recusou ou não respondeu) |

Erro de uso (exit `2`) ensina o comando certo: valor solto (`register entries 183`)
e opção que o comando não tem viram `Você quis dizer: cange ...`, com o comando pronto
também no campo `suggestion` do JSON; sem um comando só, a mensagem lista as opções do
comando e quem aceita a opção. Sem nada disso, a rota de discovery
(`cange manifest` / `cange <grupo> --help`).

> **Exit 6 não é erro do Cange.** O Cange disparou a ferramenta e o serviço externo
> falhou; a mensagem diz o nome, o status e o host. Conte como falha na resposta e não
> busque o dado em outra fonte por conta própria (só vale outra ferramenta de API com a
> mesma finalidade, uma vez). Erro do próprio Cange no invoke continua exit `4`.

> **Exit 5 nunca é "deu certo".** Ele sai de operações em lote (`card create`
> com `--payload-dir`/`--payloads`, `card read --card-ids`) quando parte dos
> itens não passou. Ao recebê-lo: use SÓ os ids que vieram no resumo, reprocesse
> os payloads listados em `failures`/`notAttemptedPayloads` e, se não der para
> concluir, reporte a tarefa como PARCIAL — nunca deduza ids que não foram
> retornados.

## Limite de requisições (rate limit) — e por que ele vira perda de dados

A API limita **por chave**: **10 req/s em leitura** e **20 req/s em escrita**.
Estourar não devolve só um 429 pontual: **a chave fica bloqueada por ~5 minutos**.

Foi assim que um lote de 28 cards virou 20 (runs 34/35 do agente Comprador):
os creates saíram numa rajada de shell (`for f in *.json; do cange card create …`),
a chave bloqueou no meio, 8 falharam — e, como ninguém conferia o retorno de cada
comando, o agente seguiu vinculando os 28 ids que **esperava**. 8 nunca existiram.

Regras:

- **Nunca** crie cards num loop de shell. Use o LOTE: `card create --payload-dir <dir>`
  (ou `--payloads a.json,b.json`) — 1 autenticação, throttle abaixo do teto,
  retry em 429, parada automática se a chave bloquear e resumo por payload.
- Leitura de vários cards: `card read --card-ids <a,b,c>` (já vem com throttle).
- `--rps` ajusta a taxa (default: 8/s escrita, 6/s leitura); o CLI recusa valores
  acima do teto do backend.
- **Confira sempre o retorno**: os ids que existem são os que o comando devolveu.

## Setup resiliente (pnpm)

- Rodar `pnpm install`.
- Se ocorrer `ERR_PNPM_IGNORED_BUILDS`:
  - `pnpm approve-builds`
  - aprovar apenas `esbuild`
  - rodar `pnpm install` novamente
- Nunca apagar `pnpm-lock.yaml` como workaround.

## Convenções de input (crítico)

- `--payload` sempre recebe caminho de arquivo JSON (ex: `--payload ./payloads/comment.json`).
- Não enviar JSON inline em `--payload`.
- Em mutações, chaves de input fora de `values` usam camelCase (`flowId`, `cardId`, `registerId`, `formAnswerId`).
- Exceção: dentro de `values`, a chave deve ser exatamente `field.name` (pode ser hash/string não legível).

## Contrato padrão de saída

Convenção (também exposta em `manifest.envelopeConvention` e no `--help` de cada comando):

- leituras de lista:
  - coleção primária enriquecida para decisão: `summaries` (ou `views`, `fields`)
  - `total`: quantidade
  - `raw`: payload original da API (quando presente; pode ser pesado)
- leitura unitária:
  - `summary` (enriquecido) + `raw`
- query V2 (`flow query`, `card list` no motor V2): `summaries[]` + `engine`, `total`, `totalCount`, `truncated`, `executionStats`
- mutações com `--dry-run`:
  - `dryRun: true`, `executed: false`, `payload`, `note`

> **Regra:** campos legíveis (ex.: `stepName`, `fieldValues`) vivem SEMPRE na
> coleção enriquecida (`summaries`/`summary`), NUNCA em `raw`. Confirme o envelope
> exato de qualquer comando em `pnpm cli <comando> --help`.

## Catálogo de tools (comandos)

### Discovery/contexto (read-only)

- `pnpm cli manifest` — **fonte de verdade**: todos os comandos, flags, envelope e exemplos (gerado do registry)
- `pnpm cli my-flows`
- `pnpm cli my-registers`
- `pnpm cli my-tasks`
- `pnpm cli notifications --is-archived N`
- `pnpm cli flow get --id-flow <id>`
- `pnpm cli register get --id-register <id>`
- `pnpm cli fields by-flow --flow-id <id> [--form-id <id>] [--raw]`
  - Default é digest: `{ summaries[], total }` (era emitido 4× — raw/fields/summaries/summary). `--raw` devolve o envelope antigo completo.
- `pnpm cli fields by-register --register-id <id>`
- `pnpm cli template flow-create --flow-id <id>`
- `pnpm cli template register-create --register-id <id>`
- `pnpm cli template step-move --flow-id <id> --from-step-id <id> --to-step-id <id>`
- `pnpm cli card get --flow-id <id> --card-id <id> [--field-ids <id1,id2>] [--raw] [--raw-full]`
  - Default devolve SÓ `{ summary }` (leve). `--raw` inclui a resposta crua com vínculos compactados (`valueCardFlow` → `{id_card,title}`); `--raw-full` = raw intocado (**pesado**, 8MB+ em card com muitos vínculos — evite). `--summary-only` é legado/no-op (o default já é o summary). Em automação, `--flow-id`/`--card-id` defaultam de `RUNNER_FLOW_ID`/`RUNNER_CARD_ID`.
- `pnpm cli card list --flow-id <id> [--step-id <id>] [--view-id <id>] [--engine auto|v1|v2] [--limit <n>]`
  - Por padrão (`auto`) prioriza o motor **V2** (mais rápido) com fallback V1; retorna `engine`/`totalCount`/`truncated`/`executionStats` além de `summaries`/`total`.
  - `--with-pre-answer/--with-time-tracking/--test-model` só existem no V1 e forçam o caminho legado.
- `pnpm cli flow query --flow-id <id> [--view-id <id>] [--search <txt>] [--step-id <id>] [--engine auto|v1|v2] [--limit <n>]`
  - Busca priorizando V2, aceita **visualização salva** e busca textual (scope `flow` automático sem view).
- `pnpm cli flow views list --flow-id <id> [--include-schema]`
  - Lista as **visualizações (views salvas)** do flow com resumo de filtros/colunas/ordenação (usar `.views`; `raw` é pesado).
- `pnpm cli activity card --card-id <id> [--flow-id <id>]`
  - O que mudou no cartão (`GET /activity/summary` com `card_id`): totais por tipo e pessoa, automações por situação e os 100 eventos mais recentes, com os mesmos eventos da aba Atividades. Lê o cartão antes: sem acesso é erro.
- `pnpm cli activity flow --flow-id <id> [--from <aaaa-mm-dd>] [--to <aaaa-mm-dd>]`
  - O que foi feito no fluxo no período (padrão: hoje, dia de Brasília). Administrador do fluxo recebe tudo; os demais papéis, só os eventos dos cartões que veem, com o aviso em `escopo`. O plano pode reduzir o período: vale `periodo.aplicado`.
- `pnpm cli register statement --entry-id <id> [--field-id <id>] [--from <aaaa-mm-dd>] [--to <aaaa-mm-dd>]`
  - Movimentações de saldo de um registro (`GET /transaction/statement`), por campo: `saldo_do_campo`, `saldo_do_extrato`, `diferenca`, entradas, saídas, `por_dia` e as 60 mais recentes com o saldo depois de cada uma. Quando alguma saída fica fora das 60, `saidas_por_cartao` traz as saídas do período por cartão de origem, da maior para a menor, e `outras_saidas` soma o que passou de 60 cartões. Exige acesso direto ao cadastro (404 igual ao de inexistente). Cartão de origem que quem pede não vê sai como "Cartão que você não acessa".
- `pnpm cli time-tracking list --card-id <id> [--flow-id <id>]`
  - Horas lançadas no cartão (`GET /time-tracking/by-card`): `{ cardId, flowId, title, total{seconds, time}, entriesTotal, byPerson[], byStep[], running[], warning?, entries[], note? }`. Totais = soma de `duration` (segundos) dos concluídos, como a tela; `running` fica à parte; `entries` = 60 mais recentes. Só nomes de pessoas. Lê o cartão antes (a rota devolve `[]` tanto sem acesso quanto sem horas).
- `pnpm cli indicator list --flow-id <id>`
  - Indicadores do painel do flow (`GET /panel/by-flow`): `{ flowId, total, panels[{id, name, hasFilter, includesArchived, indicators[{hash, title, type}]}], message? }`. Página incorporada (`EMBED`) não entra. Sem painel: `total: 0` e `message`.
- `pnpm cli indicator get --flow-id <id> --hash <hash>`
  - Valor de um indicador (`POST /panel/data-element/v2`, leitura), com o filtro salvo (`schema_view`) e os arquivados (`isWithArchived`) do painel, como a tela: `{ flowId, panel, hash, title, type, filterApplied, includesArchived, engine, unsupported, total, rows[], unit?, topLimit?, message?, warning?, note? }`. Gráfico: `rows[{label, series?, value}]` na ordem da tela, com o "N primeiros" (`topLimit`) e a linha acumulada aplicados. Tabela dinâmica: `rowsBy`, `columnsBy?`, `columns?`, `values` e `rows[{row, values}]`. Saída até 100 linhas e 24 colunas (`warning`). `unsupported: true` = não dá para calcular neste fluxo (não é zero). Depende do back do card #1352363.
- `pnpm cli comment list --flow-id <id> --card-id <id> [--full]`
  - Default é digest: `{ summaries[], total }` com `description` capada em 800 chars (marcador ensina o caminho de volta). `--full` devolve `{raw, summaries[], total}` com o teor COMPLETO (pesado — comentários com transcrição chegam a 100KB+). `--summary-only` é legado (o digest já é o default). `--flow-id` defaulta de `CANGE_CARD_FLOW_ID`; sem ele, o kit descobre o fluxo pelo número do cartão (`GET /card/locate`, saída com `resolved`).
- `pnpm cli card emails --card-id <id> [--flow-id <id>] [--limit <n>] [--email-id <id>]`
  - E-mails do cartão, como a aba E-mail da tela: `{ shown, more?, emails[{emailId, direction, from, to, cc?, subject, date, attachments[]}] }`, mais novos primeiro (padrão 10, até 100). `--email-id` devolve o texto inteiro de um (`text`, capado em 6000). Lê o cartão antes (a lista da tela só confere o fluxo): quem não lê o cartão não lê os e-mails. `--flow-id` defaulta de `CANGE_CARD_FLOW_ID`; sem ele, o kit acha o fluxo pelo número do cartão.
- `pnpm cli card whatsapp --card-id <id> [--flow-id <id>] [--limit <n>] [--full] [--all]`
  - Conversa de WhatsApp do cartão (#1647180): `{ cardId, total, truncated, more?, conversations[{id, channel, contact, phone, status, hasMore, messages[{id, at, dir, type, text, status, attachmentId?, template?, error?}]}], note }`, em ordem cronológica. Por padrão só as mensagens a partir da criação do cartão (menos 2 min; a conversa é do contato): `since`, `olderOmitted` e `older` dizem o corte e quantas anteriores ficaram de fora; `--all` traz a conversa inteira. Padrão 100 mensagens no total do cartão (as mais recentes; teto 300), texto cortado em 1500 caracteres com marcador (`--full` traz inteiro). Lê o cartão antes: quem não lê o cartão não lê a conversa. Sem conversa: `total: 0`, `conversations: []` e `message`. Rotas: `GET /whatsapp-conversation/by-card/:card_id` e `GET /whatsapp-conversation/:id/messages` (back #1647180).
- `pnpm cli card history --card-id <id> [--flow-id <id>] [--full]`
  - Histórico de movimentação do cartão (`GET /card/moviment`, ordenado no kit por entrada e, no empate, pelo id da linha): `{ cardId, title, flowId, complete?, total, warning?, sequence, passages[{order, step, entered, enteredBy, exited?, exitedBy?, time, days, current?, since?}], note }`. Uma passagem por linha de `card_movement` (idas e voltas separadas), datas dd/mm/aaaa HH:MM no horário de Brasília, tempo em texto e em dias inteiros, a etapa atual com `current` e `since`; as 60 mais recentes, com `warning` no corte. Só o nome de quem moveu (nada de e-mail, avatar ou id). Sem movimento: `{ cardId, title, flowId, total: 0, note }`. Lê o cartão antes: quem não lê o cartão recebe o 404 de inexistente. `--full` inclui `raw`. Sem `--flow-id`, usa o fluxo do cartão do run ou acha pelo número do cartão.
- Checklists do cartão vêm em `card read`/`card get` (`checklists` [{id, name, done, total, pending, items[{id, description, checked, checkedBy, updatedAt?}], truncated?}]; até 60 itens na saída, as contagens são de todos). O `id` do item é o que o `card checklist check --item` usa.
- `pnpm cli my-registers [--name <search>]`

### Mutações

- `pnpm cli card create --payload <path-to-json> [--validate-fields] [--dry-run]`
- `pnpm cli card create --payload-dir <dir> | --payloads <a.json,b.json> [--rps <n>] [--max-retries <n>]`
  - **LOTE** (use SEMPRE que forem 2+ cards): valida todos os payloads antes de mutar, cria com throttle + retry **só em 429** (5xx/timeout NÃO são repetidos — o create não é idempotente; o item vira falha pedindo para CONFERIR se o card existe), PARA se a chave bloquear ou se o gate de agente devolver 403, e devolve `{ requested, created, failed, notAttempted, cardIds, cards[], failures[], notAttemptedPayloads[], aborted?, warning? }`. Lote incompleto sai com **exit 5**; lote em que nada foi criado sai com a categoria do erro.
- `pnpm cli card update --card-id <id> [--due <data>] [--responsible <pessoa>] | [--add-tag <etiqueta> | --remove-tag <etiqueta>] [--dry-run]`
  - Vencimento (dd/mm/aaaa [HH:MM], dd/mm, aaaa-mm-dd, hoje, amanhã, `limpar`), responsável (id, e-mail, nome, `eu`, `ninguém`) e etiqueta (uma por comando, nunca junto com vencimento/responsável). O que já está igual não grava. Avançado: `--payload <path-to-json>` (sem `flowTagId`: exit 2).
- `pnpm cli card update-values --payload <path-to-json> [--validate-fields] [--dry-run]`
- `pnpm cli card move-step --payload <path-to-json> [--dry-run]`
- `pnpm cli card move-step-with-values --payload <path-to-json> [--validate-fields] [--dry-run]`
- `pnpm cli comment create --payload <path-to-json> [--dry-run]`
- `pnpm cli notification read --payload <path-to-json> [--dry-run]`
- `pnpm cli time-tracking create --payload <path-to-json> [--dry-run]`
- `pnpm cli attachment upload --file <path>`
- `pnpm cli attachment link-card --payload <path-to-json> [--dry-run]`
- `pnpm cli register create --payload <path-to-json> [--validate-fields] [--register-id <id>] [--dry-run]`
  - O payload precisa de `registerId` na raiz (id do cadastro) além de `idForm`/`origin`/`values`; sem ele a API devolve 404 de referência do formulário. O `--register-id` é só para a validação local de fields.
- `pnpm cli register update --payload <path-to-json> [--validate-fields] [--register-id <id>] [--dry-run]`

### Construção de fluxos (Flow V2 Build API — `/flow/v2/build`)

Pré-requisito: para qualquer comando com `--id-flow`, o token precisa ser administrador do fluxo (`flow_user.type = 'A'`). 404 com `FLOW_NOT_FOUND` indica falta de permissão. Bodies são **strict**: chaves extras causam `VALIDATION_FAILED`.

Read-only:

- `pnpm cli flow-build ping`
- `pnpm cli flow-build field-types list`
- `pnpm cli flow-build field-types get --type <TIPO>`
- `pnpm cli flow-build step-relationship list --id-flow <id>`
- `pnpm cli flow-build step-relationship from --id-flow <id> --id-step <parent>`
- `pnpm cli flow-build conditional list --id-flow <id> [--id-field <id> | --id-step <destino> --id-step-from <origem>]` (marca o que o editor da tela não abre)

Mutações:

- `pnpm cli flow-build flow create --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build flow update --id-flow <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build step create --id-flow <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build step update --id-flow <id> --id-step <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build step reorder --id-flow <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build field create --id-flow <id> (--id-step <id> | --form-id <id>) --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build field update --id-flow <id> [--id-step <id> | --form-id <id>] --id-field <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build step-relationship set --id-flow <id> --payload <path-to-json> [--dry-run]`
- `pnpm cli flow-build conditional create --id-flow <id> (--id-field <id> | --id-step <destino> --id-step-from <origem>) --action <acao> --when <json>... [--dry-run]`
- `pnpm cli flow-build conditional update --id-flow <id> --id-conditional <id> [--action <acao>] [--when <json>...] [--rehydrate] [--dry-run]`

Ordem recomendada de construção:

1. `flow create` → guardar `id_flow` e `form_init_id`.
2. (opcional) `flow update` para nome/cor/privacidade.
3. `step create` por etapa → guardar `id_step` e `form_id` da etapa.
4. (opcional) `step reorder` para ajustar índices.
5. `step-relationship set` por aresta (`isActive: '1'` permite; `'0'` bloqueia).
6. `field create` em cada `form_init_id` ou em cada `step` (use somente um entre `--form-id` e `--id-step`).
7. `conditional create` depois que todos os campos e opções existem (nunca montar `conditions_items` à mão).
8. Verificar com `step-relationship list --id-flow <id>` e `conditional list --id-flow <id>` (`notOpenable` 0).

Regras especiais:

- Tipos sem resposta (`BUTTON_FIELD`, `TITLE_FIELD`, `DESCRIPTION_FIELD`, `DIVIDER_FIELD`): `required` deve ser `'0'` (não `'N'`) e sem `validations` `type: "required"`.
- `FORMULA_FIELD`: `formula` não pode conter `[` nem `]`; placeholders usam `{nome_do_campo}`.
- `COMBO_BOX_FIELD`, `RADIO_BOX_FIELD`, `CHECK_BOX_FIELD`: `options[]` obrigatório e não vazio (`{ value, label, hide?, order?, id_field_option? }`).
- Tipos fora do catálogo (rejeitados): `PASSWORD_FIELD`, `COMBO_BOX_REGISTER_FIELD`, `COMBO_BOX_FLOW_FIELD`.

## Payloads de mutação (exemplos em camelCase)

Exemplos prontos no repositório:

- `examples/create-card.example.json`
- `examples/update-card.example.json`
- `examples/update-card-values.example.json`
- `examples/move-card-step.example.json`
- `examples/move-card-step-with-values.example.json`
- `examples/comment-create.example.json`
- `examples/notification-read.example.json`
- `examples/create-register.example.json`
- `examples/flow-build-create-flow.example.json`
- `examples/flow-build-update-flow.example.json`
- `examples/flow-build-create-step.example.json`
- `examples/flow-build-update-step.example.json`
- `examples/flow-build-reorder-step.example.json`
- `examples/flow-build-create-field-text.example.json`
- `examples/flow-build-create-field-combo.example.json`
- `examples/flow-build-create-field-formula.example.json`
- `examples/flow-build-create-field-title.example.json`
- `examples/flow-build-update-field.example.json`
- `examples/flow-build-step-relationship.example.json`
- `examples/flow-build-conditional.example.json`

`comment create`:

```json
{
  "flowId": 19263,
  "cardId": 827730,
  "description": "Recebido. Vou executar e retorno em seguida.",
  "mentions": [76]
}
```

`card create` (no lote é o mesmo shape, um arquivo por card):

```json
{
  "idForm": 133863,
  "flowId": 19263,
  "origin": "/cange-agent-kit",
  "values": {
    "922df39637824f9830d705afcf7f632ac2295938": "Novo card via agente"
  }
}
```

`card update`:

```json
{
  "flowId": 19263,
  "cardId": 827730,
  "complete": "S"
}
```

`card move-step-with-values`:

```json
{
  "flowId": 14531,
  "cardId": 479486,
  "fromStepId": 81690,
  "toStepId": 81691,
  "idForm": 102905,
  "values": {
    "3ea5e3e99267205d33776ac435467527dc4fa681": "Tesdoiasjio0219381290"
  },
  "complete": "S",
  "isFromCurrentStep": true,
  "isTestMode": false
}
```

`notification read`:

```json
{
  "notificationId": 48107,
  "archived": "S"
}
```

Compatibilidade: também aceita `id_notification`.

## Estruturas de objeto (summaries)

### Task summary (`my-tasks`)

```ts
{
  cardId?: number | string;
  title?: string;
  flowId?: number | string;
  flowName?: string;
  flowHash?: string;
  companyId?: number | string;
  currentStepId?: number | string;
  stepName?: string;
  dueDate?: string;          // ISO
  createdAt?: string;        // ISO
  completedAt?: string;      // ISO — card.dt_complete; só em card concluído (ver nota abaixo)
  responsibleUserId?: number | string;
  responsibleName?: string;
  statusDue?: number | string;
  archived?: boolean;
  complete?: boolean;
}
```

> **`completedAt`.** O Cange grava `dt_complete` ao mover o card para uma etapa final (`MoveCardService.ts:179`) **ou** ao marcar o card como concluído (`complete: "S"` via `PUT /card`), o que pode ser feito em **qualquer** etapa — `UpdateCardService.ts:87-91` não checa `isEndStep`. Limpa ao reabrir: sair de etapa final para não-final, ou desmarcar fora de uma etapa final. **Não é re-carimbada**: card que entra numa segunda etapa final mantém a data da primeira (`MoveCardService.ts:179` só grava com `dt_complete === null`).
>
> Logo: presença da data **não prova** etapa final, e a etapa **não prova** a data. Para contar entregas por período, agrupe pela data.

### Notification summary (`notifications`)

```ts
{
  id?: number | string;
  title?: string;
  description?: string;      // foco em comentário
  type?: string;             // ex: comment_mention
  link?: string;
  cardId?: number | string;
  cardTitle?: string;
  flowId?: number | string;
  flowName?: string;
  currentStepId?: number | string;
  stepName?: string;
  responsibleUserId?: number | string;
  responsibleName?: string;
  commentId?: number | string;
  commentText?: string;
  commentAuthorId?: number | string;
  commentAuthorName?: string;
  archived?: boolean;
  read?: boolean;
  createdAt?: string;        // ISO
}
```

### Field summary (`fields by-flow` / `fields by-register`)

```ts
{
  id?: number | string;
  name: string;              // chave obrigatória em values
  title?: string;
  description?: string;      // contexto para agente
  type: string;
  required: boolean;
  formId?: number | string;
}
```

## Regras críticas para `values`

- Chave de `values` deve ser sempre `field.name`.
- Nunca inventar chaves.
- Sempre respeitar `field.type`.
- Para criação:
  - preencher todos os campos obrigatórios
  - usar formulário correto:
    - card: `flow.form_init_id`
    - register: `register.form_id`

## Protocolo de segurança para mutação

1. Descobrir contexto e estrutura.
2. Montar payload.
3. Rodar `--validate-fields` quando disponível.
4. Rodar `--dry-run`.
5. Executar mutação real.
6. Verificar estado final com comando de leitura.

## Sugestões operacionais (tarefas, movimentos e comentários)

### Antes de executar tarefa ou mover cartão

- Verificar contexto: `my-tasks` + `card get`.
- Verificar estrutura: `fields by-flow` (e `idForm` alvo).
- Em movimentação com `values`, usar `idForm = flow_step.form_id` da etapa atual.
- `flow.form_init_id` é apenas para criação (`card create`), não para mover etapa.
- Se houver `values`, preencher obrigatórios (`required = 1`) do formulário alvo.
- Mover exige os obrigatórios da etapa atual; peça os valores ao usuário se não estiverem no pedido. O kit cobra
  sempre, em todo caminho de mover (`card move`, `card move-step-with-values` com ou sem `--payload`,
  `card move-step`), e o erro traz o comando `card move ... --set` pronto. Igual à tela, não cobra ao voltar etapa
  em fluxo com "pular obrigatórios ao voltar" nem campo oculto no formulário (`show_on_form = "S"`). Obrigatório com
  condicional vazio não bloqueia (o kit não avalia condicionais) e volta em `warning`. Check list "exigir todos
  concluídos" com item sem marcar bloqueia sempre, mesmo oculto ou com condicional (a tela confere todos).
  Valor gravado que a tela não mostra (usuário bloqueado, leitor ou fora do fluxo privado; cartão conectado excluído;
  opção apagada ou "none"; anexo que não existe) conta como vazio: obrigatório bloqueia com o motivo, o resto sai do
  mover e vai em `warning`. Documento (CPF/CNPJ pela variation e pelo dígito) e telefone (10 ou 11 dígitos) com o
  formato que a tela recusa bloqueiam o mover, obrigatório ou não, e o `--set` recusa igual.
- Validar antes de mutar:
  - `card update-values --validate-fields --dry-run`
  - `card move-step-with-values --validate-fields --dry-run`
  - se falhar com `UNKNOWN_FIELD_TYPE`, repetir com `--dry-run` sem `--validate-fields`

### Após executar ou mover cartão

- Registrar comentário objetivo com o que foi feito e o porquê:
  - `comment create --payload <path-to-json> --dry-run`
  - `comment create --payload <path-to-json>`

### Ao ler/responder comentário

- Após tratar a notificação, marcar como lida/arquivada:
  - `notification read --payload <path-to-json> --dry-run`
  - `notification read --payload <path-to-json>`

Referência rápida: [Playbook 00](./playbooks/00-agent-operational-suggestions.md).

## Limites conhecidos

- O comando `card move-step`/`card move-step-with-values` depende de `fromStepId` e `toStepId` corretos.
- Se o fluxo tiver regras adicionais fora do endpoint, a movimentação pode exigir intervenção no app.
- **`card list --engine v1` em fluxos grandes (`largeData`) retorna 0 cartões** — o `/card/by-flow` devolve só `ids` (sem `cards`). Por isso o default `auto` prioriza o V2. Só force `--engine v1` quando precisar dos enriquecimentos V1 (`--with-*`) e o fluxo não for grande.

## Playbooks

- [00 - Sugestões operacionais para agentes](./playbooks/00-agent-operational-suggestions.md)
- [01 - Consultar tarefas pendentes](./playbooks/01-pending-tasks.md)
- [02 - Consultar notificações](./playbooks/02-notifications.md)
- [03 - Responder notificações via comentários](./playbooks/03-reply-notifications.md)
- [04 - Executar tarefa e concluir/mover cartão](./playbooks/04-execute-and-move-card.md)
- [05 - Criar novo cartão](./playbooks/05-create-card.md)

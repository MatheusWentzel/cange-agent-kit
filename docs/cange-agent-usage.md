# Uso por agentes

## Setup seguro (pnpm)

1. Rodar `pnpm install`.
2. Se ocorrer `ERR_PNPM_IGNORED_BUILDS`, rodar `pnpm approve-builds`, aprovar `esbuild` e rodar `pnpm install` novamente.
3. Nunca remover `pnpm-lock.yaml` para tentar corrigir instalação.

## Fluxo seguro obrigatório para mutações com `values`

1. Descobrir contexto (`my-flows`, `my-registers`, `my-tasks`, `notifications`).
2. Obter entidade alvo (`flow get` / `register get`).
3. Obter fields (`fields by-flow` / `fields by-register`).
4. Filtrar fields do formulário correto:
   - card create: `field.form_id === flow.form_init_id`
   - register create/update: `field.form_id === register.form_id`
   - register create/update: além do `idForm`, mandar `registerId` na raiz do payload (o backend despacha por `register_id`).
5. Montar payload usando `field.name` como chave.
6. Validar tipos e obrigatórios.
7. Rodar `--dry-run`.
8. Executar mutação.

## Comandos recomendados antes de mutar

- `cange template flow-create --flow-id <id>`
- `cange template register-create --register-id <id>`
- `cange card create --payload ... --validate-fields --dry-run`
- `cange card move-step-with-values --payload ... --validate-fields --dry-run`
- `cange notification read --payload ... --dry-run`
- `cange register create --payload ... --validate-fields --dry-run`

## Convenção de payload

- `--payload` recebe caminho para arquivo `.json` (não aceitar JSON inline).
- Inputs de mutação fora de `values` usam camelCase (`flowId`, `cardId`, `registerId`, `formAnswerId`).
- Dentro de `values`, as chaves continuam sendo `field.name`.

## Regras de ouro

- Nunca inventar chaves dentro de `values`.
- Nunca enviar campo de outro `form_id`.
- Sempre preencher obrigatórios (`required = "1"`) na criação.
- Em movimentação de etapa com `values`, usar `idForm = flow_step.form_id` da etapa atual.
- Não usar `flow.form_init_id` para mover etapa (ele é do `card create`).
- Não usar curl direto quando houver comando da CLI.
- Preencher a etapa atual e mover UMA vez (card 1597270): `card update-values --card-id <c> --set "Campo=valor"` grava
  o campo da etapa atual como rascunho (a pessoa vê na tela, o histórico não muda); `card move --card-id <c> --to "<etapa>"`
  leva o rascunho + `--set` numa resposta só. Nunca mover para a própria etapa para gravar campo.
- Pendências para conferir item a item: `card checklist add --card-id <c> --name "Pendências da IA" --item "..."`;
  conferir com `card read` (quem marcou em `checklists[].items[].checkedBy`); marcar com `card checklist check`.
- Etapa com campo checklist (`CHECK_LIST_FIELD`, card 1608269): grave nele, não no checklist do cartão:
  `card update-values --card-id <c> --set 'Pendências=["CNPJ divergente","Falta nota"]'`. Regravar mescla pela
  descrição (marcado continua marcado, novo no fim, nada sai); `--replace-checklist` troca ou limpa a lista (vazio sem a flag é recusado). Não mande a lista
  em texto corrido. Releia com `card read` antes de regravar se alguém pode estar marcando (a gravação troca a lista
  inteira; a marcação feita entre a leitura do kit e a gravação se perde).

## Playbooks operacionais

- [00 - Sugestões operacionais para agentes](./playbooks/00-agent-operational-suggestions.md)
- [01 - Consultar tarefas pendentes](./playbooks/01-pending-tasks.md)
- [02 - Consultar notificações](./playbooks/02-notifications.md)
- [03 - Responder notificações via comentários](./playbooks/03-reply-notifications.md)
- [04 - Executar tarefa e concluir/mover cartão](./playbooks/04-execute-and-move-card.md)
- [05 - Criar novos cartões](./playbooks/05-create-card.md)

## Guia de ferramentas estilo MCP

- [Agent KB: CLI como MCP](./agent-mcp-kb.md)

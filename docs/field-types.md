# Tipos de campo suportados

Fonte de referência: tipologias públicas do Cange ("Tipos de campos"), com mapeamento operacional para validação de `values`.

## Mapeamento

- texto curto: `string`
- texto longo: `string`
- caixa de seleção: `string`
- data: `string` ISO
- seleção única: `string`
- seleção múltipla: `string[]`
- responsável: `number | string`
- meus cadastros: `number[]`
- meus fluxos: `number[]`
- moeda: `number`
- vencimento: `string` ISO
- e-mail: `string`
- telefone: `string`
- interruptor: `boolean`
- lista de itens: `object`
- checklist (`CHECK_LIST_FIELD`, card 1608269): entrada `string[]` ou `{description, checked?}[]` (no `--set`, a lista em
  JSON; texto sem `[` ou objeto solto = 1 item, mescla; número, booleano, objeto sem `description` e JSON quebrado são recusados). O kit grava o formato da tela, `[{value: "1", label: "{\"hash\",\"description\",\"checked\",\"index\"}", order: "0", checked: "N"}]`,
  mesclando pela descrição com o valor atual (marcado continua marcado; novo no fim; `--replace-checklist` troca ou limpa a lista; vazio sem a flag é recusado).
  O formato da tela e as linhas do `card read --field-ids` passam como estão. Leitura: `[{description, checked}]`.
- numérico: `number`
- documentos: `string`
- texto formatado: `string` (HTML)
- link: `string`

## Observações de implementação

- A validação usa `field.type` com aliases comuns (ex.: `TEXT_SHORT_FIELD`, `DATE_PICKER_FIELD`, `COMBO_BOX_USER_FIELD`).
- Quando o tipo não está mapeado, o validador retorna `UNKNOWN_FIELD_TYPE`.
- Fluxo recomendado para esse caso:
  - tentar com `--validate-fields --dry-run`
  - se falhar por `UNKNOWN_FIELD_TYPE`, repetir com `--dry-run` sem `--validate-fields`
  - executar mutação real somente após revisar o dry-run
- A chave em `values` sempre deve ser o `field.name`.

import type { Command } from "commander";

import { annotateCommand } from "../command-metadata.js";
import { createCommandAction } from "../context.js";

/**
 * `indicator list` e `indicator get` (card #1352364): o agente lê o número que já está no painel
 * do fluxo, com o mesmo cálculo e o mesmo filtro da tela, em vez de contar cartões na mão.
 */
export function registerIndicatorListCommand(indicatorCommand: Command): void {
  const command = indicatorCommand
    .command("list")
    .description("Lista os indicadores do painel de um flow, por painel, com o hash que o `indicator get` usa")
    .requiredOption("--flow-id <id>", "ID do flow")
    .action(
      createCommandAction(async ({ kit }, options: { flowId: string }) =>
        kit.contracts.listIndicators({ flowId: options.flowId })
      )
    );

  annotateCommand(command, {
    envelope: "{ flowId, total, panels[{id, name, hasFilter, includesArchived, indicators[{hash, title, type}]}], message? }",
    fieldsLocation:
      "indicadores em `panels[].indicators[]`; título repetido se distingue pelo painel e pelo `hash`. Sem indicador: `total: 0` e `message`",
    example: "indicator list --flow-id 192"
  });
}

export function registerIndicatorGetCommand(indicatorCommand: Command): void {
  const command = indicatorCommand
    .command("get")
    .description("Lê o valor de um indicador do painel, com o mesmo cálculo e o mesmo filtro da tela")
    .requiredOption("--flow-id <id>", "ID do flow")
    .requiredOption("--hash <hash>", "Hash do indicador (de `indicator list`)")
    .action(
      createCommandAction(async ({ kit }, options: { flowId: string; hash: string }) =>
        kit.contracts.getIndicator({ flowId: options.flowId, hash: options.hash })
      )
    );

  annotateCommand(command, {
    envelope:
      "{ flowId, panel, hash, title, type, filterApplied, includesArchived, engine, unsupported, total, rows[], unit?, topLimit?, message?, warning?, note? }; tabela dinâmica traz também rowsBy, columnsBy?, columns? e values",
    fieldsLocation:
      "gráfico: `rows[{label, series?, value}]`, na ordem da tela; tabela dinâmica: `rows[{row, values}]`. `unsupported: true` = não dá para calcular (não é zero). `filterApplied`/`includesArchived` = o recorte salvo no painel",
    example: "indicator get --flow-id 192 --hash <hash>"
  });
}

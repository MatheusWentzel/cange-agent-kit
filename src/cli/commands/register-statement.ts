import type { Command } from "commander";

import { annotateCommand } from "../command-metadata.js";
import { createCommandAction } from "../context.js";
import { parseEntryRef } from "./register-entries.js";

/** `register statement` (card #1667679): movimentações de saldo de um registro. Só leitura. */
export function registerRegisterStatementCommand(registerCommand: Command): void {
  const command = registerCommand
    .command("statement")
    .description("Movimentações de saldo de um registro: saldo do campo, do extrato, entradas, saídas e as mais recentes")
    .requiredOption("--entry-id <id>", "ID do registro (entrada do cadastro), ou o link dele")
    .option("--field-id <id>", "ID de um campo de saldo (padrão: todos)")
    .option("--from <aaaa-mm-dd>", "Primeiro dia, no horário de Brasília (padrão: desde o começo)")
    .option("--to <aaaa-mm-dd>", "Último dia, inteiro, no horário de Brasília (padrão: até agora)")
    .action(
      createCommandAction(async ({ kit }, options: { entryId: string; fieldId?: string; from?: string; to?: string }) =>
        kit.contracts.getRegisterStatement({ ...options, entryId: parseEntryRef(options.entryId).entryId })
      )
    );

  annotateCommand(command, {
    envelope:
      "{ registro{id, cadastro}, situacao?, aviso?, campos[{campo, saldo_do_campo, saldo_do_extrato, diferenca, divergencia?, saldo_antes_do_periodo?, saldo_no_fim_do_periodo?, entradas, saidas, total_movimentacoes, saidas_por_cartao?[{cartao, saidas, lancamentos?, ultima}], outras_saidas?{cartoes, valor}, por_dia[], movimentacoes[{quando, tipo, valor, saldo, quem, cartao, descricao?}], ha_mais}] }",
    fieldsLocation:
      "os totais contam o período inteiro; `movimentacoes` traz as 60 mais recentes de cada campo. Se alguma saída ficar fora delas, `saidas_por_cartao` traz as saídas do período por cartão de origem, da maior para a menor (até 60; o resto somado em `outras_saidas`). `aviso` = as listas não trazem tudo: use --field-id ou um período menor. `divergencia` = o campo não bate com o extrato: diga a frase, sem afirmar a causa. `campos: []` com `situacao` = o saldo não foi calculado: não estime",
    example: "register statement --entry-id 3068602 --from 2026-12-01"
  });
}

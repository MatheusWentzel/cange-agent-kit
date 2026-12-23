import type { Command } from "commander";

import { annotateCommand } from "../command-metadata.js";
import { createCommandAction } from "../context.js";
import { requireReadableCard } from "../readable-card.js";

/** `activity card` e `activity flow` (card #1667677): o que mudou no cartão e o que foi feito no fluxo. Só leitura. */
export function registerActivityCardCommand(activityCommand: Command): void {
  const command = activityCommand
    .command("card")
    .description("O que mudou em um card: quem fez, o quê e quando, com totais e as automações que rodaram nele")
    .requiredOption("--card-id <id>", "ID do card")
    .option("--flow-id <id>", "ID do flow (opcional). Se omitido, usa o fluxo do cartão do run ou descobre pelo número do cartão.")
    .action(
      createCommandAction(async ({ kit }, options: { cardId: string; flowId?: string }) => {
        const card = await requireReadableCard(kit.contracts, options);
        return { ...card, ...(await kit.contracts.getActivitySummary({ flowId: card.flowId, cardId: card.cardId })) };
      })
    );

  annotateCommand(command, {
    envelope:
      "{ cardId, flowId, title, total, por_tipo[{tipo, eventos}], por_pessoa[{pessoa, eventos}], ha_mais?, aviso?, automacoes{total, por_situacao, execucoes[{automacao, situacao, quando}]}, eventos[{quando, pessoa, tipo, descricao}] }",
    fieldsLocation:
      "os totais contam todos os eventos; `eventos` traz os 100 mais recentes (`aviso` diz o corte). Campo editado: `descricao` diz qual; o valor anterior e o novo não saem",
    example: "activity card --card-id 1667677"
  });
}

export function registerActivityFlowCommand(activityCommand: Command): void {
  const command = activityCommand
    .command("flow")
    .description("O que foi feito em um flow no período (padrão: hoje): totais por tipo, pessoa e card, e os eventos")
    .requiredOption("--flow-id <id>", "ID do flow")
    .option("--from <aaaa-mm-dd>", "Primeiro dia, no horário de Brasília (padrão: hoje, ou o dia de --to)")
    .option("--to <aaaa-mm-dd>", "Último dia, inteiro, no horário de Brasília (padrão: agora)")
    .action(
      createCommandAction(async ({ kit }, options: { flowId: string; from?: string; to?: string }) => ({
        flowId: Number(options.flowId),
        ...(await kit.contracts.getActivitySummary(options))
      }))
    );

  annotateCommand(command, {
    envelope:
      "{ flowId, escopo?, periodo{pedido, aplicado, reduzido_pelo_plano, nota?}, total, por_tipo[], por_pessoa[], por_cartao[{card_id, link, eventos}], ha_mais?, aviso?, automacoes?{total, por_situacao, execucoes[]}, eventos[{quando, pessoa, tipo, descricao, card_id?}] }",
    fieldsLocation:
      "`escopo` = quem pede não administra o flow: o resumo é só dos cards que ele vê, e isso deve ser dito na resposta. `automacoes` e eventos sem card só saem para o administrador do flow. `periodo.aplicado` é o que valeu (o plano pode reduzir)",
    example: "activity flow --flow-id 192 --from 2026-12-21 --to 2026-12-22"
  });
}

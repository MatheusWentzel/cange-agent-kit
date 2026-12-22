import type { Command } from "commander";

import { summarizeTimeTracking } from "../../contracts/timeSummary.js";
import { annotateCommand } from "../command-metadata.js";
import { createCommandAction } from "../context.js";
import { requireReadableCard } from "../readable-card.js";

/** `time-tracking list` (card #1604641): horas lançadas no cartão. Só leitura. */
export function registerTimeTrackingListCommand(timeTrackingCommand: Command): void {
  const command = timeTrackingCommand
    .command("list")
    .description("Horas lançadas em um card: total, por pessoa, por etapa, o que está em andamento e os lançamentos")
    .requiredOption("--card-id <id>", "ID do card")
    .option("--flow-id <id>", "ID do flow (opcional). Se omitido, usa o fluxo do cartão do run ou descobre pelo número do cartão.")
    .action(
      createCommandAction(async ({ kit }, options: { cardId: string; flowId?: string }) => {
        const card = await requireReadableCard(kit.contracts, options);
        const { raw } = await kit.contracts.listTimeTrackingByCard({ cardId: card.cardId, flowId: card.flowId });
        return { ...card, ...summarizeTimeTracking(raw) };
      })
    );

  annotateCommand(command, {
    envelope:
      "{ cardId, flowId, title, total{seconds, time}, entriesTotal, byPerson[{person, seconds, time}], byStep[{step, seconds, time}], running[{person, step, started, elapsed}], warning?, entries[{person, step, started, ended, seconds, time, billable, title?, description?}], note? }",
    fieldsLocation:
      "os totais contam todos os lançamentos concluídos; `running` está em andamento e fica fora dos totais; `entries` traz os 60 mais recentes (`warning` avisa o corte), datas no horário de Brasília",
    example: "time-tracking list --card-id 1604641"
  });
}

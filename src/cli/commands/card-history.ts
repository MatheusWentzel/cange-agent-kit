import type { Command } from "commander";

import { summarizeCardMovements } from "../../contracts/movements.js";
import { dropEmpty } from "../../utils/lean.js";
import { annotateCommand } from "../command-metadata.js";
import { createCommandAction } from "../context.js";
import { envCardId, envFlowId } from "../env-defaults.js";

interface CardHistoryOptions {
  flowId?: string;
  cardId: string;
  full?: boolean;
}

/**
 * `card history` (card #1612243, pedido do Matheus em 09/12/2026): por quais etapas o cartão
 * passou, em ordem, com entrada, saída, quem colocou, quem tirou e o tempo em cada uma. A Cange
 * IA do chat lateral já lia isso pelo back; o agente que executa lia só os campos e ficava cego
 * em cartão sem formulário preenchido.
 *
 * Régua: lê o cartão antes (GET /card/ com o mesmo token). Cartão que o token não lê falha aqui
 * com o 404 de cartão inexistente e nada sai; a rota de movimentos ainda aplica o escopo do run
 * (lista vazia para cartão que a pessoa da execução não vê).
 */
export function registerCardHistoryCommand(cardCommand: Command): void {
  const command = cardCommand
    .command("history")
    .description(
      "Histórico de movimentação de um card: por quais etapas passou, em ordem (idas e voltas inclusive), com entrada, saída, quem moveu e o tempo em cada uma; a etapa atual vem com desde quando"
    )
    .option("--flow-id <id>", "ID do flow (opcional). Se omitido, usa o fluxo do cartão do run ou descobre pelo número do cartão.")
    .requiredOption("--card-id <id>", "ID do card")
    .option("--full", "Inclui a resposta crua da API (pesado)")
    .action(
      createCommandAction(async ({ kit }, options: CardHistoryOptions) => {
        const cardId = options.cardId;
        // O fluxo do ambiente é o do cartão do RUN: só vale para ele (mesma regra do card emails).
        const isRunCard = envCardId() !== undefined && String(envCardId()) === String(cardId).trim().replace("#", "");
        const flowId = options.flowId
          ?? (isRunCard ? envFlowId() : undefined)
          ?? String((await kit.contracts.locateCard({ cardId })).flowId);
        // Régua do cartão: se o token não lê o cartão, o GET /card/ falha aqui (404) e nada sai.
        const card = await kit.contracts.getCard({ flowId, cardId, withRelationObjects: false });
        const header = {
          cardId: Number(String(cardId).trim().replace("#", "")),
          title: card.summary.title,
          flowId: Number(flowId),
          ...(card.summary.complete === true
            ? { complete: true, completeNote: "cartão concluído: a última passagem fica aberta na tabela; não diga que está parado nela" }
            : {})
        };

        // undefined (rota 404) e [] (cartão sem movimento ou fora do escopo do run) = sem histórico.
        const movements = await kit.contracts.getCardMovements({ cardId, flowId });
        const history = summarizeCardMovements(movements?.raw);
        const raw = options.full ? { raw: movements?.raw ?? [] } : {};

        if (history.total === 0) return dropEmpty({ ...header, total: 0, note: history.note, ...raw });
        return dropEmpty({ ...header, ...history, ...raw });
      })
    );

  annotateCommand(command, {
    envelope:
      "{ cardId, title, flowId, complete?, total, warning?, sequence, passages[{order, step, entered, enteredBy, exited?, exitedBy?, time, days, current?, since?}], note }; sem movimento: { cardId, title, flowId, total: 0, note }",
    fieldsLocation:
      "passagens em `passages[]`, da mais antiga para a mais recente (as 60 mais recentes; `warning` avisa o corte); datas dd/mm/aaaa HH:MM no horário de Brasília; a etapa atual tem `current` e `since`",
    example: "card history --card-id 1612243",
    outputExample: {
      cardId: 1612243,
      title: "Pedido 42",
      flowId: 192,
      total: 2,
      sequence: "Backlog > Priorizados",
      passages: [
        { order: 1, step: "Backlog", entered: "01/12/2026 09:12", enteredBy: "Ana", exited: "03/12/2026 10:40", exitedBy: "John", time: "2 dias e 1 h", days: 2 },
        { order: 2, step: "Priorizados", entered: "09/12/2026 08:00", enteredBy: "Almir", time: "3 h", days: 0, current: true, since: "desde 09/12/2026 08:00, há 3 h" }
      ],
      note: "uma linha por passagem, idas e voltas inclusive"
    }
  });
}

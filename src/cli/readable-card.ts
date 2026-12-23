import type { CangeContracts } from "../contracts/index.js";
import { envCardId, envFlowId } from "./env-defaults.js";

/**
 * Régua das leituras de UM cartão (a do `card history`): acha o fluxo e lê o cartão ANTES, com o
 * mesmo token. Quem não lê o cartão recebe aqui o 404 de inexistente, em vez de uma lista vazia
 * que pareceria "não tem nada".
 */
export async function requireReadableCard(
  contracts: CangeContracts,
  options: { cardId: string; flowId?: string }
): Promise<{ cardId: number; flowId: number; title: string | undefined }> {
  const clean = String(options.cardId).trim().replace("#", "");
  // O fluxo do ambiente é o do cartão do RUN: só vale para ele.
  const isRunCard = envCardId() !== undefined && String(envCardId()) === clean;
  const flowId = options.flowId
    ?? (isRunCard ? envFlowId() : undefined)
    ?? String((await contracts.locateCard({ cardId: clean })).flowId);
  const card = await contracts.getCard({ flowId, cardId: clean, withRelationObjects: false });
  return { cardId: Number(clean), flowId: Number(flowId), title: card.summary.title };
}

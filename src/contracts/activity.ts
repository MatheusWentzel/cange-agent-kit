import { CangeValidationError } from "../client/errors.js";
import type { CangeClient } from "../client/http.js";
import { getActivityParamsSchema, type GetActivityParams } from "../schemas/activity.js";
import { toNumber } from "../schemas/common.js";
import { wallClockOf } from "../utils/cardState.js";
import { asRecord } from "./raw-adapters.js";

/**
 * Atividades do cartão e do fluxo (`activity card` e `activity flow`, card #1667677). O resumo vem
 * pronto do back (`GET /activity/summary`, os mesmos eventos da tela), que também decide o que
 * quem pede vê: administrador do fluxo, tudo; os demais, só os cartões visíveis, com o aviso em
 * `escopo`. Aqui só as datas viram instantes de Brasília: "hoje" é o dia de lá.
 */
export interface ActivityContracts {
  getActivitySummary: (input: GetActivityParams) => Promise<Record<string, unknown>>;
}

export function createActivityContracts(client: CangeClient, now: () => Date = () => new Date()): ActivityContracts {
  return {
    async getActivitySummary(input) {
      const parsed = getActivityParamsSchema.safeParse(input);
      if (!parsed.success) {
        throw new CangeValidationError("Parâmetros inválidos para getActivitySummary.", { details: parsed.error.format() });
      }
      const { flowId, cardId, from, to } = parsed.data;
      const firstDay = from ?? to ?? wallClockOf(now()).slice(0, 10);
      const query = cardId !== undefined
        ? { flow_id: toNumber(flowId), card_id: toNumber(cardId) }
        : {
            flow_id: toNumber(flowId),
            from_dt: `${firstDay}T00:00:00-03:00`,
            ...(to ? { to_dt: `${to}T23:59:59-03:00` } : {})
          };
      return asRecord(await client.get<unknown>("/activity/summary", { query })) ?? {};
    }
  };
}

import { z } from "zod";

import { idLikeSchema } from "./common.js";

/** Lista os indicadores do painel de um flow (`GET /panel/by-flow`). */
export const listIndicatorsParamsSchema = z.object({
  flowId: idLikeSchema
});

export type ListIndicatorsParams = z.infer<typeof listIndicatorsParamsSchema>;

/** Lê o valor de um indicador (`GET /panel/by-flow` + `POST /panel/data-element/v2`). */
export const getIndicatorParamsSchema = z.object({
  flowId: idLikeSchema,
  hash: z.string().trim().min(1)
});

export type GetIndicatorParams = z.infer<typeof getIndicatorParamsSchema>;

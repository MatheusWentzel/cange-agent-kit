import { z } from "zod";

import { idLikeSchema } from "./common.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Dia que existe, em `aaaa-mm-dd`. */
export const daySchema = z
  .string()
  .trim()
  .refine((text) => {
    const time = Date.parse(`${text}T00:00:00Z`);
    return DAY.test(text) && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
  }, "use aaaa-mm-dd");

/** Resumo de atividades (`GET /activity/summary`): com `cardId`, o cartão; sem, o fluxo no período. */
export const getActivityParamsSchema = z
  .object({ flowId: idLikeSchema, cardId: idLikeSchema.optional(), from: daySchema.optional(), to: daySchema.optional() })
  .refine((p) => !p.from || !p.to || p.from <= p.to, { message: "`from` é depois de `to`", path: ["from"] });

export type GetActivityParams = z.infer<typeof getActivityParamsSchema>;

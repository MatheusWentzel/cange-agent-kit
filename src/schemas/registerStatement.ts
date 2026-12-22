import { z } from "zod";

import { daySchema } from "./activity.js";
import { idLikeSchema } from "./common.js";

/** Movimentações de saldo de um registro (`GET /transaction/statement`). */
export const getRegisterStatementParamsSchema = z
  .object({ entryId: idLikeSchema, fieldId: idLikeSchema.optional(), from: daySchema.optional(), to: daySchema.optional() })
  .refine((p) => !p.from || !p.to || p.from <= p.to, { message: "`from` é depois de `to`", path: ["from"] });

export type GetRegisterStatementParams = z.infer<typeof getRegisterStatementParamsSchema>;

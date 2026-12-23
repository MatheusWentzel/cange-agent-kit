import { CangeValidationError } from "../client/errors.js";
import type { CangeClient } from "../client/http.js";
import { toNumber } from "../schemas/common.js";
import { getRegisterStatementParamsSchema, type GetRegisterStatementParams } from "../schemas/registerStatement.js";
import { asRecord } from "./raw-adapters.js";

/**
 * Movimentações de saldo de um registro (`register statement`, card #1667679). A conta vem pronta
 * do back, com os mesmos saldos de "Ver movimentações". Sem acesso ao cadastro = 404 de inexistente.
 */
export interface RegisterStatementContracts {
  getRegisterStatement: (input: GetRegisterStatementParams) => Promise<Record<string, unknown>>;
}

export function createRegisterStatementContracts(client: CangeClient): RegisterStatementContracts {
  return {
    async getRegisterStatement(input) {
      const parsed = getRegisterStatementParamsSchema.safeParse(input);
      if (!parsed.success) {
        throw new CangeValidationError("Parâmetros inválidos para getRegisterStatement.", { details: parsed.error.format() });
      }
      const { entryId, fieldId, from, to } = parsed.data;
      const query = {
        form_answer_id: toNumber(entryId),
        ...(fieldId !== undefined ? { field_id: toNumber(fieldId) } : {}),
        ...(from ? { from_dt: `${from}T00:00:00-03:00` } : {}),
        ...(to ? { to_dt: `${to}T23:59:59-03:00` } : {})
      };
      return asRecord(await client.get<unknown>("/transaction/statement", { query })) ?? {};
    }
  };
}

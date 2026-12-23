import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import type { CangeClient } from "../src/client/http.js";
import { createRegisterStatementContracts } from "../src/contracts/registerStatement.js";

/** Card #1667679: movimentações de saldo de um registro pelo kit. */
const envBackup = { ...process.env };

describe("getRegisterStatement", () => {
  const queryOf = async (input: Record<string, unknown>) => {
    const get = vi.fn(async () => ({ campos: [] }));
    await createRegisterStatementContracts({ get } as unknown as CangeClient).getRegisterStatement(input as never);
    return get.mock.calls[0] as unknown as [string, unknown];
  };

  it("só o registro: extrato inteiro", async () => {
    expect(await queryOf({ entryId: "77" })).toEqual(["/transaction/statement", { query: { form_answer_id: 77 } }]);
  });

  it("campo e período, em dias de Brasília", async () => {
    expect((await queryOf({ entryId: 77, fieldId: "9", from: "2026-12-01", to: "2026-12-02" }))[1]).toEqual({
      query: { form_answer_id: 77, field_id: 9, from_dt: "2026-12-01T00:00:00-03:00", to_dt: "2026-12-02T23:59:59-03:00" }
    });
  });

  it("data que não existe ou período invertido: erro antes da chamada", async () => {
    await expect(queryOf({ entryId: 77, to: "2026-02-31" })).rejects.toThrow("Parâmetros inválidos");
    await expect(queryOf({ entryId: 77, from: "2026-12-03", to: "2026-12-01" })).rejects.toThrow("Parâmetros inválidos");
  });
});

describe("register statement (CLI)", () => {
  const stdout: string[] = [];
  let status = 200;
  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    stdout.length = 0;
    status = 200;
    vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (stdout.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify(status === 200 ? { situacao: "não foi calculado", campos: [] } : { message: "Não encontrado" }), { status, headers: { "content-type": "application/json" } })
    );
  });
  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });
  const run = (entry = "77") => createProgram().parseAsync(["node", "cange", "--output", "json", "register", "statement", "--entry-id", entry]);

  it("aceita o link do registro e repassa a resposta do back", async () => {
    await run("cange://register/5/entry/77");
    expect(String(vi.mocked(globalThis.fetch).mock.calls[0]?.[0])).toContain("/transaction/statement?form_answer_id=77");
    expect(JSON.parse(stdout.join(""))).toEqual({ situacao: "não foi calculado", campos: [] });
  });

  it("sem acesso: erro", async () => {
    status = 404;
    await run();
    expect(process.exitCode).not.toBe(0);
    expect(process.exitCode).toBeDefined();
  });
});

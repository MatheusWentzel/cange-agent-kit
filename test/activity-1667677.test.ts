import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import type { CangeClient } from "../src/client/http.js";
import { createActivityContracts } from "../src/contracts/activity.js";

/** Card #1667677: atividades do cartão e do fluxo pelo kit. */
const envBackup = { ...process.env };

describe("getActivitySummary: período", () => {
  const queryOf = async (input: Record<string, unknown>, now = "2026-12-23T01:30:00.000Z") => {
    const get = vi.fn(async () => ({ total: 0 }));
    await createActivityContracts({ get } as unknown as CangeClient, () => new Date(now)).getActivitySummary(input as never);
    return (get.mock.calls[0] as unknown as [string, { query: Record<string, unknown> }])[1].query;
  };

  it("sem data = hoje em Brasília, mesmo quando em UTC já é amanhã", async () => {
    expect(await queryOf({ flowId: "192" })).toEqual({ flow_id: 192, from_dt: "2026-12-22T00:00:00-03:00" });
  });

  it("período inteiro, com o último dia até o fim", async () => {
    expect(await queryOf({ flowId: 192, from: "2026-12-01", to: "2026-12-02" })).toEqual({
      flow_id: 192, from_dt: "2026-12-01T00:00:00-03:00", to_dt: "2026-12-02T23:59:59-03:00"
    });
    expect(await queryOf({ flowId: 192, to: "2026-12-02" })).toMatchObject({ from_dt: "2026-12-02T00:00:00-03:00" });
  });

  it("cartão não leva período", async () => {
    expect(await queryOf({ flowId: 192, cardId: 5 })).toEqual({ flow_id: 192, card_id: 5 });
  });

  it("data que não existe ou período invertido: erro antes da chamada", async () => {
    await expect(queryOf({ flowId: 192, from: "2026-02-31" })).rejects.toThrow("Parâmetros inválidos");
    await expect(queryOf({ flowId: 192, from: "2026-12-03", to: "2026-12-01" })).rejects.toThrow("Parâmetros inválidos");
  });
});

describe("activity (CLI)", () => {
  let paths: string[] = [];
  let cardStatus = 200;
  const stdout: string[] = [];
  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    delete process.env.CANGE_CARD_FLOW_ID;
    delete process.env.RUNNER_CARD_ID;
    paths = [];
    cardStatus = 200;
    stdout.length = 0;
    vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (stdout.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (url.pathname === "/card/") return cardStatus === 200 ? json({ id_card: 5, flow_id: 192, title: "Pedido 42", form_answers: [] }) : json({ message: "Não encontrado" }, cardStatus);
      if (url.pathname === "/activity/summary") return json({ escopo: "Resumo dos cartões que você pode ver neste fluxo.", total: 2 });
      return json({}, 404);
    });
  });
  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });
  const cli = async (...args: string[]) => {
    await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
    const text = stdout.join("").trim();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  };

  it("activity card: lê o cartão antes", async () => {
    expect(await cli("activity", "card", "--card-id", "5", "--flow-id", "192")).toMatchObject({ cardId: 5, flowId: 192, title: "Pedido 42", total: 2 });
    expect(paths).toEqual(["/card/", "/activity/summary"]);
  });

  it("activity card sem acesso: erro, sem pedir as atividades", async () => {
    cardStatus = 404;
    await cli("activity", "card", "--card-id", "5", "--flow-id", "192");
    expect(process.exitCode).not.toBe(0);
    expect(paths).toEqual(["/card/"]);
  });

  it("activity flow repassa o aviso de escopo do back", async () => {
    expect(await cli("activity", "flow", "--flow-id", "192")).toEqual({ flowId: 192, escopo: "Resumo dos cartões que você pode ver neste fluxo.", total: 2 });
  });
});

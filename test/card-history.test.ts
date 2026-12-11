import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { CARD_HISTORY_EMPTY_NOTE, durationLabel, summarizeCardMovements } from "../src/contracts/movements.js";

const envBackup = { ...process.env };

/**
 * Histórico de movimentação para os agentes que executam (card #1612243, pedido do Matheus em
 * 09/12/2026). A Cange IA já lia pelo back; o runner lê pelo kit, que não tinha o comando.
 */
const user = (name: string, extra: Record<string, unknown> = {}) => ({
  id_user: 9,
  email: `${name.toLowerCase()}@empresa.com`,
  name,
  color: "#fff",
  avatar_id: 3,
  avatar_url: "https://x/avatar.png",
  ...extra
});
const step = (name: string) => ({ id_step: 1, index: 0, name, color: "#000", icon: "x" });

function movement(id: number, stepName: string, entry: string, exit: string | null, by = "Ana", out = "John") {
  return {
    id_card_movement: id,
    card_id: 5,
    flow_step_id: 1,
    dt_entry: entry,
    dt_exit: exit,
    user_entry_id: 9,
    user_exit_id: exit ? 10 : null,
    flow_step: step(stepName),
    user_entry: user(by),
    user_exit: exit ? user(out) : null
  };
}

const NOW = Date.parse("2026-12-09T14:00:00.000Z"); // 11:00 em Brasília

describe("card history: leitura pura", () => {
  it("tempo em texto curto", () => {
    const h = 3_600_000;
    expect(durationLabel(0)).toBe("menos de 1 h");
    expect(durationLabel(59 * 60_000)).toBe("menos de 1 h");
    expect(durationLabel(5 * h)).toBe("5 h");
    expect(durationLabel(24 * h)).toBe("1 dia");
    expect(durationLabel(25 * h)).toBe("1 dia e 1 h");
    expect(durationLabel(76 * h)).toBe("3 dias e 4 h");
    expect(durationLabel(-5 * h)).toBe("menos de 1 h");
  });

  it("ordena a resposta fora de ordem (entrada e, no empate, o id da linha)", () => {
    const out = summarizeCardMovements(
      [
        movement(30, "C", "2026-12-05T12:00:00.000Z", null),
        movement(11, "A", "2026-12-01T12:00:00.000Z", "2026-12-01T12:00:00.000Z"),
        movement(10, "Entrada", "2026-12-01T12:00:00.000Z", "2026-12-01T12:00:00.000Z"),
        movement(20, "B", "2026-12-01T12:00:00.000Z", "2026-12-05T12:00:00.000Z")
      ],
      NOW
    );
    expect(out.passages.map((p) => p.step)).toEqual(["Entrada", "A", "B", "C"]);
    expect(out.sequence).toBe("Entrada > A > B > C");
  });

  it("ida e volta (A > B > A) são 3 passagens, nunca somadas", () => {
    const out = summarizeCardMovements(
      [
        movement(1, "A", "2026-12-01T12:00:00.000Z", "2026-12-02T12:00:00.000Z"),
        movement(2, "B", "2026-12-02T12:00:00.000Z", "2026-12-02T17:00:00.000Z", "John", "Almir"),
        movement(3, "A", "2026-12-02T17:00:00.000Z", "2026-12-04T21:00:00.000Z", "Almir", "Tina")
      ],
      NOW
    );
    expect(out.total).toBe(3);
    expect(out.sequence).toBe("A > B > A");
    expect(out.passages).toEqual([
      { order: 1, step: "A", entered: "01/12/2026 09:00", enteredBy: "Ana", exited: "02/12/2026 09:00", exitedBy: "John", time: "1 dia", days: 1 },
      { order: 2, step: "B", entered: "02/12/2026 09:00", enteredBy: "John", exited: "02/12/2026 14:00", exitedBy: "Almir", time: "5 h", days: 0 },
      { order: 3, step: "A", entered: "02/12/2026 14:00", enteredBy: "Almir", exited: "04/12/2026 18:00", exitedBy: "Tina", time: "2 dias e 4 h", days: 2 }
    ]);
  });

  it("etapa atual: conta até agora, com desde quando", () => {
    const out = summarizeCardMovements([movement(1, "Priorizados", "2026-12-02T17:10:00.000Z", null, "Almir")], NOW);
    expect(out.passages[0]).toEqual({
      order: 1,
      step: "Priorizados",
      entered: "02/12/2026 14:10",
      enteredBy: "Almir",
      time: "6 dias e 20 h",
      days: 6,
      current: true,
      since: "desde 02/12/2026 14:10, há 6 dias e 20 h"
    });
  });

  it("data convertida para Brasília (sem +3 h), também na virada do dia", () => {
    const out = summarizeCardMovements([movement(1, "A", "2026-12-09T02:30:00.000Z", "2026-12-09T13:10:00.000Z")], NOW);
    expect(out.passages[0]?.entered).toBe("08/12/2026 23:30");
    expect(out.passages[0]?.exited).toBe("09/12/2026 10:10");
  });

  it("sem movimento: total 0 e a nota de sem histórico (rota 404, lista vazia ou lixo)", () => {
    for (const raw of [undefined, [], {}, "x"]) {
      expect(summarizeCardMovements(raw, NOW)).toEqual({ total: 0, passages: [], note: CARD_HISTORY_EMPTY_NOTE });
    }
  });

  it("corta nas 60 mais recentes, com o total e o aviso; a atual fica", () => {
    const base = Date.parse("2026-01-01T12:00:00.000Z");
    const rows = Array.from({ length: 75 }, (_, i) => {
      const entry = new Date(base + i * 3_600_000).toISOString();
      const exit = i === 74 ? null : new Date(base + (i + 1) * 3_600_000).toISOString();
      return movement(i + 1, `E${i + 1}`, entry, exit);
    });
    const out = summarizeCardMovements(rows.reverse(), NOW);
    expect(out.total).toBe(75);
    expect(out.passages).toHaveLength(60);
    expect(out.warning).toBe("mostro as 60 passagens mais recentes de 75");
    expect(out.passages[0]).toMatchObject({ order: 16, step: "E16" });
    expect(out.passages[59]).toMatchObject({ order: 75, step: "E75", current: true });
  });

  it("nunca devolve e-mail, avatar, cor ou id de usuário", () => {
    const out = summarizeCardMovements([movement(1, "A", "2026-12-01T12:00:00.000Z", "2026-12-02T12:00:00.000Z")], NOW);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/@empresa\.com|avatar|color|id_user|user_entry_id/);
  });
});

describe("card history (CLI)", () => {
  const calls: URL[] = [];
  const stdout: string[] = [];
  let cardStatus = 200;
  let cardComplete = false;
  let movements: unknown = [];
  let movementStatus = 200;

  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    delete process.env.CANGE_CARD_FLOW_ID;
    delete process.env.RUNNER_CARD_ID;
    calls.length = 0;
    stdout.length = 0;
    cardStatus = 200;
    cardComplete = false;
    movementStatus = 200;
    movements = [
      movement(2, "Estimados", "2026-12-03T13:40:00.000Z", null, "John"),
      movement(1, "Backlog", "2026-12-01T12:12:00.000Z", "2026-12-03T13:40:00.000Z", "Ana", "John")
    ];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      calls.push(url);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (url.pathname === "/card/") {
        return cardStatus === 200
          ? json({ id_card: 1612243, flow_id: 192, title: "Pedido 42", complete: cardComplete ? "S" : "N", form_answers: [] })
          : json({ message: "Não encontrado" }, cardStatus);
      }
      if (url.pathname === "/card/locate") return json({ id_card: 1612243, flow_id: 192, flow_name: "Backlog de Dev" });
      if (url.pathname === "/card/moviment") return json(movementStatus === 200 ? movements : { message: "x" }, movementStatus);
      return json({}, 404);
    });
  });

  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function cli(args: string[]): Promise<Record<string, unknown>> {
    await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
    const text = stdout.join("").trim();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }

  it("lê o cartão ANTES dos movimentos e devolve as passagens em ordem", async () => {
    const out = await cli(["card", "history", "--card-id", "1612243", "--flow-id", "192"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/", "/card/moviment"]);
    expect(calls[1]!.searchParams.get("card_id")).toBe("1612243");
    expect(calls[1]!.searchParams.get("flow_id")).toBe("192");
    expect(out).toMatchObject({ cardId: 1612243, title: "Pedido 42", flowId: 192, total: 2, sequence: "Backlog > Estimados" });
    const passages = out.passages as Array<Record<string, unknown>>;
    expect(passages[0]).toEqual({ order: 1, step: "Backlog", entered: "01/12/2026 09:12", enteredBy: "Ana", exited: "03/12/2026 10:40", exitedBy: "John", time: "2 dias e 1 h", days: 2 });
    expect(passages[1]).toMatchObject({ order: 2, step: "Estimados", current: true, since: "desde 03/12/2026 10:40, há 6 dias" });
    expect(out.raw).toBeUndefined();
    expect(stdout.join("")).not.toMatch(/@empresa\.com|avatar/);
  });

  it("quem não lê o cartão não lê o histórico (mesmo erro de cartão inexistente)", async () => {
    cardStatus = 404;
    await cli(["card", "history", "--card-id", "1612243", "--flow-id", "192"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/"]);
    expect(process.exitCode).not.toBe(0);
    expect(stdout.join("")).not.toMatch(/Backlog/);
  });

  it("sem movimento (lista vazia do escopo do run, ou rota 404): diz que não há histórico", async () => {
    for (const status of [200, 404]) {
      movements = [];
      movementStatus = status;
      stdout.length = 0;
      const out = await cli(["card", "history", "--card-id", "1612243", "--flow-id", "192"]);
      expect(out).toEqual({ cardId: 1612243, title: "Pedido 42", flowId: 192, total: 0, note: CARD_HISTORY_EMPTY_NOTE });
    }
  });

  it("cartão concluído leva complete no cabeçalho", async () => {
    cardComplete = true;
    const out = await cli(["card", "history", "--card-id", "1612243", "--flow-id", "192"]);
    expect(out.complete).toBe(true);
    expect(String(out.completeNote)).toMatch(/não diga que está parado/);
  });

  it("--full inclui a resposta crua", async () => {
    const out = await cli(["card", "history", "--card-id", "1612243", "--flow-id", "192", "--full"]);
    expect(Array.isArray(out.raw)).toBe(true);
  });

  it("aceita #123 e acha o fluxo pelo número do cartão", async () => {
    const out = await cli(["card", "history", "--card-id", "#1612243"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/locate", "/card/", "/card/moviment"]);
    expect(out.flowId).toBe(192);
  });

  it("o fluxo do ambiente só vale para o cartão do run", async () => {
    process.env.CANGE_CARD_FLOW_ID = "192";
    process.env.RUNNER_CARD_ID = "1612243";
    await cli(["card", "history", "--card-id", "1612243"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/", "/card/moviment"]);

    calls.length = 0;
    stdout.length = 0;
    process.env.RUNNER_CARD_ID = "5";
    await cli(["card", "history", "--card-id", "1612243"]);
    expect(calls[0]!.pathname).toBe("/card/locate");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { TIME_EMPTY_NOTE, secondsLabel, summarizeTimeTracking } from "../src/contracts/timeSummary.js";

/** Card #1604641: horas lançadas no cartão pelo kit (mesma conta da tela e das IAs do back). */
const envBackup = { ...process.env };
const NOW = Date.parse("2026-12-09T14:00:00.000Z");
const track = (id: number, over: Record<string, unknown> = {}) => ({
  id_time_tracking: id, user_id: 1, flow_step_id: 10, isRunning: "N", dt_start: "2026-12-01T12:00:00.000Z", dt_end: "2026-12-01T13:00:00.000Z",
  duration: 3600, billable: "S", title: "Arte", description: null, user: { id_user: 1, name: "Ana", email: "ana@empresa.com", avatar_url: "x" },
  flow_step: { id_step: 10, name: "Criação" }, ...over
});

describe("time-tracking list: conta", () => {
  it("segundos em texto", () => {
    expect([0, 45, 3600, 12000].map(secondsLabel)).toEqual(["0 min", "45 s", "1 h", "3 h 20 min"]);
  });

  it("total, por pessoa e por etapa; em andamento fora; removida e sem etapa", () => {
    const out = summarizeTimeTracking([
      track(1),
      track(2, { user_id: 2, user: { name: "Ana" }, duration: 600, flow_step_id: null, flow_step: null }),
      track(3, { user_id: 3, user: null, duration: null }),
      track(4, { isRunning: "S", dt_start: "2026-12-09T13:30:00.000Z", dt_end: null, duration: 50, title: "" })
    ], NOW);
    expect(out.total).toEqual({ seconds: 4200, time: "1 h 10 min" });
    expect(out.byPerson.map((p) => [p.person, p.seconds])).toEqual([["Ana", 3600], ["Ana", 600], ["Pessoa removida", 0]]);
    expect(out.byStep.map((p) => [p.step, p.seconds])).toEqual([["Criação", 3600], ["Sem etapa", 600]]);
    expect(out.running).toEqual([{ person: "Ana", step: "Criação", started: "09/12/2026 10:30", elapsed: "30 min" }]);
    expect(out.entriesTotal).toBe(3);
    expect(JSON.stringify(out)).not.toMatch(/@empresa|avatar|user_id/);
  });

  it("60 mais recentes com aviso; totais contam todos", () => {
    const out = summarizeTimeTracking(Array.from({ length: 70 }, (_, i) => track(i, { duration: 60, dt_start: new Date(NOW - i * 1000).toISOString() })), NOW);
    expect(out.entries).toHaveLength(60);
    expect(out.total.seconds).toBe(4200);
    expect(out.warning).toBe("mostro os 60 lançamentos mais recentes de 70; os totais contam todos");
  });
});

describe("time-tracking list (CLI)", () => {
  let paths: string[] = [];
  let cardStatus = 200;
  let tracks: unknown = [];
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
      if (url.pathname === "/card/locate") return json({ id_card: 5, flow_id: 192, flow_name: "F" });
      if (url.pathname === "/card/") return cardStatus === 200 ? json({ id_card: 5, flow_id: 192, title: "Pedido 42", form_answers: [] }) : json({ message: "Não encontrado" }, cardStatus);
      if (url.pathname === "/time-tracking/by-card") return json(tracks);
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

  it("lê o cartão antes e devolve os totais", async () => {
    tracks = [track(1)];
    expect(await cli("time-tracking", "list", "--card-id", "#5")).toMatchObject({ cardId: 5, flowId: 192, title: "Pedido 42", total: { seconds: 3600, time: "1 h" } });
    expect(paths).toEqual(["/card/locate", "/card/", "/time-tracking/by-card"]);
  });

  it("sem acesso ao cartão: erro, não 'sem horas'", async () => {
    cardStatus = 404;
    await cli("time-tracking", "list", "--card-id", "5", "--flow-id", "192");
    expect(process.exitCode).not.toBe(0);
    expect(paths).toEqual(["/card/"]);
    expect(stdout.join("")).not.toContain(TIME_EMPTY_NOTE);
  });

  it("cartão sem horas: a frase", async () => {
    tracks = [];
    expect(await cli("time-tracking", "list", "--card-id", "5", "--flow-id", "192")).toMatchObject({ total: { seconds: 0 }, note: TIME_EMPTY_NOTE });
  });
});

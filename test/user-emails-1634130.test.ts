import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { cardStateOf } from "../src/utils/cardState.js";
import { SINGLE_EMAIL_LIST_REASON, validateValueByFieldType } from "../src/utils/fieldTypeGuards.js";
import { userEmailDirectoryOf } from "../src/utils/userEmails.js";

/**
 * Card 1634130: o agente vê o e-mail dos usuários que já vê (responsável e campos de usuário),
 * com uma leitura de /user/by-company por comando, e grava vários e-mails no E-mail múltiplo.
 */

const envBackup = { ...process.env };

const COMPANY_USERS = [
  { id_user: 76, name: "Maria Souza", email: "maria@empresa.com", type: "A", status: "A" },
  { id_user: 81, name: "João Lima", email: "joao@empresa.com", type: "U", status: "A" },
  { id_user: 82, name: "Sem Email", email: "", type: "U", status: "A" },
  { id_user: 90, name: "Bot Agente", email: "agent-9-1@cange.me", type: "AG", status: "A" }
  // 99 (bloqueado) não vem: o /user/by-company tira status = 'B'.
];

describe("guard do e-mail (MAIL_FIELD variation 2 aceita lista)", () => {
  it("E-mail múltiplo aceita ; , e espaços", () => {
    for (const value of ["a@x.com;b@y.com", "a@x.com, b@y.com", " a@x.com ; b@y.com ;", "a@x.com"]) {
      expect(validateValueByFieldType("MAIL_FIELD", value, undefined, "2").valid, value).toBe(true);
    }
  });

  it("E-mail múltiplo com item inválido no meio diz qual", () => {
    const check = validateValueByFieldType("MAIL_FIELD", "a@x.com;nao-e-email;b@y.com", undefined, "2");
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('"nao-e-email"');
  });

  it("E-mail múltiplo vazio ou só separadores é inválido", () => {
    expect(validateValueByFieldType("MAIL_FIELD", " ; , ", undefined, "2").valid).toBe(false);
    expect(validateValueByFieldType("MAIL_FIELD", 12, undefined, "2").valid).toBe(false);
  });

  it("MAIL_FIELD comum e EMAIL_FIELD seguem com um e-mail só e explicam a recusa da lista", () => {
    for (const [type, variation] of [
      ["MAIL_FIELD", undefined],
      ["MAIL_FIELD", "1"],
      ["EMAIL_FIELD", "2"]
    ] as const) {
      expect(validateValueByFieldType(type, "a@x.com", undefined, variation).valid).toBe(true);
      const check = validateValueByFieldType(type, "a@x.com;b@y.com", undefined, variation);
      expect(check.valid).toBe(false);
      expect(check.reason).toBe(SINGLE_EMAIL_LIST_REASON);
    }
    const plain = validateValueByFieldType("MAIL_FIELD", "nao-e-email");
    expect(plain.valid).toBe(false);
    expect(plain.reason).toBeUndefined();
  });
});

describe("diretório de e-mails e cardStateOf", () => {
  it("tira o bot e quem não tem e-mail", () => {
    const directory = userEmailDirectoryOf([
      { id: 76, name: "Maria", email: "maria@empresa.com" },
      { id: 82, name: "Sem Email" },
      { id: 90, name: "Bot", email: "agent-9-1@cange.me", userType: "AG" }
    ]);
    expect([...directory.entries()]).toEqual([[76, "maria@empresa.com"]]);
  });

  it("responsible ganha o e-mail só com o diretório e só quando ele conhece o usuário", () => {
    const raw = { id_card: 1, user_id: 76, user: { id_user: 76, name: "Maria Souza" } };
    expect(cardStateOf(raw).responsible).toEqual({ id: 76, name: "Maria Souza" });
    const directory = new Map([[76, "maria@empresa.com"]]);
    expect(cardStateOf(raw, directory).responsible).toEqual({ id: 76, name: "Maria Souza", email: "maria@empresa.com" });
    expect(cardStateOf({ ...raw, user_id: 99, user: { id_user: 99, name: "Bloqueado" } }, directory).responsible).toEqual({
      id: 99,
      name: "Bloqueado"
    });
  });
});

describe("card read e card list com e-mail (CLI)", () => {
  const stdout: string[] = [];
  const requests: Array<{ method: string; path: string; query: URLSearchParams; body?: unknown }> = [];
  let routes: Record<string, unknown> = {};
  let cardsById: Record<string, unknown> = {};

  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    delete process.env.CANGE_OUTPUT_PROFILE;
    stdout.length = 0;
    requests.length = 0;
    routes = {};
    cardsById = {};
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method, path: url.pathname, query: url.searchParams, body });
      if (method === "GET" && url.pathname === "/card/" && cardsById[url.searchParams.get("id_card") ?? ""]) {
        return json(cardsById[url.searchParams.get("id_card") ?? ""]);
      }
      const key = `${method} ${url.pathname}`;
      if (!(key in routes)) return json({ message: `rota não mockada: ${key}` }, 404);
      return json(routes[key]);
    });
  });

  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  async function run(args: string[]): Promise<Record<string, any>> {
    await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
    return JSON.parse(stdout.join(""));
  }

  const userCalls = () => requests.filter((request) => request.path === "/user/by-company");

  function card(id: number, responsible: number | null, approvers: Array<[number, string]>): Record<string, unknown> {
    const user = COMPANY_USERS.find((u) => u.id_user === responsible);
    return {
      id_card: id,
      flow_id: 316,
      flow_step_id: 485,
      title: `Cartão ${id}`,
      user_id: responsible,
      user: responsible === null ? null : { id_user: responsible, name: user?.name ?? "Bloqueado" },
      form_answers: [
        {
          id_form_answer: id,
          deleted: "N",
          form_answer_fields: [
            ...approvers.map(([userId, name]) => ({
              field_id: 555,
              field: { id_field: 555, name: "h555", title: "Aprovador", type: "COMBO_BOX_USER_FIELD" },
              value: String(userId),
              valueString: name,
              deleted: "N"
            })),
            {
              field_id: 556,
              field: { id_field: 556, name: "h556", title: "Solicitante", type: "REQUESTER_FIELD" },
              value: "81",
              valueString: "João Lima",
              deleted: "N"
            },
            {
              field_id: 557,
              field: { id_field: 557, name: "h557", title: "Obs", type: "TEXT_SHORT_FIELD" },
              value: "oi",
              deleted: "N"
            }
          ]
        }
      ]
    };
  }

  it("enxuto: responsável e campos de usuário com o e-mail; bot, bloqueado e sem e-mail saem sem", async () => {
    routes["GET /user/by-company"] = COMPANY_USERS;
    cardsById["1"] = card(1, 76, [
      [81, "João Lima"],
      [90, "Bot Agente"],
      [82, "Sem Email"],
      [99, "Bloqueado"]
    ]);
    const out = await run(["card", "read", "--flow-id", "316", "--card-id", "1"]);
    expect(out.responsible).toEqual({ id: 76, name: "Maria Souza", email: "maria@empresa.com" });
    const approver = out.fields.find((field: { id: number }) => field.id === 555);
    expect(approver).toEqual({
      id: 555,
      title: "Aprovador",
      users: [
        { id: 81, name: "João Lima", email: "joao@empresa.com" },
        { id: 90, name: "Bot Agente" },
        { id: 82, name: "Sem Email" },
        { id: 99, name: "Bloqueado" }
      ]
    });
    expect(approver).not.toHaveProperty("value");
    expect(out.fields.find((field: { id: number }) => field.id === 556).users).toEqual([
      { id: 81, name: "João Lima", email: "joao@empresa.com" }
    ]);
    expect(out.fields.find((field: { id: number }) => field.id === 557)).toEqual({ id: 557, title: "Obs", value: "oi" });
    expect(userCalls()).toHaveLength(1);
  });

  it("--full: fieldValues continua com o nome e ganha responsible e userLinks com o e-mail", async () => {
    routes["GET /user/by-company"] = COMPANY_USERS;
    cardsById["1"] = card(1, 76, [[81, "João Lima"]]);
    const out = await run(["--full", "card", "read", "--flow-id", "316", "--card-id", "1"]);
    expect(out.fieldValues["555"]).toBe("João Lima");
    expect(out.responsible).toEqual({ id: 76, name: "Maria Souza", email: "maria@empresa.com" });
    expect(out.userLinks).toEqual({
      "555": [{ id: 81, name: "João Lima", email: "joao@empresa.com" }],
      "556": [{ id: 81, name: "João Lima", email: "joao@empresa.com" }]
    });
  });

  it("lote --card-ids: uma leitura de /user/by-company para todos os cartões", async () => {
    routes["GET /user/by-company"] = COMPANY_USERS;
    cardsById["1"] = card(1, 76, [[81, "João Lima"]]);
    cardsById["2"] = card(2, 81, []);
    cardsById["3"] = card(3, null, []);
    const out = await run(["card", "read", "--flow-id", "316", "--card-ids", "1,2,3"]);
    expect(out).toMatchObject({ count: 3, ok: 3, errors: 0 });
    expect(out.cards.map((c: { responsible: unknown }) => c.responsible)).toEqual([
      { id: 76, name: "Maria Souza", email: "maria@empresa.com" },
      { id: 81, name: "João Lima", email: "joao@empresa.com" },
      null
    ]);
    expect(userCalls()).toHaveLength(1);
  });

  it("cartão sem usuário nenhum não lê /user/by-company; falha na lista não derruba a leitura", async () => {
    cardsById["5"] = { id_card: 5, flow_id: 316, flow_step_id: 485, title: "Vazio", form_answers: [] };
    const empty = await run(["card", "read", "--flow-id", "316", "--card-id", "5"]);
    expect(empty.responsible).toBeNull();
    expect(userCalls()).toHaveLength(0);

    stdout.length = 0;
    cardsById["1"] = card(1, 76, [[81, "João Lima"]]);
    const out = await run(["card", "read", "--flow-id", "316", "--card-id", "1"]);
    expect(userCalls()).toHaveLength(1);
    expect(out.responsible).toEqual({ id: 76, name: "Maria Souza" });
    expect(out.fields.find((field: { id: number }) => field.id === 555).users).toEqual([{ id: 81, name: "João Lima" }]);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it("card list V2: responsibleEmail ao lado do responsibleName, uma leitura por página", async () => {
    routes["GET /user/by-company"] = COMPANY_USERS;
    routes["GET /flow"] = { id_flow: 316, flow_steps: [{ id_step: 485, name: "Priorizados" }] };
    routes["POST /flow/v2/query"] = {
      items: [
        { card: { id_card: 1, flow_id: 316, title: "A", flow_step_id: 485, user_id: 76, user: { id_user: 76, name: "Maria Souza" } }, fields: {} },
        { card: { id_card: 2, flow_id: 316, title: "B", flow_step_id: 485, user_id: 99, user: { id_user: 99, name: "Bloqueado" } }, fields: {} },
        { card: { id_card: 3, flow_id: 316, title: "C", flow_step_id: 485 }, fields: {} }
      ],
      page_info: { has_more: false }
    };
    const out = await run(["card", "list", "--flow-id", "316", "--engine", "v2"]);
    expect(out.summaries[0]).toMatchObject({ cardId: 1, responsibleUserId: 76, responsibleEmail: "maria@empresa.com" });
    expect(out.summaries[1]).toMatchObject({ cardId: 2, responsibleUserId: 99 });
    expect(out.summaries[1]).not.toHaveProperty("responsibleEmail");
    expect(out.summaries[2]).not.toHaveProperty("responsibleEmail");
    expect(userCalls()).toHaveLength(1);
  });

  it("card list V1: responsibleEmail também no caminho do /card/by-flow", async () => {
    routes["GET /user/by-company"] = COMPANY_USERS;
    routes["GET /flow"] = { id_flow: 316, flow_steps: [{ id_step: 485, name: "Priorizados" }] };
    routes["GET /card/by-flow/"] = {
      mode: "largeData",
      cursorKey: "k",
      totalIds: 1,
      pageSize: 21,
      offset: 1,
      ids: [1],
      cards: [{ id_card: 1, flow_id: 316, title: "A", flow_step_id: 485, user_id: 81, user: { id_user: 81, name: "João Lima" } }]
    };
    const out = await run(["card", "list", "--flow-id", "316", "--engine", "v1"]);
    expect(out.engine).toBe("v1");
    expect(out.summaries[0]).toMatchObject({ cardId: 1, responsibleName: "João Lima", responsibleEmail: "joao@empresa.com" });
    expect(userCalls()).toHaveLength(1);
  });
});

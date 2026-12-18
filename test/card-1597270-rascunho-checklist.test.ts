import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { EXIT_CODES } from "../src/cli/exit-codes.js";
import { createProgram } from "../src/cli/index.js";
import { FORCE_DRY_RUN_ENV } from "../src/utils/forceDryRun.js";

/**
 * Card 1597270: o agente trabalha como a pessoa na tela.
 *  - `card update-values` no formulário da ETAPA ATUAL grava o rascunho (`POST /form/pre-new-answer`,
 *    só as chaves gravadas) e prova a gravação; inicial e etapas anteriores seguem no PUT.
 *  - `card move` envia rascunho + `--set` numa resposta só (sem resposta duplicada da etapa).
 *  - `card checklist add|check` e o `card read` com checklists e o rascunho.
 * Tudo com fetch mockado: o "back" daqui emula as rotas como o wendata-back responde.
 */

const envBackup = { ...process.env };
const stdout: string[] = [];
const stderr: string[] = [];
const requests: Array<{ method: string; path: string; query: URLSearchParams; body?: Record<string, any> }> = [];

const FLOW = {
  id_flow: 316,
  name: "CNG CRM",
  form_init_id: 900,
  flow_steps: [
    { id_step: 1, name: "Conferência", form_id: 901, index: 1 },
    { id_step: 2, name: "Aprovação", form_id: 902, index: 2 }
  ]
};

const REQUIRED = [{ type: "required", params: ["Campo obrigatório"] }];

const FIELDS: Array<Record<string, any>> = [
  { id_field: 20, name: "h_titulo", title: "Título", type: "TEXT_SHORT_FIELD", form_id: 900 },
  { id_field: 21, name: "h_obs_ini", title: "Observação inicial", type: "TEXT_SHORT_FIELD", form_id: 900 },
  {
    id_field: 30, name: "h_valor", title: "Valor conferido", type: "TEXT_SHORT_FIELD", form_id: 901,
    required: "1", validation_type: "string", validations: REQUIRED
  },
  { id_field: 31, name: "h_nota", title: "Nota da conferência", type: "TEXT_SHORT_FIELD", form_id: 901 },
  { id_field: 40, name: "h_ok", title: "Aprovado por", type: "TEXT_SHORT_FIELD", form_id: 902 }
];

let card: Record<string, any>;
/** Rascunho da etapa atual (form_answer com flow_step_id NULL), como o back guarda. */
let draft: Record<string, any> | undefined;
let draftIgnored: boolean;
/** Chaves que o "back" descarta em silêncio (perfil do bot sem escrita no campo). */
let draftFiltered: string[];
let nextId = 10_000;
let clock = 0;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fieldByName(name: string): Record<string, any> {
  return FIELDS.find((field) => field.name === name)!;
}

function row(fieldId: number, value: string): Record<string, any> {
  const field = FIELDS.find((item) => item.id_field === fieldId)!;
  clock += 1000;
  nextId += 1;
  const at = new Date(clock).toISOString();
  return {
    id_form_answer_field: nextId,
    field_id: fieldId,
    index: 0,
    value,
    valueString: value,
    deleted: "N",
    dt_created: at,
    dt_last_update: at,
    field: { id_field: fieldId, name: field.name, title: field.title, type: field.type }
  };
}

function baseCard(): Record<string, any> {
  return {
    id_card: 55,
    flow_id: 316,
    flow_step_id: 1,
    deleted: "N",
    flow_step: { id_step: 1, name: "Conferência", form_id: 901 },
    form_answers: [
      { id_form_answer: 700, form_id: 900, flow_step_id: 1, dt_created: "2026-12-01T10:00:00.000Z", form_answer_fields: [] }
    ],
    checklists: []
  };
}

/** Emula o `POST /form/pre-new-answer`: cria o rascunho ou apaga e regrava cada chave recebida. */
function preNewAnswer(body: Record<string, any>): Response {
  if (draftIgnored) return json({ ignored: true, message: "The card is not in the current step that uses this form." });
  if (!draft) {
    draft = {
      id_form_answer: 9001, form_id: body.id_form, flow_step_id: null, origin: body.origin, deleted: "N",
      dt_created: new Date(clock).toISOString(), form_answer_fields: []
    };
  }
  for (const [name, value] of Object.entries(body.values as Record<string, unknown>)) {
    if (draftFiltered.includes(name)) continue;
    const field = fieldByName(name);
    draft.form_answer_fields = draft.form_answer_fields.filter((item: any) => item.field_id !== field.id_field);
    if (value !== "" && value !== null) draft.form_answer_fields.push(row(field.id_field, String(value)));
  }
  return json({ ...draft });
}

/** Emula o `POST /card/v2/move-step`: apaga o rascunho e cria UMA resposta enviada com o values. */
function moveStep(body: Record<string, any>): Response {
  const rows = Object.entries(body.values as Record<string, unknown>).map(([name, value]) => row(fieldByName(name).id_field, String(value)));
  card.form_answers.push({ id_form_answer: 9100 + card.form_answers.length, form_id: body.id_form, flow_step_id: body.from_step_id, form_answer_fields: rows });
  draft = undefined;
  card.flow_step_id = body.to_step_id;
  card.flow_step = { id_step: body.to_step_id, name: "Aprovação", form_id: 902 };
  return json({ id_card: 55, flow_step_id: body.to_step_id });
}

function checklistPost(body: Record<string, any>): Response {
  nextId += 1;
  const checklist = {
    id_check_list: nextId, hash: body.hash, name: body.name, index: body.index, card_id: body.card_id,
    checklist_items: (body.check_list_item ?? []).map((item: any) => {
      nextId += 1;
      return { id_check_list_item: nextId, check_list_id: 0, ...item, user_id_last_check: 9900, dt_last_update: "2026-12-07T20:00:00.000Z" };
    })
  };
  for (const item of checklist.checklist_items) item.check_list_id = checklist.id_check_list;
  card.checklists.push(checklist);
  return json(checklist);
}

function checklistItemPost(body: Record<string, any>): Response {
  const checklist = card.checklists.find((entry: any) => entry.id_check_list === body.check_list_id);
  if (!checklist) return json({ message: "checklist não encontrado" }, 404);
  if (body.id_check_list_item !== undefined) {
    const item = checklist.checklist_items.find((entry: any) => entry.id_check_list_item === body.id_check_list_item);
    Object.assign(item, { description: body.description, index: body.index, checked: body.checked, user_id_last_check: 9900 });
    return json(item);
  }
  nextId += 1;
  const item = { id_check_list_item: nextId, check_list_id: checklist.id_check_list, hash: body.hash, description: body.description, index: body.index, checked: body.checked, user_id_last_check: 9900 };
  checklist.checklist_items.push(item);
  return json(item);
}

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kit-1597270-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  process.env.CANGE_ACCESS_TOKEN = "token";
  delete process.env.CANGE_OUTPUT_PROFILE;
  delete process.env.RUNNER_FLOW_ID;
  delete process.env.CANGE_CARD_FLOW_ID;
  delete process.env.CANGE_FLOW_ID;
  delete process.env.RUNNER_CARD_ID;
  delete process.env.CANGE_CARD_ID;
  delete process.env[FORCE_DRY_RUN_ENV];
  process.env.CANGE_SCREEN_REFS_RPS = "100000";
  process.env.CANGE_BUSY_RETRY_MS = "5";
  stdout.length = 0;
  stderr.length = 0;
  requests.length = 0;
  card = baseCard();
  draft = undefined;
  draftIgnored = false;
  draftFiltered = [];
  nextId = 10_000;
  clock = Date.parse("2026-12-07T12:00:00.000Z");
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ method, path: url.pathname, query: url.searchParams, body });
    if (method === "GET" && url.pathname === "/flow") return json(FLOW);
    if (method === "GET" && url.pathname === "/field/by-flow") return json(FIELDS);
    if (method === "GET" && url.pathname === "/card/") return json(card);
    if (method === "GET" && url.pathname === "/form/pre-answer") {
      const formId = Number(url.searchParams.get("id_form"));
      return json({ fields: [], formsAnswers: draft && draft.form_id === formId ? draft : null });
    }
    if (method === "GET" && url.pathname === "/card/moviment") {
      return json([{ id_card_movement: 1, card_id: 55, flow_step_id: card.flow_step_id, dt_entry: "2026-12-01T09:00:00.000Z", dt_exit: null }]);
    }
    if (method === "GET" && url.pathname === "/user/by-flow") {
      return json([{ id_user: 76, name: "Matheus Wentzel" }, { id_user: 9900, name: "Bot Agente" }]);
    }
    if (method === "POST" && url.pathname === "/form/answers/by-cards") return json([]);
    if (method === "POST" && url.pathname === "/form/pre-new-answer") return preNewAnswer(body);
    if (method === "PUT" && url.pathname === "/form/answer") return json({ id_card: 55 });
    if (method === "POST" && url.pathname === "/card/v2/move-step") return moveStep(body);
    if (method === "POST" && url.pathname === "/checklist") return checklistPost(body);
    if (method === "POST" && url.pathname === "/checklist/item") return checklistItemPost(body);
    return json({ message: `rota não mockada: ${method} ${url.pathname}` }, 404);
  });
});

afterEach(() => {
  process.env = { ...envBackup };
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

async function run(args: string[]): Promise<Record<string, any> | undefined> {
  stdout.length = 0;
  stderr.length = 0;
  await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
  const out = stdout.join("");
  return out ? (JSON.parse(out) as Record<string, any>) : undefined;
}

const READ_POSTS = new Set(["/form/answers/by-cards", "/form/answers/by-register", "/card/by-cards"]);

function writes() {
  return requests.filter((request) => request.method !== "GET" && !READ_POSTS.has(request.path));
}

function error(): Record<string, any> {
  return JSON.parse(stderr.join(""));
}

/** Respostas ENVIADAS da etapa Conferência (o "inseriu" do histórico). */
function confirmedOfStep(): Array<Record<string, any>> {
  return card.form_answers.filter((answer: any) => answer.form_id === 901 && answer.flow_step_id !== null);
}

describe("card update-values: etapa atual vira rascunho", () => {
  it("grava no rascunho só as chaves do comando e prova a gravação", async () => {
    draft = {
      id_form_answer: 9001, form_id: 901, flow_step_id: null, origin: "/Flow/Card-Pre", deleted: "N",
      form_answer_fields: [row(31, "preenchido à mão")]
    };
    const out = await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Valor conferido=R$ 10"]);

    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: "POST",
      path: "/form/pre-new-answer",
      body: { id_form: 901, origin: "/Flow/Card-Pre", flow_id: 316, card_id: 55, values: { h_valor: "R$ 10" } }
    });
    // Nunca o formulário inteiro: o valor preenchido à mão continua no rascunho.
    expect(Object.keys(writes()[0]!.body!.values)).toEqual(["h_valor"]);
    expect(draft!.form_answer_fields.map((item: any) => [item.field_id, item.value])).toEqual([
      [31, "preenchido à mão"],
      [30, "R$ 10"]
    ]);
    // Prova: leu o rascunho depois de gravar.
    expect(requests.filter((request) => request.path === "/form/pre-answer")).toHaveLength(1);
    expect(out).toMatchObject({ ok: true, draft: ["Valor conferido"], saved: [], updated: ["Valor conferido"] });
    expect(out?.summary).toBe("Cartão 55: Valor conferido gravado como rascunho da etapa Conferência; vai junto quando mover.");
    // Nenhuma resposta enviada da etapa até o mover.
    expect(confirmedOfStep()).toHaveLength(0);
  });

  it("formulário inicial segue no PUT /form/answer (sem rascunho)", async () => {
    const out = await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Observação inicial=ok"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["PUT /form/answer"]);
    expect(writes()[0]?.body).toMatchObject({ id_form: 900, values: { h_obs_ini: "ok" } });
    expect(out).toMatchObject({ ok: true, draft: [], saved: ["Observação inicial"] });
  });

  it("--dry-run mostra o destino de cada gravação (rascunho x resposta) e não grava", async () => {
    const out = await run([
      "card", "update-values", "--card-id", "55", "--flow-id", "316",
      "--set", "Nota da conferência=x", "--set", "Observação inicial=y", "--dry-run"
    ]);
    expect(writes()).toEqual([]);
    expect(out?.calls.map((call: any) => [call.idForm, call.route])).toEqual([
      [901, "rascunho"],
      [900, "resposta"]
    ]);
  });

  it("cartão que saiu da etapa antes da gravação ({ignored:true}): erro STEP_CHANGED, nunca sucesso", async () => {
    draftIgnored = true;
    const out = await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Nota da conferência=x"]);
    expect(out).toBeUndefined();
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(error()).toMatchObject({ code: "STEP_CHANGED" });
    expect(error().message).toBe("O cartão saiu da etapa Conferência antes da gravação. Releia com cange card read.");
  });

  it("chave descartada pelo perfil do bot: notApplied com exit 5 (PARTIAL)", async () => {
    draftFiltered = ["h_nota"];
    const out = await run([
      "card", "update-values", "--card-id", "55", "--flow-id", "316",
      "--set", "Valor conferido=1", "--set", "Nota da conferência=x"
    ]);
    expect(process.exitCode).toBe(EXIT_CODES.PARTIAL);
    expect(out).toMatchObject({ ok: false, draft: ["Valor conferido"], notApplied: ["Nota da conferência"] });
    expect(String(out?.warning)).toContain("perfil do agente no fluxo não permite gravar este campo");
  });

  it("limpar um campo (valor vazio) não conta como não gravado", async () => {
    draft = { id_form_answer: 9001, form_id: 901, flow_step_id: null, origin: "/Flow/Card-Pre", deleted: "N", form_answer_fields: [row(31, "x")] };
    const out = await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--values-json", '{"Nota da conferência":""}']);
    expect(process.exitCode ?? 0).toBe(0);
    expect(out).toMatchObject({ ok: true, draft: ["Nota da conferência"] });
  });

  it("--payload com o formulário da etapa atual também vai para o rascunho; o de outra etapa, PUT", async () => {
    const file = join(dir, "draft.json");
    await writeFile(file, JSON.stringify({ idForm: 901, flowId: 316, cardId: 55, values: { h_nota: "via payload" } }));
    const dry = await run(["card", "update-values", "--payload", file, "--dry-run"]);
    expect(dry).toMatchObject({ dryRun: true, executed: false, route: "rascunho" });

    const out = await run(["card", "update-values", "--payload", file]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["POST /form/pre-new-answer"]);
    expect(out).toMatchObject({ ok: true, route: "rascunho", draft: ["Nota da conferência"] });

    requests.length = 0;
    const init = join(dir, "init.json");
    await writeFile(init, JSON.stringify({ idForm: 900, flowId: 316, cardId: 55, values: { h_obs_ini: "x" } }));
    const put = await run(["card", "update-values", "--payload", init]);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["PUT /form/answer"]);
    expect(put).toMatchObject({ route: "resposta" });
  });
});

describe("rascunho + mover: uma resposta só da etapa (aceite A1/A3)", () => {
  it("grava os campos e move uma vez: o move leva rascunho + --set e não há PUT da etapa", async () => {
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Nota da conferência=conferido"]);
    expect(process.exitCode ?? 0).toBe(0);

    requests.length = 0;
    const out = await run(["card", "move", "--card-id", "55", "--flow-id", "316", "--to", "Aprovação", "--set", "Valor conferido=R$ 99"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["POST /card/v2/move-step"]);
    expect(writes()[0]?.body?.values).toEqual({ h_nota: "conferido", h_valor: "R$ 99" });
    expect(out).toMatchObject({ ok: true });
    // Histórico: uma resposta enviada da etapa, com os dois valores.
    const sent = confirmedOfStep();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.form_answer_fields.map((item: any) => item.value).sort()).toEqual(["R$ 99", "conferido"]);
  });

  it("obrigatório vazio bloqueia o mover; gravado só no rascunho, o mover passa (o preenchido à mão não some)", async () => {
    draft = { id_form_answer: 9001, form_id: 901, flow_step_id: null, origin: "/Flow/Card-Pre", deleted: "N", form_answer_fields: [row(31, "à mão")] };
    await run(["card", "move", "--card-id", "55", "--flow-id", "316", "--to", "Aprovação"]);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(error().message).toContain("Valor conferido");
    expect(writes()).toEqual([]);

    process.exitCode = undefined;
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Valor conferido=10"]);
    requests.length = 0;
    await run(["card", "move", "--card-id", "55", "--flow-id", "316", "--to", "Aprovação"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()[0]?.body?.values).toEqual({ h_nota: "à mão", h_valor: "10" });
    expect(confirmedOfStep()).toHaveLength(1);
  });
});

describe("card read: rascunho da etapa e checklists", () => {
  it("o valor do rascunho vence a passagem anterior do mesmo formulário e sai em draft", async () => {
    card.form_answers.push({ id_form_answer: 701, form_id: 901, flow_step_id: 1, form_answer_fields: [row(31, "antigo")] });
    draft = { id_form_answer: 9001, form_id: 901, flow_step_id: null, origin: "/Flow/Card-Pre", deleted: "N", form_answer_fields: [row(31, "novo")] };
    const out = await run(["card", "read", "--card-id", "55", "--flow-id", "316"]);
    expect(out?.fields).toContainEqual({ id: 31, title: "Nota da conferência", value: "novo" });
    expect(out?.draft).toEqual(["Nota da conferência"]);
    expect(out?.checklists).toEqual([]);
    // Sem withNormalizeData: no back ele quebra (500) com rascunho de texto (visto no E2E local).
    const pre = requests.find((request) => request.path === "/form/pre-answer");
    expect(pre?.query.get("withNormalizeData")).toBeNull();
  });

  it("sem rascunho (o back devolve a última passagem sintética): leitura igual à de antes", async () => {
    card.form_answers.push({ id_form_answer: 701, form_id: 901, flow_step_id: 1, form_answer_fields: [row(31, "antigo")] });
    draft = { form_id: 901, flow_step_id: null, origin: "return-step-autocomplete", deleted: "N", form_answer_fields: [row(31, "antigo")] };
    const out = await run(["card", "read", "--card-id", "55", "--flow-id", "316"]);
    expect(out?.fields).toContainEqual({ id: 31, title: "Nota da conferência", value: "antigo" });
    expect(out?.draft).toBeUndefined();
  });
});

describe("card checklist add|check (aceite A5/A6)", () => {
  const ITEMS = ["Boleto sem código de barras", "Valor diverge da NF", "Falta o centro de custo"];
  const add = (items: string[], extra: string[] = []) =>
    run(["card", "checklist", "add", "--card-id", "55", "--flow-id", "316", "--name", "Pendências da IA", ...items.flatMap((item) => ["--item", item]), ...extra]);

  it("cria o checklist com os itens numa gravação só (array sempre presente, hash de 40 hex)", async () => {
    const out = await add(ITEMS);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()).toHaveLength(1);
    const body = writes()[0]!.body!;
    expect(writes()[0]!.path).toBe("/checklist");
    expect(body).toMatchObject({ name: "Pendências da IA", index: 1, card_id: 55, flow_id: 316 });
    expect(body.hash).toMatch(/^[0-9a-f]{40}$/);
    expect(body.check_list_item.map((item: any) => [item.description, item.index, item.checked])).toEqual([
      [ITEMS[0], 1, "N"],
      [ITEMS[1], 2, "N"],
      [ITEMS[2], 3, "N"]
    ]);
    for (const item of body.check_list_item) expect(item.hash).toMatch(/^[0-9a-f]{40}$/);
    expect(out).toMatchObject({ ok: true, created: true, added: ITEMS, skipped: [] });
  });

  it("repetir não duplica: mesmo nome (sem diferença de maiúscula) reaproveita, item igual vai para skipped, novo entra no fim", async () => {
    await add(ITEMS);
    requests.length = 0;
    const out = await run([
      "card", "checklist", "add", "--card-id", "55", "--flow-id", "316", "--name", "  pendências DA ia ",
      ...[...ITEMS, "Fornecedor sem cadastro"].flatMap((item) => ["--item", item])
    ]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ path: "/checklist/item", body: { description: "Fornecedor sem cadastro", index: 4, checked: "N", card_id: 55 } });
    expect(out).toMatchObject({ created: false, added: ["Fornecedor sem cadastro"], skipped: ITEMS });
    expect(card.checklists).toHaveLength(1);
    expect(card.checklists[0].checklist_items).toHaveLength(4);
  });

  it("--dry-run e CANGE_FORCE_DRY_RUN: plano sem gravar", async () => {
    const dry = await add(ITEMS, ["--dry-run"]);
    expect(dry).toMatchObject({ dryRun: true, executed: false, created: true, added: ITEMS });
    process.env[FORCE_DRY_RUN_ENV] = "1";
    const forced = await add(ITEMS);
    expect(forced).toMatchObject({ dryRun: true, executed: false });
    expect(writes()).toEqual([]);
  });

  it("sem --item: erro de uso", async () => {
    await run(["card", "checklist", "add", "--card-id", "55", "--flow-id", "316", "--name", "Pendências da IA"]);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(writes()).toEqual([]);
  });

  it("check marca pelo trecho, manda descrição e posição atuais; card read mostra quem marcou", async () => {
    await add(ITEMS);
    const created = card.checklists[0];
    // O revisor (76) marcou o 1º na tela.
    Object.assign(created.checklist_items[0], { checked: "S", user_id_last_check: 76 });
    requests.length = 0;

    const out = await run(["card", "checklist", "check", "--card-id", "55", "--flow-id", "316", "--item", "diverge da nf"]);
    expect(process.exitCode ?? 0).toBe(0);
    const target = created.checklist_items[1];
    expect(writes()[0]).toMatchObject({
      path: "/checklist/item",
      body: { id_check_list_item: target.id_check_list_item, check_list_id: created.id_check_list, description: ITEMS[1], index: 2, checked: "S", hash: target.hash }
    });
    expect(out).toMatchObject({ ok: true, checked: true, item: { description: ITEMS[1] } });

    const read = await run(["card", "read", "--card-id", "55", "--flow-id", "316"]);
    expect(read?.checklists).toHaveLength(1);
    const view = read!.checklists[0];
    expect(view).toMatchObject({ name: "Pendências da IA", pending: 1 });
    expect(view.items.map((item: any) => [item.description, item.checked, item.checkedBy?.name])).toEqual([
      [ITEMS[0], true, "Matheus Wentzel"],
      [ITEMS[1], true, "Bot Agente"],
      [ITEMS[2], false, undefined]
    ]);
  });

  it("item já no estado pedido: não grava (não troca quem marcou); --uncheck desmarca", async () => {
    await add(ITEMS);
    Object.assign(card.checklists[0].checklist_items[0], { checked: "S", user_id_last_check: 76 });
    requests.length = 0;
    const same = await run(["card", "checklist", "check", "--card-id", "55", "--flow-id", "316", "--item", ITEMS[0]!]);
    expect(same).toMatchObject({ ok: true, unchanged: true });
    expect(writes()).toEqual([]);

    const un = await run(["card", "checklist", "check", "--card-id", "55", "--flow-id", "316", "--item", ITEMS[0]!, "--uncheck"]);
    expect(un).toMatchObject({ ok: true, checked: false });
    expect(writes()[0]?.body?.checked).toBe("N");
  });

  it("ambíguo ou inexistente: erro com os candidatos e nada gravado", async () => {
    await add(ITEMS);
    requests.length = 0;
    await run(["card", "checklist", "check", "--card-id", "55", "--flow-id", "316", "--item", "d"]);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(error()).toMatchObject({ code: "CHECKLIST_ITEM_AMBIGUOUS" });
    expect(error().details.candidates.length).toBeGreaterThan(1);

    process.exitCode = undefined;
    await run(["card", "checklist", "check", "--card-id", "55", "--flow-id", "316", "--item", "não existe"]);
    expect(error()).toMatchObject({ code: "CHECKLIST_ITEM_NOT_FOUND" });
    expect(error().details.candidates).toHaveLength(3);
    expect(writes()).toEqual([]);
  });
});

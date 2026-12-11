import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { EXIT_CODES } from "../src/cli/exit-codes.js";
import { createProgram } from "../src/cli/index.js";
import {
  CHECK_LIST_MAX_ITEMS,
  CHECK_LIST_MAX_TEXT,
  checkListSentence,
  checkListView,
  encodeCheckListValue,
  mergeCheckList,
  parseCheckListInput,
  readCheckListItems,
  toScreenCheckList
} from "../src/utils/checkListField.js";
import { FORCE_DRY_RUN_ENV } from "../src/utils/forceDryRun.js";

/**
 * Card 1608269: campo CHECK_LIST_FIELD do formulário.
 *  - Encoder/merge puros (`checkListField.ts`).
 *  - Roteamento: `card update-values` (inline e --payload), `card move --set`,
 *    `card move-step-with-values --payload` e `card read`, com o "back" mockado como o wendata-back
 *    responde (rascunho da etapa no `POST /form/pre-new-answer`; 1 linha por item).
 */

// ---------------------------------------------------------------------------
// Puro
// ---------------------------------------------------------------------------

const HASH_A = "a".repeat(40);
const HASH_B = "b".repeat(40);

function line(hash: string, description: string, checked: "S" | "N", index: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ hash, description, checked, index, ...extra });
}

function screenItem(hash: string, description: string, checked: "S" | "N", index: number) {
  return { value: String(index), label: line(hash, description, checked, index) };
}

function labels(value: unknown): Array<Record<string, unknown>> {
  return (value as Array<{ label: string }>).map((item) => JSON.parse(item.label) as Record<string, unknown>);
}

describe("parseCheckListInput", () => {
  it("lista de textos (JSON no --set ou nativa) vira itens; texto sem [ é UM item, com vírgula e tudo", () => {
    expect(parseCheckListInput('["CNPJ divergente","Falta nota"]')).toEqual({
      ok: true,
      value: { kind: "items", items: [{ description: "CNPJ divergente" }, { description: "Falta nota" }] }
    });
    expect(parseCheckListInput(["A", "B"])).toMatchObject({ ok: true, value: { kind: "items", items: [{ description: "A" }, { description: "B" }] } });
    expect(parseCheckListInput("Falta nota, boleto e CNPJ; conferir")).toEqual({
      ok: true,
      value: { kind: "items", items: [{ description: "Falta nota, boleto e CNPJ; conferir" }] }
    });
    // Começa com [ mas não é JSON: também um item só.
    expect(parseCheckListInput("[urgente] Falta nota")).toMatchObject({ ok: true, value: { items: [{ description: "[urgente] Falta nota" }] } });
  });

  it("objetos {description, checked?}: checked aceita true/false e S/N; outro valor é erro", () => {
    expect(
      parseCheckListInput([{ description: "A", checked: true }, { description: "B", checked: "n" }, { description: "C" }])
    ).toEqual({
      ok: true,
      value: { kind: "items", items: [{ description: "A", checked: "S" }, { description: "B", checked: "N" }, { description: "C" }] }
    });
    const bad = parseCheckListInput([{ description: "A", checked: "talvez" }]);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toContain('checked aceita true/false ou "S"/"N"');
  });

  it("validação: vazio, acima de 500, mais de 50, item que não é texto", () => {
    expect(parseCheckListInput(["A", "  "])).toEqual({ ok: false, error: "item 2 está vazio: tire o item ou escreva a pendência" });
    const long = parseCheckListInput(["x".repeat(CHECK_LIST_MAX_TEXT + 1)]);
    expect(!long.ok && long.error).toContain(`limite é ${CHECK_LIST_MAX_TEXT}`);
    const many = parseCheckListInput(Array.from({ length: CHECK_LIST_MAX_ITEMS + 1 }, (_, i) => `item ${i}`));
    expect(!many.ok && many.error).toContain(`limite é ${CHECK_LIST_MAX_ITEMS}`);
    const notText = parseCheckListInput([42]);
    expect(!notText.ok && notText.error).toContain("item 1 (42) não é texto");
    expect(parseCheckListInput(7).ok).toBe(false);
  });

  it("duplicata na entrada (sem diferença de maiúscula e espaço): fica a primeira, sem erro", () => {
    expect(parseCheckListInput(["Falta nota", " falta   NOTA ", "Outra"])).toMatchObject({
      ok: true,
      value: { items: [{ description: "Falta nota" }, { description: "Outra" }] }
    });
  });

  it("formato da tela passa como está; linhas gravadas (--field-ids) viram o item da tela com o JSON intacto", () => {
    const screen = [screenItem(HASH_A, "A", "S", 1)];
    expect(parseCheckListInput(screen)).toEqual({ ok: true, value: { kind: "screen", value: screen } });
    const lines = [line(HASH_A, "A", "S", 1), line(HASH_B, "B", "N", 2)];
    expect(parseCheckListInput(JSON.stringify(lines))).toEqual({
      ok: true,
      value: {
        kind: "screen",
        value: [
          { value: "1", label: lines[0], order: "0", checked: "S" },
          { value: "2", label: lines[1], order: "1", checked: "N" }
        ]
      }
    });
    const mixed = parseCheckListInput([screenItem(HASH_A, "A", "N", 1), "B"]);
    expect(!mixed.ok && mixed.error).toContain("mistura itens no formato da tela");
  });
});

describe("mergeCheckList / toScreenCheckList", () => {
  const base = readCheckListItems([
    screenItem(HASH_A, "CNPJ divergente", "N", 1),
    { value: "2", label: line(HASH_B, "Falta nota", "S", 2, { dt_last_update: "2026-12-08" }) }
  ]);

  it("merge: marcado continua marcado (mesmo hash), novo no fim desmarcado, o que não veio fica", () => {
    const { items, stats } = mergeCheckList(base, [{ description: "falta  NOTA" }, { description: "Boleto sem código" }]);
    expect(items.map((item) => [item.description, item.checked, item.hash])).toEqual([
      ["CNPJ divergente", "N", HASH_A],
      ["Falta nota", "S", HASH_B],
      ["Boleto sem código", "N", undefined]
    ]);
    expect(stats).toEqual({ kept: 2, added: 1, removed: 0, checked: 1, total: 3 });
  });

  it("checked explícito vence o atual; acento conta na comparação", () => {
    const { items, stats } = mergeCheckList(base, [{ description: "Falta nota", checked: "N" }, { description: "CNPJ divergênte" }]);
    expect(items.map((item) => [item.description, item.checked])).toEqual([
      ["CNPJ divergente", "N"],
      ["Falta nota", "N"],
      ["CNPJ divergênte", "N"]
    ]);
    expect(stats.added).toBe(1);
  });

  it("replace: lista final = entrada, na ordem dela; o que casa preserva hash e checked; o resto sai", () => {
    const { items, stats } = mergeCheckList(base, [{ description: "Novo" }, { description: "Falta nota" }], "replace");
    expect(items.map((item) => [item.description, item.checked, item.hash])).toEqual([
      ["Novo", "N", undefined],
      ["Falta nota", "S", HASH_B]
    ]);
    expect(stats).toEqual({ kept: 1, added: 1, removed: 1, checked: 1, total: 2 });
  });

  it("formato da tela: value/index 1-based, order 0-based, checked fora do JSON, chaves extras preservadas, hash sha1 no novo", () => {
    const { items } = mergeCheckList(base, [{ description: "Boleto sem código" }]);
    const screen = toScreenCheckList(items);
    expect(screen.map(({ value, order, checked }) => [value, order, checked])).toEqual([
      ["1", "0", "N"],
      ["2", "1", "S"],
      ["3", "2", "N"]
    ]);
    const json = labels(screen);
    expect(json[1]).toEqual({ hash: HASH_B, description: "Falta nota", checked: "S", index: 2, dt_last_update: "2026-12-08" });
    expect(Object.keys(json[2]!)).toEqual(["hash", "description", "checked", "index"]);
    expect(String(json[2]!.hash)).toMatch(/^[0-9a-f]{40}$/);
    expect(json[2]!.index).toBe(3);
  });
});

describe("encodeCheckListValue", () => {
  const base = [screenItem(HASH_A, "A", "S", 1)];

  it("lista vazia sem --replace-checklist é erro; com a flag, limpa o campo", () => {
    expect(encodeCheckListValue("[]", { base, hasBase: true })).toEqual({
      ok: false,
      error: expect.stringMatching(/^lista vazia não remove itens: sem a flag.*somados.*trocar ou limpar.*--replace-checklist$/)
    });
    expect(encodeCheckListValue([], { base, hasBase: true, mode: "replace" })).toMatchObject({
      ok: true,
      value: { value: [], stats: { kept: 0, removed: 1, total: 0 } }
    });
  });

  it("formato inválido: o erro também diz a regra do --replace-checklist", () => {
    const out = encodeCheckListValue([{ texto: "A" }], { base, hasBase: true });
    expect(out.ok ? "" : out.error).toContain("use --replace-checklist");
  });

  it("sem base (card create): só codifica", () => {
    const out = encodeCheckListValue(["X"]);
    expect(out.ok && labels(out.value.value).map((item) => item.description)).toEqual(["X"]);
  });

  it("formato da tela: como está, sem mescla", () => {
    const screen = [screenItem(HASH_B, "B", "N", 1)];
    expect(encodeCheckListValue(screen, { base, hasBase: true })).toMatchObject({ ok: true, value: { value: screen, asIs: true } });
  });

  it("leitura e frase do summary", () => {
    expect(checkListView([line(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "N", 2)])).toEqual([
      { description: "A", checked: true },
      { description: "B", checked: false }
    ]);
    expect(checkListSentence("Pendências", { kept: 3, added: 1, removed: 0, checked: 2, total: 4 })).toBe(
      "Pendências: 1 novo, 3 mantidos, 2 marcados"
    );
  });
});

// ---------------------------------------------------------------------------
// Comandos (fetch mockado)
// ---------------------------------------------------------------------------

const envBackup = { ...process.env };
const stdout: string[] = [];
const stderr: string[] = [];
const requests: Array<{ method: string; path: string; query: URLSearchParams; body?: Record<string, any> }> = [];

const FLOW = {
  id_flow: 316,
  name: "CPA",
  form_init_id: 900,
  flow_steps: [
    { id_step: 1, name: "Conferência", form_id: 901, index: 1 },
    { id_step: 2, name: "Aprovação", form_id: 902, index: 2 }
  ]
};

const FIELDS: Array<Record<string, any>> = [
  { id_field: 20, name: "h_titulo", title: "Título", type: "TEXT_SHORT_FIELD", form_id: 900 },
  { id_field: 22, name: "h_pend_ini", title: "Pendências iniciais", type: "CHECK_LIST_FIELD", form_id: 900 },
  { id_field: 30, name: "h_valor", title: "Valor conferido", type: "TEXT_SHORT_FIELD", form_id: 901 },
  { id_field: 32, name: "h_pend", title: "Pendências", type: "CHECK_LIST_FIELD", form_id: 901, formula: "1" },
  { id_field: 40, name: "h_ok", title: "Aprovado por", type: "TEXT_SHORT_FIELD", form_id: 902 }
];

let card: Record<string, any>;
let draft: Record<string, any> | undefined;
let nextId = 20_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fieldByName(name: string): Record<string, any> {
  return FIELDS.find((field) => field.name === name)!;
}

/** Linhas como o back grava: lista de itens = 1 linha por item (index = value, value = label). */
function rowsOf(name: string, value: unknown): Array<Record<string, any>> {
  const field = fieldByName(name);
  const base = (index: number, text: string) => {
    nextId += 1;
    return {
      id_form_answer_field: nextId, field_id: field.id_field, index, value: text, deleted: "N",
      dt_created: "2026-12-08T12:00:00.000Z", dt_last_update: "2026-12-08T12:00:00.000Z",
      field: { id_field: field.id_field, name: field.name, title: field.title, type: field.type }
    };
  };
  if (Array.isArray(value)) {
    return value.map((item: any) => base(Number(item.value), String(item.label)));
  }
  if (value === "" || value === null || value === undefined) return [];
  return [base(0, String(value))];
}

function writeRows(answer: Record<string, any>, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    const id = fieldByName(name).id_field;
    answer.form_answer_fields = answer.form_answer_fields.filter((item: any) => item.field_id !== id);
    answer.form_answer_fields.push(...rowsOf(name, value));
  }
}

function baseCard(): Record<string, any> {
  return {
    id_card: 55,
    flow_id: 316,
    flow_step_id: 1,
    deleted: "N",
    flow_step: { id_step: 1, name: "Conferência", form_id: 901 },
    form_answers: [{ id_form_answer: 700, form_id: 900, flow_step_id: 1, dt_created: "2026-12-01T10:00:00.000Z", form_answer_fields: [] }],
    checklists: []
  };
}

function setDraft(values: Record<string, unknown>): void {
  draft = { id_form_answer: 9001, form_id: 901, flow_step_id: null, origin: "/Flow/Card-Pre", deleted: "N", dt_created: "2026-12-08T11:00:00.000Z", form_answer_fields: [] };
  writeRows(draft, values);
}

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kit-1608269-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  process.env.CANGE_ACCESS_TOKEN = "token";
  for (const key of ["CANGE_OUTPUT_PROFILE", "RUNNER_FLOW_ID", "CANGE_CARD_FLOW_ID", "CANGE_FLOW_ID", "RUNNER_CARD_ID", "CANGE_CARD_ID", FORCE_DRY_RUN_ENV]) {
    delete process.env[key];
  }
  process.env.CANGE_SCREEN_REFS_RPS = "100000";
  process.env.CANGE_BUSY_RETRY_MS = "5";
  stdout.length = 0;
  stderr.length = 0;
  requests.length = 0;
  card = baseCard();
  draft = undefined;
  nextId = 20_000;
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
    if (method === "GET" && url.pathname === "/user/by-flow") return json([{ id_user: 76, name: "Matheus" }]);
    if (method === "POST" && url.pathname === "/form/answers/by-cards") return json([]);
    if (method === "POST" && url.pathname === "/form/pre-new-answer") {
      if (!draft) setDraft({});
      writeRows(draft!, body.values);
      return json({ ...draft });
    }
    if (method === "PUT" && url.pathname === "/form/answer") {
      const answer = card.form_answers.filter((item: any) => item.form_id === body.id_form).at(-1);
      writeRows(answer, body.values);
      return json({ id_card: 55 });
    }
    if (method === "POST" && url.pathname === "/card/v2/move-step") {
      const answer = { id_form_answer: 9100 + card.form_answers.length, form_id: body.id_form, flow_step_id: body.from_step_id, form_answer_fields: [] };
      writeRows(answer, body.values);
      card.form_answers.push(answer);
      draft = undefined;
      card.flow_step_id = body.to_step_id;
      card.flow_step = { id_step: body.to_step_id, name: "Aprovação", form_id: 902 };
      return json({ id_card: 55, flow_step_id: body.to_step_id });
    }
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
  requests.length = 0;
  await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
  const out = stdout.join("");
  return out ? (JSON.parse(out) as Record<string, any>) : undefined;
}

const READ_POSTS = new Set(["/form/answers/by-cards", "/form/answers/by-register", "/card/by-cards"]);
function writes() {
  return requests.filter((request) => request.method !== "GET" && !READ_POSTS.has(request.path));
}
function preAnswerReads(): number {
  return requests.filter((request) => request.path === "/form/pre-answer").length;
}
/** [descrição, checked, hash] de um valor da tela. */
function triples(value: unknown): Array<[unknown, unknown, unknown]> {
  return labels(value).map((item) => [item.description, item.checked, item.hash]);
}

describe("card update-values: campo checklist da etapa atual", () => {
  it("3 itens pela lista de textos: formato da tela no rascunho, desmarcados, na ordem", async () => {
    const out = await run([
      "card", "update-values", "--card-id", "55", "--flow-id", "316",
      "--set", 'Pendências=["CNPJ divergente","Falta nota","Vencimento no feriado"]'
    ]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["POST /form/pre-new-answer"]);
    const sent = writes()[0]!.body!.values.h_pend;
    expect(sent.map((item: any) => [item.value, item.order, item.checked])).toEqual([["1", "0", "N"], ["2", "1", "N"], ["3", "2", "N"]]);
    expect(labels(sent).map((item) => [item.description, item.checked, item.index])).toEqual([
      ["CNPJ divergente", "N", 1],
      ["Falta nota", "N", 2],
      ["Vencimento no feriado", "N", 3]
    ]);
    expect(out).toMatchObject({
      ok: true,
      draft: ["Pendências"],
      checkList: { Pendências: { kept: 0, added: 3, removed: 0, checked: 0, total: 3 } }
    });
    expect(out?.summary).toContain("Pendências: 3 novos, 0 mantidos, 0 marcados.");
  });

  it("regravar com 1 novo: o marcado continua marcado (mesmo hash), o novo vai no fim, nada some", async () => {
    setDraft({
      h_pend: [screenItem(HASH_A, "CNPJ divergente", "N", 1), screenItem(HASH_B, "Falta nota", "S", 2)]
    });
    const out = await run([
      "card", "update-values", "--card-id", "55", "--flow-id", "316",
      "--set", 'Pendências=["CNPJ divergente","Falta nota","Boleto sem código"]'
    ]);
    expect(process.exitCode ?? 0).toBe(0);
    const sent = writes()[0]!.body!.values.h_pend;
    expect(triples(sent).slice(0, 2)).toEqual([
      ["CNPJ divergente", "N", HASH_A],
      ["Falta nota", "S", HASH_B]
    ]);
    expect(triples(sent)[2]!.slice(0, 2)).toEqual(["Boleto sem código", "N"]);
    expect(out?.checkList).toEqual({ Pendências: { kept: 2, added: 1, removed: 0, checked: 1, total: 3 } });
    // Base lida no rascunho (1 GET) + prova da gravação (1 GET).
    expect(preAnswerReads()).toBe(2);
  });

  it("sem campo checklist no comando: nenhuma leitura a mais (só a prova do rascunho)", async () => {
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Valor conferido=10"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(preAnswerReads()).toBe(1);
    expect(requests.filter((request) => request.path === "/card/moviment")).toHaveLength(0);
  });

  it("--values-json e --payload produzem o mesmo valor do --set", async () => {
    const start = () => setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1)] });
    start();
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", 'Pendências=["A","B"]']);
    const viaSet = writes()[0]!.body!.values.h_pend;
    start();
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--values-json", '{"Pendências":["A","B"]}']);
    const viaJson = writes()[0]!.body!.values.h_pend;
    start();
    const file = join(dir, "pend.json");
    await writeFile(file, JSON.stringify({ idForm: 901, flowId: 316, cardId: 55, values: { h_pend: ["A", "B"] } }));
    const out = await run(["card", "update-values", "--payload", file]);
    const viaPayload = writes()[0]!.body!.values.h_pend;
    const shape = (value: unknown) => triples(value).map(([description, checked, hash]) => [description, checked, hash === HASH_A ? "A" : "novo"]);
    expect(shape(viaSet)).toEqual([["A", "S", "A"], ["B", "N", "novo"]]);
    expect(shape(viaJson)).toEqual(shape(viaSet));
    expect(shape(viaPayload)).toEqual(shape(viaSet));
    expect(out?.checkList).toEqual({ Pendências: { kept: 1, added: 1, removed: 0, checked: 1, total: 2 } });
  });

  it("--replace-checklist pelo --values-json: fica só o que veio, com o checked que tinha", async () => {
    setDraft({
      h_pend: [screenItem(HASH_A, "CNPJ divergente", "N", 1), screenItem(HASH_B, "Falta nota", "S", 2), screenItem("c".repeat(40), "Boleto", "N", 3)]
    });
    const out = await run([
      "card", "update-values", "--card-id", "55", "--flow-id", "316", "--values-json", '{"Pendências":["Falta nota"]}', "--replace-checklist"
    ]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(triples(writes()[0]!.body!.values.h_pend)).toEqual([["Falta nota", "S", HASH_B]]);
    expect(out?.checkList).toEqual({ Pendências: { kept: 1, added: 0, removed: 2, checked: 1, total: 1 } });
    expect(out?.summary).toContain("Pendências: 0 novos, 1 mantido, 2 removidos, 1 marcado.");
  });

  it("lista vazia sem --replace-checklist: erro de validação (exit 2), nada gravado", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "N", 1)] });
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", "Pendências=[]"]);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(writes()).toEqual([]);
    expect(stderr.join("")).toContain("para trocar ou limpar a lista, use --replace-checklist");
  });

  it("--dry-run mostra o valor já mesclado em calls[].values e não grava", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1)] });
    const out = await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--set", 'Pendências=["B"]', "--dry-run"]);
    expect(writes()).toEqual([]);
    expect(out?.calls[0].route).toBe("rascunho");
    expect(triples(out?.calls[0].values.h_pend).map(([description, checked]) => [description, checked])).toEqual([
      ["A", "S"],
      ["B", "N"]
    ]);
    expect(out?.checkList).toEqual({ Pendências: { kept: 1, added: 1, removed: 0, checked: 1, total: 2 } });
  });

  it("formulário inicial: mescla com a resposta confirmada e grava no PUT", async () => {
    writeRows(card.form_answers[0], { h_pend_ini: [screenItem(HASH_A, "Contrato", "S", 1), screenItem(HASH_B, "Nota", "N", 2)] });
    const file = join(dir, "ini.json");
    await writeFile(file, JSON.stringify({ idForm: 900, flowId: 316, cardId: 55, values: { h_pend_ini: ["Boleto"] } }));
    const out = await run(["card", "update-values", "--payload", file]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["PUT /form/answer"]);
    expect(triples(writes()[0]!.body!.values.h_pend_ini).slice(0, 2)).toEqual([
      ["Contrato", "S", HASH_A],
      ["Nota", "N", HASH_B]
    ]);
    expect(labels(writes()[0]!.body!.values.h_pend_ini)[2]).toMatchObject({ description: "Boleto", checked: "N", index: 3 });
    expect(out?.summary).toContain("Pendências iniciais: 1 novo, 2 mantidos, 1 marcado.");
    // Fora da etapa atual a base é o GET /card: nenhum GET de rascunho.
    expect(preAnswerReads()).toBe(0);
  });

  it("valor no formato da tela (o --field-ids) passa como está, sem mescla", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "N", 2)] });
    const lines = [line(HASH_B, "B", "S", 1)];
    await run(["card", "update-values", "--card-id", "55", "--flow-id", "316", "--values-json", JSON.stringify({ Pendências: lines })]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()[0]!.body!.values.h_pend).toEqual([{ value: "1", label: lines[0], order: "0", checked: "S" }]);
  });
});

// ---------------------------------------------------------------------------
// Vazio: cada forma × cada entrada, com e sem --replace-checklist
// ---------------------------------------------------------------------------

/** Formas que deixam a lista vazia, como valor JSON (`--values-json` e `--payload`). */
const EMPTY_JSON: Array<[string, unknown]> = [
  ["vazio", ""],
  ["null", null],
  ["só espaços", "   "],
  ["[]", []],
  ["[] em texto", "[]"],
  ["textos em branco", ["", "  "]],
  ["descrição em branco", [{ description: " " }]],
  ["item da tela em branco", [{ value: "1", label: JSON.stringify({ hash: "x", description: "", checked: "N", index: 1 }) }]]
];
/** As mesmas, como o texto do `--set`. */
const EMPTY_SET = ["", "null", '""', "   ", "[]", '["","  "]', '[{"description":""}]'];

describe("campo checklist: entrada vazia não apaga a lista sem --replace-checklist", () => {
  const BASE = ["--card-id", "55", "--flow-id", "316"];
  const start = () => {
    card = baseCard();
    process.exitCode = undefined;
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "S", 2)] });
  };
  const payloadFile = async (body: unknown) => {
    const file = join(dir, "vazio.json");
    await writeFile(file, JSON.stringify(body));
    return file;
  };
  const updateBody = (value: unknown) => ({ idForm: 901, flowId: 316, cardId: 55, values: { h_pend: value } });
  const moveBody = (value: unknown) => ({ flowId: 316, cardId: 55, fromStepId: 1, toStepId: 2, idForm: 901, values: { h_pend: value } });
  const ENTRIES: Array<[string, Array<[string, () => Promise<string[]>]>]> = [
    ["update-values --set", EMPTY_SET.map((text) => [JSON.stringify(text), async () => ["card", "update-values", ...BASE, "--set", `Pendências=${text}`]])],
    ["update-values --values-json", EMPTY_JSON.map(([name, value]) => [name, async () => ["card", "update-values", ...BASE, "--values-json", JSON.stringify({ Pendências: value })]])],
    ["update-values --payload", EMPTY_JSON.map(([name, value]) => [name, async () => ["card", "update-values", "--payload", await payloadFile(updateBody(value))]])],
    ["move --set", EMPTY_SET.map((text) => [JSON.stringify(text), async () => ["card", "move", ...BASE, "--to", "Aprovação", "--set", `Pendências=${text}`]])],
    ["move --values-json", EMPTY_JSON.map(([name, value]) => [name, async () => ["card", "move", ...BASE, "--to", "Aprovação", "--values-json", JSON.stringify({ Pendências: value })]])],
    ["move-step-with-values --payload", EMPTY_JSON.map(([name, value]) => [name, async () => ["card", "move-step-with-values", "--payload", await payloadFile(moveBody(value))]])]
  ];

  for (const [entry, forms] of ENTRIES) {
    it.each(forms)(`${entry} %s: recusado (exit 2), nada gravado; com a flag, limpa`, async (_name, args) => {
      start();
      await run(await args());
      expect(process.exitCode).toBe(EXIT_CODES.USAGE);
      expect(writes()).toEqual([]);
      expect(stderr.join("")).toContain("lista vazia não remove itens");
      expect(stderr.join("")).toContain("use --replace-checklist");

      start();
      const out = await run([...(await args()), "--replace-checklist"]);
      expect(process.exitCode ?? 0).toBe(0);
      expect(writes()).toHaveLength(1);
      expect(writes()[0]!.body!.values.h_pend).toEqual([]);
      expect(out?.checkList).toEqual({ Pendências: { kept: 0, added: 0, removed: 2, checked: 0, total: 0 } });
    });
  }

  it("formulário inicial (PUT): mesma recusa", async () => {
    writeRows(card.form_answers[0], { h_pend_ini: [screenItem(HASH_A, "Contrato", "S", 1)] });
    await run(["card", "update-values", "--payload", await payloadFile({ idForm: 900, flowId: 316, cardId: 55, values: { h_pend_ini: "" } })]);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(writes()).toEqual([]);
  });

  it("um item de verdade no meio dos vazios não conta como lista vazia: erro do item, nada gravado", async () => {
    start();
    await run(["card", "update-values", ...BASE, "--set", 'Pendências=["C",""]']);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(stderr.join("")).toContain("item 2 está vazio");
    expect(writes()).toEqual([]);
  });

  it("mover sem tocar no checklist: campo vazio reenviado não é entrada do agente, move normal", async () => {
    FIELDS.find((field) => field.name === "h_pend")!.formula = undefined;
    try {
      setDraft({ h_valor: "10", h_pend: [screenItem(HASH_A, "", "N", 1)] });
      await run(["card", "move", ...BASE, "--to", "Aprovação", "--set", "Valor conferido=11"]);
      expect(process.exitCode ?? 0).toBe(0);
      expect(writes().map((write) => write.path)).toEqual(["/card/v2/move-step"]);
    } finally {
      FIELDS.find((field) => field.name === "h_pend")!.formula = "1";
    }
  });

  it("campo de outro tipo: vazio segue limpando o campo", async () => {
    setDraft({ h_valor: "10", h_pend: [screenItem(HASH_A, "A", "S", 1)] });
    await run(["card", "update-values", ...BASE, "--set", "Valor conferido="]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()[0]!.body!.values).toEqual({ h_valor: "" });
    await run(["card", "update-values", ...BASE, "--values-json", '{"Valor conferido":null}']);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Objeto solto mescla; o que não é lista de itens é recusado (cada entrada)
// ---------------------------------------------------------------------------

describe("campo checklist: só lista de itens grava, e só o formato da tela em lista troca", () => {
  const BASE = ["--card-id", "55", "--flow-id", "316"];
  const file = async (body: unknown) => {
    const path = join(dir, "familia.json");
    await writeFile(path, JSON.stringify(body));
    return path;
  };
  const ENTRIES: Array<[string, (value: unknown) => Promise<string[]>]> = [
    ["update-values --set", async (value) => ["card", "update-values", ...BASE, "--set", `Pendências=${typeof value === "string" ? value : JSON.stringify(value)}`]],
    ["update-values --values-json", async (value) => ["card", "update-values", ...BASE, "--values-json", JSON.stringify({ Pendências: value })]],
    ["update-values --payload", async (value) => ["card", "update-values", "--payload", await file({ idForm: 901, flowId: 316, cardId: 55, values: { h_pend: value } })]],
    ["card move --set", async (value) => ["card", "move", ...BASE, "--to", "Aprovação", "--set", `Pendências=${typeof value === "string" ? value : JSON.stringify(value)}`]],
    ["move-step-with-values --payload", async (value) => ["card", "move-step-with-values", "--payload", await file({ flowId: 316, cardId: 55, fromStepId: 1, toStepId: 2, idForm: 901, values: { h_pend: value } })]]
  ];
  /** Um item só, escrito de vários jeitos: todos mesclam. */
  const SINGLE: Array<[string, unknown]> = [
    ["objeto solto", { description: "Novo", checked: true }],
    ["objeto solto em texto", '{"description":"Novo","checked":"S"}'],
    ["linha gravada solta, com hash", JSON.stringify({ hash: "f".repeat(40), description: "Novo", checked: "S", index: 1 })],
    ["JSON do item dentro da lista", ['{"description":"Novo","checked":"S"}']]
  ];
  const REFUSED: Array<[string, unknown]> = [
    ["objeto sem description", { texto: "Novo" }],
    ["objeto sem description, em texto", '{"texto":"Novo"}'],
    ["description que não é texto", { description: 5 }],
    ["item da tela fora de lista", { value: "1", label: line(HASH_A, "Novo", "N", 1) }],
    ["JSON quebrado de objeto", '{"description":"Novo"'],
    ["JSON quebrado de lista", '["Novo","Outro"'],
    ["número", 5],
    ["booleano", true],
    ["número no meio", ["Novo", 5, "Outro"]],
    ["null no meio", ["Novo", null]],
    ["lista no meio", ["Novo", ["Outro"]]],
    ["objeto sem description no meio", [{ description: "Novo" }, { texto: "Outro" }]],
    ["label que não é o JSON do item", [{ value: "1", label: "Novo" }]],
    ["label ilegível no meio", [{ value: "1", label: line(HASH_A, "A", "S", 1) }, { value: "2", label: '{"x":1}' }]],
    ["posição que não é número", [{ value: "x", label: line(HASH_A, "A", "S", 1) }]],
    ["linha gravada com descrição que não é texto", [JSON.stringify({ hash: "x", description: 5, checked: "N", index: 1 })]]
  ];

  beforeEach(() => {
    // Tudo marcado: o "exigir todos" não é o que barra o mover.
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "S", 2)] });
  });

  for (const [entry, args] of ENTRIES) {
    it.each(SINGLE)(`${entry}: %s mescla como 1 item`, async (_name, value) => {
      const out = await run(await args(value));
      expect(process.exitCode ?? 0).toBe(0);
      expect(writes()).toHaveLength(1);
      const sent = writes()[0]!.body!.values.h_pend;
      expect(triples(sent).slice(0, 2)).toEqual([["A", "S", HASH_A], ["B", "S", HASH_B]]);
      expect(triples(sent)[2]!.slice(0, 2)).toEqual(["Novo", "S"]);
      expect(sent).toHaveLength(3);
      expect(out?.checkList).toEqual({ Pendências: { kept: 2, added: 1, removed: 0, checked: 3, total: 3 } });
    });

    it.each(REFUSED)(`${entry}: %s é recusado (exit 2), nada gravado, com ou sem a flag`, async (_name, value) => {
      for (const flag of [[], ["--replace-checklist"]]) {
        process.exitCode = undefined;
        await run([...(await args(value)), ...flag]);
        expect(process.exitCode).toBe(EXIT_CODES.USAGE);
        expect(writes()).toEqual([]);
        expect(stderr.join("")).toContain("Pendências");
      }
    });

    it(`${entry}: formato da tela e linhas do --field-ids, em lista, seguem como estão`, async () => {
      const full = [screenItem(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "S", 2)];
      await run(await args(full));
      expect(process.exitCode ?? 0).toBe(0);
      expect(triples(writes()[0]!.body!.values.h_pend)).toEqual([["A", "S", HASH_A], ["B", "S", HASH_B]]);
      card = baseCard();
      await run(await args(full.map((item) => item.label)));
      expect(process.exitCode ?? 0).toBe(0);
      expect(triples(writes()[0]!.body!.values.h_pend)).toEqual([["A", "S", HASH_A], ["B", "S", HASH_B]]);
    });
  }

  it("objeto solto que casa com um item só marca/desmarca esse item", async () => {
    await run(["card", "update-values", ...BASE, "--set", 'Pendências={"description":"B","checked":false}']);
    expect(triples(writes()[0]!.body!.values.h_pend)).toEqual([["A", "S", HASH_A], ["B", "N", HASH_B]]);
  });

  it("objeto solto com descrição em branco é lista vazia: recusado sem a flag", async () => {
    await run(["card", "update-values", ...BASE, "--set", 'Pendências={"description":" "}']);
    expect(process.exitCode).toBe(EXIT_CODES.USAGE);
    expect(stderr.join("")).toContain("lista vazia não remove itens");
    expect(writes()).toEqual([]);
  });

  it("linha gravada antiga, sem hash (só index), segue aceita como está em lista", () => {
    const old = JSON.stringify({ description: "A", checked: "S", index: 1 });
    expect(parseCheckListInput([old])).toMatchObject({ ok: true, value: { kind: "screen" } });
  });
});

describe("card move: checklist no --set mescla; exigir todos concluídos bloqueia", () => {
  it("move --set mescla com o rascunho e o mover bloqueia com item desmarcado", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1), screenItem(HASH_B, "B", "N", 2)] });
    const out = await run(["card", "move", "--card-id", "55", "--flow-id", "316", "--to", "Aprovação", "--set", 'Pendências=["C"]', "--dry-run"]);
    expect(writes()).toEqual([]);
    const move = out?.calls.find((call: any) => call.action === "card_move");
    expect(triples(move.payload.values.h_pend).map(([description, checked]) => [description, checked])).toEqual([
      ["A", "S"],
      ["B", "N"],
      ["C", "N"]
    ]);
    expect(out?.validation.valid).toBe(false);
    expect(out?.validation.message).toContain("Pendências (2 de 3 sem marcar)");
  });

  it("tudo marcado: move com uma só resposta da etapa, com os itens", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1)] });
    const out = await run([
      "card", "move", "--card-id", "55", "--flow-id", "316", "--to", "Aprovação",
      "--values-json", '{"Pendências":[{"description":"B","checked":true}]}'
    ]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(writes().map((write) => `${write.method} ${write.path}`)).toEqual(["POST /card/v2/move-step"]);
    const step = card.form_answers.filter((answer: any) => answer.form_id === 901);
    expect(step).toHaveLength(1);
    expect(step[0].form_answer_fields.filter((row: any) => row.field_id === 32).map((row: any) => JSON.parse(row.value).description)).toEqual(["A", "B"]);
    expect(out?.checkList).toEqual({ Pendências: { kept: 1, added: 1, removed: 0, checked: 2, total: 2 } });
  });

  it("move-step-with-values --payload: mesma mescla, com o cartão lido sob demanda", async () => {
    setDraft({ h_pend: [screenItem(HASH_A, "A", "S", 1)] });
    const file = join(dir, "move.json");
    await writeFile(file, JSON.stringify({ flowId: 316, cardId: 55, fromStepId: 1, toStepId: 2, idForm: 901, values: { h_pend: ["B"] } }));
    const out = await run(["card", "move-step-with-values", "--payload", file, "--dry-run"]);
    expect(triples(out?.payload?.values?.h_pend ?? out?.values?.h_pend).map(([description, checked]) => [description, checked])).toEqual([
      ["A", "S"],
      ["B", "N"]
    ]);
  });
});

describe("card read: campo checklist", () => {
  it("[{description, checked}] na ordem, já com o rascunho; --field-ids devolve as linhas originais", async () => {
    setDraft({ h_pend: [screenItem(HASH_B, "Segundo", "N", 2), screenItem(HASH_A, "Primeiro", "S", 1)] });
    const lean = await run(["card", "read", "--card-id", "55", "--flow-id", "316"]);
    expect(lean?.fields.find((field: any) => field.id === 32)).toEqual({
      id: 32,
      title: "Pendências",
      value: [
        { description: "Primeiro", checked: true },
        { description: "Segundo", checked: false }
      ]
    });
    const full = await run(["card", "read", "--card-id", "55", "--flow-id", "316", "--full"]);
    expect(full?.fieldValues["32"]).toEqual([
      { description: "Primeiro", checked: true },
      { description: "Segundo", checked: false }
    ]);
    const original = await run(["card", "read", "--card-id", "55", "--flow-id", "316", "--field-ids", "32"]);
    expect(original?.fields[0].value).toEqual([line(HASH_A, "Primeiro", "S", 1), line(HASH_B, "Segundo", "N", 2)]);
  });
});

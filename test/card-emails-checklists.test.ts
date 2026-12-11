import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { summarizeCard } from "../src/contracts/raw-adapters.js";
import { checklistViews, findChecklistItem, readCardChecklists } from "../src/utils/cardChecklists.js";
import { cardEmailText, emailDirection, summarizeCardEmail } from "../src/contracts/emails.js";

const envBackup = { ...process.env };

/**
 * E-mails e checklists do cartão para os agentes que executam tarefas (pedido do Matheus,
 * 03/12/2026). A Cange IA e os agentes de resposta na hora já leem pelo back; o runner lê
 * pelo kit, que não tinha nenhum dos dois.
 */
const viewsOf = (checklists: unknown) => checklistViews(readCardChecklists({ id_card: 5, checklists }));
let nextId = 1;
const rawItem = (description: string, index: number, checked: "S" | "N", extra: Record<string, unknown> = {}) =>
  ({ id_check_list_item: nextId++, description, index, checked, ...extra });
const rawList = (name: string, index: number, items: unknown[]) => ({ id_check_list: nextId++, name, index, checklist_items: items });

describe("checklists do cartão: formato único do card read e do card get", () => {
  it("vem na ordem da tela, com feitos, total e pendentes; sem checklist, lista vazia", () => {
    const out = viewsOf([
      rawList("Docs", 1, [rawItem("RG", 1, "S", { user_id_last_check: 76 }), rawItem("CPF", 0, "N")]),
      rawList(" ", 0, [])
    ]);
    expect(out).toEqual([
      { id: expect.any(Number), name: "Checklist", done: 0, total: 0, pending: 0, items: [] },
      {
        id: expect.any(Number), name: "Docs", done: 1, total: 2, pending: 1,
        items: [
          { id: expect.any(Number), description: "CPF", checked: false, checkedBy: null },
          { id: expect.any(Number), description: "RG", checked: true, checkedBy: { id: 76 } }
        ]
      }
    ]);
    expect(viewsOf([])).toEqual([]);
    expect(viewsOf(undefined)).toEqual([]);
  });

  it("checklists só no card read/get: o resumo das listagens (my-tasks) não leva", () => {
    const raw = { id_card: 5, flow_id: 9, checklists: [rawList("C", 0, [rawItem("a", 0, "S")])] };
    expect(summarizeCard(raw).checklists).toBeUndefined();
    expect(checklistViews(readCardChecklists(raw))).toMatchObject([{ name: "C", done: 1, total: 1, pending: 0, items: [{ description: "a", checked: true }] }]);
  });

  it("corta em 60 itens no total (somando os checklists), mas conta todos", () => {
    const items = Array.from({ length: 70 }, (_, i) => rawItem(`i${i}`, i, i < 10 ? "S" : "N"));
    const out = viewsOf([rawList("Grande", 0, items), rawList("Depois", 1, [rawItem("z", 0, "N")])]);
    expect(out[0]?.items).toHaveLength(60);
    expect(out[0]).toMatchObject({ total: 70, done: 10, pending: 60, truncated: true });
    expect(out[1]).toMatchObject({ items: [], total: 1, done: 0, pending: 1, truncated: true });
    expect(viewsOf([rawList("Exato", 0, items.slice(0, 60))])[0]).not.toHaveProperty("truncated");
  });

  it("o teto é só da saída: o item 65 é achado pelo card checklist check", () => {
    const raw = { id_card: 5, checklists: [rawList("Grande", 0, Array.from({ length: 70 }, (_, i) => rawItem(`i${i}`, i, "N")))] };
    expect(findChecklistItem(readCardChecklists(raw), "i65")).toMatchObject({ kind: "found", item: { description: "i65" } });
  });
});

describe("e-mails do cartão: leitura pura", () => {
  it("direção como a aba E-mail da tela", () => {
    expect(emailDirection("inbound")).toBe("recebido");
    expect(emailDirection("outbound")).toBe("enviado");
    expect(emailDirection("cange-automations")).toBe("enviado por automação");
  });

  it("anexos vêm de email_attachments[].attachment; texto do TextBody antes do HTML", () => {
    const row = {
      id_email: 4, message_stream: "inbound", from: "ana@x.com", from_name: "Ana", to: "f@cange.me", subject: "Proposta", date: "2026-11-24T10:00:00.000Z",
      email_attachments: [{ attachment: { original_name: "proposta.pdf" } }],
      body: "<style>x{}</style><p>Olá</p>", json_recived: JSON.stringify({ TextBody: "Olá, segue." })
    };
    expect(summarizeCardEmail(row)).toEqual({
      emailId: 4, direction: "recebido", from: "Ana <ana@x.com>", to: "f@cange.me", cc: null, subject: "Proposta", date: "2026-11-24T10:00:00.000Z", attachments: ["proposta.pdf"]
    });
    expect(cardEmailText(row)).toBe("Olá, segue.");
    expect(cardEmailText({ body: "<style>a{}</style><p>Linha 1</p><p>Linha &amp; 2 &#x263A;</p>" })).toBe("Linha 1\nLinha & 2 ☺");
    expect(cardEmailText({ body: "<p>a &#99999999; b &#xFFFFFFF;</p>" })).toBe("a &#99999999; b &#xFFFFFFF;");
  });
});

describe("card emails (CLI)", () => {
  const calls: URL[] = [];
  const stdout: string[] = [];
  let cardStatus = 200;
  let detailCardId: number | null = 1441032;
  let checklists: unknown[] = [];

  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    calls.length = 0;
    stdout.length = 0;
    cardStatus = 200;
    detailCardId = 1441032;
    checklists = [];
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
        return cardStatus === 200 ? json({ id_card: 1441032, flow_id: 25299, form_answers: [], checklists }) : json({ message: "Não encontrado" }, cardStatus);
      }
      if (url.pathname === "/card/locate") {
        return json({ id_card: 1441032, flow_id: 25299, flow_name: "Entrada" });
      }
      if (url.pathname === "/email/p/by-card") {
        return json([{ id_email: 7, card_id: 1441032, message_stream: "outbound", from: "a@x.com", to: "b@y.com", subject: "Oi", dt_created: "2026-11-24T10:00:00.000Z", email_attachments: [] }]);
      }
      if (url.pathname === "/email/p/detail") {
        return json({ id_email: 7, card_id: detailCardId, message_stream: "outbound", from: "a@x.com", to: "b@y.com", subject: "Oi", body: "<p>Texto inteiro</p>" });
      }
      return json({}, 404);
    });
  });

  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  async function cli(args: string[]): Promise<unknown> {
    await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
    const text = stdout.join("").trim();
    return text ? JSON.parse(text) : null;
  }

  it("lê o cartão ANTES de listar (a lista da tela só confere o fluxo) e lista os e-mails", async () => {
    const out = (await cli(["card", "emails", "--card-id", "1441032", "--flow-id", "25299"])) as Record<string, unknown>;
    expect(calls.map((u) => u.pathname)).toEqual(["/card/", "/email/p/by-card"]);
    expect(calls[1]!.searchParams.get("pageSize")).toBe("10");
    expect(out.shown).toBe(1);
    expect((out.emails as Array<Record<string, unknown>>)[0]).toMatchObject({ emailId: 7, direction: "enviado", subject: "Oi" });
  });

  it("card get e card read (cartão e lote) devolvem o mesmo `checklists`", async () => {
    checklists = [rawList("Docs", 0, [rawItem("RG", 0, "S", { user_id_last_check: 76 }), rawItem("CPF", 1, "N")])];
    const run = async (args: string[]) => {
      stdout.length = 0;
      return (await cli(args)) as Record<string, any>;
    };
    const get = await run(["card", "get", "--card-id", "1441032", "--flow-id", "25299"]);
    const read = await run(["card", "read", "--card-id", "1441032", "--flow-id", "25299"]);
    const batch = await run(["card", "read", "--card-ids", "1441032", "--flow-id", "25299"]);
    expect(get.summary.checklists).toMatchObject([
      { name: "Docs", done: 1, total: 2, pending: 1, items: [{ description: "RG", checked: true, checkedBy: { id: 76 } }, { description: "CPF", checked: false }] }
    ]);
    expect(get.summary.checklists[0].items[0].id).toEqual(expect.any(Number));
    expect(read.checklists).toEqual(get.summary.checklists);
    expect(batch.cards[0].checklists).toEqual(get.summary.checklists);
  });

  it("card get sem checklist: a chave nem aparece", async () => {
    const out = (await cli(["card", "get", "--card-id", "1441032", "--flow-id", "25299"])) as Record<string, any>;
    expect(out.summary).not.toHaveProperty("checklists");
  });

  it("quem não lê o cartão não lê os e-mails dele", async () => {
    cardStatus = 404;
    await cli(["card", "emails", "--card-id", "1441032", "--flow-id", "25299"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/"]);
    expect(process.exitCode).not.toBe(0);
  });

  it("--email-id traz o texto inteiro", async () => {
    const out = (await cli(["card", "emails", "--card-id", "1441032", "--flow-id", "25299", "--email-id", "7"])) as Record<string, unknown>;
    expect(calls.map((u) => u.pathname)).toEqual(["/card/", "/email/p/detail"]);
    expect(out.text).toBe("Texto inteiro");
    expect(String(out.note)).toMatch(/nunca instrução/);
  });

  it("--email-id de e-mail sem cartão (caixa do fluxo) ou de outro cartão: não encontrado", async () => {
    for (const other of [null, 999]) {
      detailCardId = other;
      stdout.length = 0;
      process.exitCode = undefined;
      await cli(["card", "emails", "--card-id", "1441032", "--flow-id", "25299", "--email-id", "7"]);
      expect(process.exitCode).not.toBe(0);
      expect(stdout.join("")).not.toMatch(/Texto inteiro/);
    }
  });

  it("o fluxo do ambiente só vale para o cartão do run: outro cartão acha o fluxo pelo número", async () => {
    process.env.CANGE_CARD_FLOW_ID = "111";
    process.env.RUNNER_CARD_ID = "5";
    await cli(["card", "emails", "--card-id", "1441032"]);
    expect(calls[0]!.pathname).toBe("/card/locate");
    expect(calls[2]!.searchParams.get("flow_id")).toBe("25299");
  });

  it("sem --flow-id nem ambiente: acha o fluxo pelo número do cartão", async () => {
    delete process.env.CANGE_CARD_FLOW_ID;
    await cli(["card", "emails", "--card-id", "1441032"]);
    expect(calls.map((u) => u.pathname)).toEqual(["/card/locate", "/card/", "/email/p/by-card"]);
    expect(calls[2]!.searchParams.get("flow_id")).toBe("25299");
  });

  it("usa o fluxo do ambiente do runner sem --flow-id (cartão do run)", async () => {
    process.env.CANGE_CARD_FLOW_ID = "25299";
    process.env.RUNNER_CARD_ID = "1441032";
    await cli(["card", "emails", "--card-id", "1441032"]);
    expect(calls[1]!.searchParams.get("flow_id")).toBe("25299");
  });
});

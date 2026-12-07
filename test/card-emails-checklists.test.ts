import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { cardChecklists, summarizeCard, summarizeChecklists } from "../src/contracts/raw-adapters.js";
import { cardEmailText, emailDirection, summarizeCardEmail } from "../src/contracts/emails.js";

const envBackup = { ...process.env };

/**
 * E-mails e checklists do cartão para os agentes que executam tarefas (pedido do Matheus,
 * 03/12/2026). A Cange IA e os agentes de resposta na hora já leem pelo back; o runner lê
 * pelo kit, que não tinha nenhum dos dois.
 */
describe("checklists no resumo do cartão", () => {
  it("vem na ordem da tela, com feitos e total; sem checklist, a chave nem aparece", () => {
    const out = summarizeChecklists([
      { name: "Docs", index: 1, checklist_items: [{ description: "RG", index: 1, checked: "S" }, { description: "CPF", index: 0, checked: "N" }] },
      { name: "Antes", index: 0, checklist_items: [] }
    ]);
    expect(out).toEqual({
      checklists: [
        { name: "Antes", done: 0, total: 0, items: [] },
        { name: "Docs", done: 1, total: 2, items: [{ item: "CPF", done: false }, { item: "RG", done: true }] }
      ]
    });
    expect(summarizeChecklists([])).toEqual({});
    expect(summarizeChecklists(undefined)).toEqual({});
  });

  it("checklists só no card read/get: o resumo das listagens (my-tasks) não leva", () => {
    const raw = { id_card: 5, flow_id: 9, checklists: [{ name: "C", index: 0, checklist_items: [{ description: "a", index: 0, checked: "S" }] }] };
    expect(summarizeCard(raw).checklists).toBeUndefined();
    expect(cardChecklists(raw)).toEqual({ checklists: [{ name: "C", done: 1, total: 1, items: [{ item: "a", done: true }] }] });
  });

  it("corta em 60 itens no total, mas conta todos", () => {
    const items = Array.from({ length: 70 }, (_, i) => ({ description: `i${i}`, index: i, checked: i < 10 ? "S" : "N" }));
    const out = summarizeChecklists([{ name: "Grande", index: 0, checklist_items: items }]);
    expect(out.checklists?.[0]?.items).toHaveLength(60);
    expect(out.checklists?.[0]?.total).toBe(70);
    expect(out.checklists?.[0]?.done).toBe(10);
    expect(out.checklists?.[0]?.truncated).toBe(true);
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

  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    calls.length = 0;
    stdout.length = 0;
    cardStatus = 200;
    detailCardId = 1441032;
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
        return cardStatus === 200 ? json({ id_card: 1441032, flow_id: 25299, form_answers: [] }) : json({ message: "Não encontrado" }, cardStatus);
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

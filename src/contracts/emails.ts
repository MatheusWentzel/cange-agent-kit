import type { CangeClient } from "../client/http.js";
import { CangeValidationError } from "../client/errors.js";

import { extractArray } from "./raw-adapters.js";

/**
 * E-mails do cartão (pedido do Matheus, 03/12/2026): o que a aba E-mail da tela mostra.
 *  - lista: `GET /email/p/by-card` (metadados, sem o corpo; até 100 por página);
 *  - um e-mail inteiro: `GET /email/p/detail` (corpo HTML e o JSON do Postmark).
 * A lista da tela confere só o acesso ao FLUXO; quem confere o acesso ao CARTÃO (Visão
 * restrita, Solicitante, perfil personalizado) é o comando, lendo o cartão antes (ver
 * `card emails`). O detalhe só confere o cartão no back quando a restrição de e-mail por cartão
 * está ligada; o comando confere que o e-mail é do cartão pedido.
 */

export interface CardEmailSummary {
  emailId: number;
  /** recebido (inbound), enviado (pela tela) ou enviado por automação. */
  direction: "recebido" | "enviado" | "enviado por automação";
  from: string | null;
  to: string | null;
  cc: string | null;
  subject: string;
  date: string | null;
  attachments: string[];
}

export interface CardEmailDetail extends CardEmailSummary {
  cardId: number | null;
  /** Texto do e-mail: o TextBody do Postmark quando houver; senão, o HTML sem marcação. */
  text: string;
}

export interface EmailsContracts {
  listCardEmails: (input: { flowId?: number | string; cardId: number | string; page?: number; pageSize?: number }) => Promise<{
    raw: unknown;
    emails: CardEmailSummary[];
    /** A página veio cheia: pode haver mais (a rota não devolve o total). */
    hasMore: boolean;
  }>;
  getCardEmail: (input: { flowId?: number | string; emailId: number | string }) => Promise<{ raw: unknown; email: CardEmailDetail }>;
}

function readEnvFlowId(): number | undefined {
  const raw = process.env.CANGE_CARD_FLOW_ID;
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function positive(value: unknown, name: string): number {
  const n = Number(String(value ?? "").trim().replace("#", ""));
  if (!Number.isInteger(n) || n <= 0) {
    throw new CangeValidationError(`${name} inválido.`, { details: { [name]: value } });
  }
  return n;
}

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function codePoint(n: number, original: string): string {
  return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : original;
}

/** HTML do e-mail em texto: sem style/script, quebras viram linha, entidades resolvidas. Pura. */
export function emailHtmlToText(html: string): string {
  return String(html ?? "")
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    // Código fora do Unicode faria o fromCodePoint lançar: fica o texto como veio (revisão do Alex, N6).
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => codePoint(Number.parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, n) => codePoint(Number(n), m))
    .replace(/&([a-zA-Z]+);/g, (m, name) => ENTITIES[name] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Direção pelo `message_stream` (o mesmo critério da aba E-mail da tela). Pura. */
export function emailDirection(stream: unknown): CardEmailSummary["direction"] {
  const s = String(stream ?? "");
  if (s === "outbound") return "enviado";
  if (s === "cange-automations") return "enviado por automação";
  return "recebido";
}

/** Uma linha da API como o agente lê. Pura. */
export function summarizeCardEmail(row: Record<string, unknown>): CardEmailSummary {
  const fromName = str(row.from_name);
  const from = str(row.from);
  // A rota devolve os anexos em `email_attachments[].attachment` (entidade do TypeORM).
  const links = Array.isArray(row.email_attachments) ? (row.email_attachments as Array<Record<string, unknown>>) : [];
  const files = [
    ...links.map((l) => (l.attachment && typeof l.attachment === "object" ? (l.attachment as Record<string, unknown>) : {})),
    ...(Array.isArray(row.attachments) ? (row.attachments as Array<Record<string, unknown>>) : [])
  ].filter((f) => Object.keys(f).length > 0);
  return {
    emailId: Number(row.id_email),
    direction: emailDirection(row.message_stream),
    from: fromName && from ? `${fromName} <${from}>` : from ?? fromName,
    to: str(row.to),
    cc: str(row.cc),
    subject: str(row.subject) ?? "(sem assunto)",
    // ISO sempre: dt_created (o `date` é o cabeçalho do Postmark, em texto livre).
    date: str(row.dt_created) ?? str(row.date),
    attachments: files.map((f) => str(f.original_name) ?? "arquivo").filter(Boolean)
  };
}

/** Texto do e-mail inteiro: TextBody do Postmark quando houver; senão, o corpo HTML. Pura. */
export function cardEmailText(row: Record<string, unknown>): string {
  let json: Record<string, unknown> | null = null;
  try {
    json = typeof row.json_recived === "string" ? JSON.parse(row.json_recived) : ((row.json_recived as Record<string, unknown> | null) ?? null);
  } catch {
    json = null;
  }
  const textBody = typeof json?.TextBody === "string" ? json.TextBody.trim() : "";
  return textBody || emailHtmlToText(String(row.body ?? ""));
}

export function createEmailsContracts(client: CangeClient): EmailsContracts {
  return {
    async listCardEmails(input) {
      const cardId = positive(input.cardId, "cardId");
      const flowId = input.flowId !== undefined && input.flowId !== null && String(input.flowId) !== "" ? positive(input.flowId, "flowId") : readEnvFlowId();
      if (!flowId) throw new CangeValidationError("flowId é obrigatório (ou CANGE_CARD_FLOW_ID no ambiente).");
      const page = Math.max(1, Math.trunc(input.page ?? 1));
      const pageSize = Math.max(1, Math.min(100, Math.trunc(input.pageSize ?? 30)));
      const raw = await client.get<unknown>("/email/p/by-card", {
        query: { card_id: cardId, flow_id: flowId, page, pageSize }
      });
      const rows = (Array.isArray(raw) ? raw : extractArray(raw)) as Array<Record<string, unknown>>;
      const emails = rows.filter((r) => Number(r.card_id ?? cardId) === cardId).map(summarizeCardEmail);
      return { raw, emails, hasMore: rows.length >= pageSize };
    },

    async getCardEmail(input) {
      const emailId = positive(input.emailId, "emailId");
      const flowId = input.flowId !== undefined && input.flowId !== null && String(input.flowId) !== "" ? positive(input.flowId, "flowId") : readEnvFlowId();
      if (!flowId) throw new CangeValidationError("flowId é obrigatório (ou CANGE_CARD_FLOW_ID no ambiente).");
      const raw = await client.get<unknown>("/email/p/detail", { query: { flow_id: flowId, id_email: emailId } });
      const row = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
      return {
        raw,
        email: { ...summarizeCardEmail(row), cardId: row.card_id !== undefined && row.card_id !== null ? Number(row.card_id) : null, text: cardEmailText(row) }
      };
    }
  };
}

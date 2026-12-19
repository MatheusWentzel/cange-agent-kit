import type { z } from "zod";

import type { CangeClient } from "../client/http.js";
import { CangeValidationError } from "../client/errors.js";
import {
  type WhatsappConversationApi,
  type WhatsappMessageApi,
  whatsappConversationsByCardSchema,
  whatsappMessagesPageSchema
} from "../schemas/whatsapp.js";

/**
 * Conversa de WhatsApp do cartão (#1647180): o agente lê a conversa inteira (recebidas e
 * enviadas), não só o campo Última mensagem.
 *  - conversas do cartão: `GET /whatsapp-conversation/by-card/:card_id` (empresa do token +
 *    leitura do cartão no back; sem acesso = 404);
 *  - mensagens de uma conversa: `GET /whatsapp-conversation/:id/messages?before&limit` (cursor
 *    por id; a página vem em ordem crescente; `has_more` = há mensagens mais antigas).
 * Só leitura: nada marca a conversa como lida.
 */

/** Teto da página de mensagens no back (PAGE_MAX). */
export const WHATSAPP_MESSAGES_PAGE_MAX = 50;

export interface WhatsappContracts {
  listCardWhatsappConversations: (input: { cardId: number | string }) => Promise<{
    raw: unknown;
    conversations: WhatsappConversationApi[];
  }>;
  listWhatsappMessages: (input: { conversationId: number | string; before?: number; limit?: number }) => Promise<{
    raw: unknown;
    items: WhatsappMessageApi[];
    hasMore: boolean;
  }>;
}

function positive(value: unknown, name: string): number {
  const n = Number(String(value ?? "").trim().replace("#", ""));
  if (!Number.isInteger(n) || n <= 0) {
    throw new CangeValidationError(`${name} inválido.`, { details: { [name]: value } });
  }
  return n;
}

function parseOrThrow<T extends z.ZodTypeAny>(schema: T, raw: unknown, what: string): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new CangeValidationError(`Resposta inesperada da API em ${what}.`, { details: parsed.error.format() });
  }
  return parsed.data;
}

export function createWhatsappContracts(client: CangeClient): WhatsappContracts {
  return {
    async listCardWhatsappConversations(input) {
      const cardId = positive(input.cardId, "cardId");
      const raw = await client.get<unknown>(`/whatsapp-conversation/by-card/${cardId}`);
      const data = parseOrThrow(whatsappConversationsByCardSchema, raw, "/whatsapp-conversation/by-card");
      return { raw, conversations: data.conversations };
    },

    async listWhatsappMessages(input) {
      const conversationId = positive(input.conversationId, "conversationId");
      const limit = Math.max(1, Math.min(WHATSAPP_MESSAGES_PAGE_MAX, Math.trunc(input.limit ?? 30)));
      const query: Record<string, number> = { limit };
      if (input.before !== undefined) query.before = positive(input.before, "before");
      const raw = await client.get<unknown>(`/whatsapp-conversation/${conversationId}/messages`, { query });
      const data = parseOrThrow(whatsappMessagesPageSchema, raw, "/whatsapp-conversation/:id/messages");
      return { raw, items: data.items, hasMore: data.has_more === true };
    }
  };
}

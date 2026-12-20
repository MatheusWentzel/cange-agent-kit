import { z } from "zod";

/**
 * Conversa de WhatsApp do cartão (#1647180). Contrato do back: GET /whatsapp-conversation/by-card/:card_id
 * e GET /whatsapp-conversation/:id/messages (subconjunto da leva 2, wendata-back).
 *
 * Tolerante a campos extras (`.passthrough()`): a leva 2 vai devolver mais (window, can_reply,
 * unread_count, last_message_*, media.url, user, client_id) e o kit não pode quebrar quando ela entrar.
 */

const idSchema = z.coerce.number().int().positive();

export const whatsappConversationSchema = z
  .object({
    id: idSchema,
    channel: z
      .object({ id: idSchema, name: z.string().nullish(), display_number: z.string().nullish() })
      .passthrough()
      .nullish(),
    contact: z
      .object({ id: idSchema.nullish(), name: z.string().nullish(), phone: z.string().nullish() })
      .passthrough()
      .nullish(),
    card: z.object({ id: idSchema, flow_id: idSchema.nullish() }).passthrough().nullish(),
    status: z.string().nullish(),
    assigned_user: z.object({ id: idSchema, name: z.string().nullish() }).passthrough().nullish()
  })
  .passthrough();

export const whatsappConversationsByCardSchema = z
  .object({ conversations: z.array(whatsappConversationSchema) })
  .passthrough();

export const whatsappMessageSchema = z
  .object({
    id: idSchema,
    direction: z.string(),
    type: z.string().nullish(),
    body: z.string().nullish(),
    status: z.string().nullish(),
    error_message: z.string().nullish(),
    template: z.object({ id: idSchema.nullish(), name: z.string().nullish() }).passthrough().nullish(),
    media: z
      .object({ attachment_id: idSchema, name: z.string().nullish(), mime_type: z.string().nullish() })
      .passthrough()
      .nullish(),
    created_at: z.string().nullish()
  })
  .passthrough();

export const whatsappMessagesPageSchema = z
  .object({ items: z.array(whatsappMessageSchema), has_more: z.boolean().optional().default(false) })
  .passthrough();

export type WhatsappConversationApi = z.infer<typeof whatsappConversationSchema>;
export type WhatsappMessageApi = z.infer<typeof whatsappMessageSchema>;

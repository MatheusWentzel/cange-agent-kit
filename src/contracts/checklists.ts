import { createHash, randomUUID } from "node:crypto";

import { CangeValidationError } from "../client/errors.js";
import type { CangeClient } from "../client/http.js";

/**
 * Card 1597270: o CHECKLIST DO CARTÃO (aba "Checklists" do CardV2, tabelas `check_list` e
 * `check_list_item`, rotas `/checklist`). Não é o campo `CHECK_LIST_FIELD` de formulário:
 * este checklist fica preso só ao cartão, existe em qualquer etapa e guarda quem marcou
 * (`user_id_last_check`).
 *
 * O `hash` das rotas é um identificador gerado pelo CLIENTE (a tela usa sha1 de 40 hex),
 * não o hash de um campo.
 */

export type ChecklistChecked = "S" | "N";

export interface NewChecklistItem {
  description: string;
  index: number;
  checked: ChecklistChecked;
}

export interface ChecklistItemWrite {
  /** Ausente = cria o item; presente = atualiza (o back regrava descrição, posição e marcado). */
  idChecklistItem?: number;
  checklistId: number;
  flowId: number;
  cardId: number;
  hash: string;
  description: string;
  index: number;
  checked: ChecklistChecked;
}

export interface ChecklistsContracts {
  /** `POST /checklist` sem id: cria o checklist no cartão, já com os itens (transação no back). */
  createChecklist: (input: {
    flowId: number;
    cardId: number;
    name: string;
    index: number;
    items: NewChecklistItem[];
  }) => Promise<{ raw: unknown; checklistId: number | undefined }>;
  /** `POST /checklist/item` sem id: acrescenta um item a um checklist do cartão. */
  addChecklistItem: (input: Omit<ChecklistItemWrite, "idChecklistItem" | "hash">) => Promise<{ raw: unknown }>;
  /** `POST /checklist/item` com id: marca/desmarca (manda descrição e posição atuais). */
  updateChecklistItem: (input: ChecklistItemWrite & { idChecklistItem: number }) => Promise<{ raw: unknown }>;
}

/** Identificador do cliente para checklist e item: sha1 de 40 hex, como a tela grava. */
export function newChecklistHash(seed = ""): string {
  return createHash("sha1").update(`${seed}:${randomUUID()}:${Date.now()}`).digest("hex");
}

function assertPositiveInt(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new CangeValidationError(`${label} inválido: ${String(value)}.`);
  }
  return parsed;
}

function assertText(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") throw new CangeValidationError(`${label} vazio.`);
  return text;
}

export function createChecklistsContracts(client: CangeClient): ChecklistsContracts {
  return {
    async createChecklist(input) {
      const flowId = assertPositiveInt(input.flowId, "flowId");
      const cardId = assertPositiveInt(input.cardId, "cardId");
      const name = assertText(input.name, "Nome do checklist");
      const raw = await client.post<unknown>("/checklist", {
        body: {
          hash: newChecklistHash(`${cardId}:${name}`),
          name,
          index: input.index,
          card_id: cardId,
          flow_id: flowId,
          // Sempre array (mesmo vazio): o back aceita ausente no schema, mas o serviço lê
          // `check_list_item.length` e quebra com 500.
          check_list_item: input.items.map((item) => ({
            hash: newChecklistHash(`${cardId}:${item.description}`),
            description: assertText(item.description, "Item do checklist"),
            index: item.index,
            checked: item.checked
          }))
        }
      });
      const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      const id = Number(record.id_check_list);
      return { raw, checklistId: Number.isInteger(id) && id > 0 ? id : undefined };
    },

    async addChecklistItem(input) {
      const raw = await client.post<unknown>("/checklist/item", {
        body: {
          check_list_id: assertPositiveInt(input.checklistId, "checklistId"),
          flow_id: assertPositiveInt(input.flowId, "flowId"),
          card_id: assertPositiveInt(input.cardId, "cardId"),
          hash: newChecklistHash(`${input.cardId}:${input.description}`),
          description: assertText(input.description, "Item do checklist"),
          index: input.index,
          checked: input.checked
        }
      });
      return { raw };
    },

    async updateChecklistItem(input) {
      const raw = await client.post<unknown>("/checklist/item", {
        body: {
          id_check_list_item: assertPositiveInt(input.idChecklistItem, "idChecklistItem"),
          check_list_id: assertPositiveInt(input.checklistId, "checklistId"),
          flow_id: assertPositiveInt(input.flowId, "flowId"),
          card_id: assertPositiveInt(input.cardId, "cardId"),
          hash: input.hash,
          description: input.description,
          index: input.index,
          checked: input.checked
        }
      });
      return { raw };
    }
  };
}

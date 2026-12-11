/**
 * Card 1597270: leitura do checklist do cartão a partir do `GET /card/` (o back traz
 * `checklists` + `checklist_items` por padrão). Puro, sem rede: serve ao `card read`, ao
 * `card get` e aos comandos `card checklist add|check`.
 */

import { createHash, randomUUID } from "node:crypto";

export interface CardChecklistItem {
  id: number;
  hash: string;
  description: string;
  index: number;
  checked: boolean;
  /** `user_id_last_check`: também regravado quando alguém edita ou reordena o item. */
  userIdLastCheck: number | undefined;
  updatedAt: string | undefined;
}

export interface CardChecklist {
  id: number;
  hash: string;
  name: string;
  index: number;
  items: CardChecklistItem[];
}

/** Item como o agente lê: quem marcou só quando está marcado. */
export interface ChecklistItemView {
  id: number;
  description: string;
  checked: boolean;
  checkedBy: { id: number; name?: string } | null;
  updatedAt?: string;
}

export interface ChecklistView {
  id: number;
  name: string;
  /** Marcados, total e pendentes contam TODOS os itens, mesmo os cortados pelo teto. */
  done: number;
  total: number;
  pending: number;
  items: ChecklistItemView[];
  /** Itens cortados pelo teto da saída (`CARD_CHECKLIST_ITEMS_MAX`). */
  truncated?: true;
}

/** Teto de itens na SAÍDA (somando todos os checklists). `card checklist add|check` lê tudo. */
export const CARD_CHECKLIST_ITEMS_MAX = 60;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function toInt(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function cardRecord(raw: unknown): Record<string, unknown> | undefined {
  const root = asRecord(raw);
  if (!root) return undefined;
  if (Array.isArray(root.checklists) || root.id_card !== undefined) return root;
  return asRecord(root.card ?? root.data ?? root.raw);
}

/**
 * Identificador do cliente para checklist, item do checklist do cartão e item do campo
 * checklist (card 1608269): sha1 de 40 hex, como a tela grava. Só a unicidade importa.
 */
export function newChecklistHash(seed = ""): string {
  return createHash("sha1").update(`${seed}:${randomUUID()}:${Date.now()}`).digest("hex");
}

/** Comparação de nome/descrição: sem diferença de maiúscula e espaços (aparados e colapsados). */
export function normalizeChecklistText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

/** Checklists do cartão, na ordem da tela (`index`, depois id), com os itens em ordem. */
export function readCardChecklists(raw: unknown): CardChecklist[] {
  const card = cardRecord(raw);
  const list = Array.isArray(card?.checklists) ? card!.checklists : [];
  const out: CardChecklist[] = [];
  for (const entry of list) {
    const record = asRecord(entry);
    const id = toInt(record?.id_check_list);
    if (!record || id === undefined) continue;
    const items: CardChecklistItem[] = [];
    for (const rawItem of Array.isArray(record.checklist_items) ? record.checklist_items : []) {
      const item = asRecord(rawItem);
      const itemId = toInt(item?.id_check_list_item);
      if (!item || itemId === undefined) continue;
      items.push({
        id: itemId,
        hash: String(item.hash ?? ""),
        description: String(item.description ?? ""),
        index: Number(item.index ?? 0) || 0,
        checked: String(item.checked ?? "").toUpperCase() === "S",
        userIdLastCheck: toInt(item.user_id_last_check),
        updatedAt: typeof item.dt_last_update === "string" ? item.dt_last_update : undefined
      });
    }
    items.sort((a, b) => a.index - b.index || a.id - b.id);
    out.push({
      id,
      hash: String(record.hash ?? ""),
      name: String(record.name ?? ""),
      index: Number(record.index ?? 0) || 0,
      items
    });
  }
  return out.sort((a, b) => a.index - b.index || a.id - b.id);
}

/** Ids de quem marcou (só itens marcados): para buscar os nomes uma vez. */
export function checkedByIds(checklists: CardChecklist[]): number[] {
  const ids = new Set<number>();
  for (const checklist of checklists) {
    for (const item of checklist.items) {
      if (item.checked && item.userIdLastCheck !== undefined) ids.add(item.userIdLastCheck);
    }
  }
  return [...ids];
}

/**
 * Visão do agente, formato único do `card read` e do `card get`: itens, marcado, quem marcou
 * (nome quando conhecido), feitos/total/pendentes. Até 60 itens no total; o checklist cortado
 * leva `truncated` (não é "checklist vazio").
 */
export function checklistViews(checklists: CardChecklist[], names: ReadonlyMap<number, string> = new Map()): ChecklistView[] {
  let budget = CARD_CHECKLIST_ITEMS_MAX;
  return checklists.map((checklist) => {
    const shown = checklist.items.slice(0, budget);
    budget -= shown.length;
    const total = checklist.items.length;
    const done = checklist.items.filter((item) => item.checked).length;
    return {
      id: checklist.id,
      name: checklist.name.trim() || "Checklist",
      done,
      total,
      pending: total - done,
      items: shown.map((item) => {
        const by = item.checked && item.userIdLastCheck !== undefined ? item.userIdLastCheck : undefined;
        const name = by !== undefined ? names.get(by) : undefined;
        return {
          id: item.id,
          description: item.description,
          checked: item.checked,
          checkedBy: by === undefined ? null : { id: by, ...(name ? { name } : {}) },
          ...(item.updatedAt ? { updatedAt: item.updatedAt } : {})
        };
      }),
      ...(shown.length < total ? { truncated: true as const } : {})
    };
  });
}

export type ItemMatch =
  | { kind: "found"; checklist: CardChecklist; item: CardChecklistItem }
  | { kind: "ambiguous" | "missing"; candidates: Array<{ id: number; description: string; checklist: string }> };

/**
 * Acha o item: id, depois descrição exata, depois trecho único (sem diferença de maiúscula
 * e espaços). Ambíguo ou inexistente devolve os candidatos (para o erro listar).
 */
export function findChecklistItem(checklists: CardChecklist[], key: string): ItemMatch {
  const pairs = checklists.flatMap((checklist) => checklist.items.map((item) => ({ checklist, item })));
  const candidates = (list: typeof pairs) =>
    list.map(({ checklist, item }) => ({ id: item.id, description: item.description, checklist: checklist.name }));
  const trimmed = key.trim();
  if (/^\d+$/.test(trimmed)) {
    const byId = pairs.find(({ item }) => item.id === Number(trimmed));
    if (byId) return { kind: "found", ...byId };
  }
  const wanted = normalizeChecklistText(trimmed);
  if (wanted === "") return { kind: "missing", candidates: candidates(pairs) };
  for (const test of [
    (text: string) => text === wanted,
    (text: string) => text.includes(wanted)
  ]) {
    const hits = pairs.filter(({ item }) => test(normalizeChecklistText(item.description)));
    if (hits.length === 1) return { kind: "found", ...hits[0]! };
    if (hits.length > 1) return { kind: "ambiguous", candidates: candidates(hits) };
  }
  return { kind: "missing", candidates: candidates(pairs) };
}

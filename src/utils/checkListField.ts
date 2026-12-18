import { newChecklistHash, normalizeChecklistText } from "./cardChecklists.js";
import { checkedOf, hasDescription, parseJsonRecord } from "./requiredFields.js";

/**
 * Card 1608269: o campo CHECK_LIST_FIELD do FORMULÁRIO (não é o checklist do cartão, que é a
 * aba Checklists e tem `card checklist add|check`). Puro, sem rede.
 *
 * O que a tela grava (`CheckListField`, `getValue`): uma lista de
 * `{ value: "<posição 1..n>", label: "<JSON do item>", order: "<posição 0..n-1>", checked: "S"|"N" }`,
 * com o item `{ hash, description, checked, index }` em JSON no `label`. O back grava 1 linha
 * de `form_answer_field` por item (`index` = `value`, `value` = `label`) e TROCA a lista inteira
 * a cada gravação. Por isso o kit:
 *  - aceita do agente uma lista simples (textos ou `{description, checked?}`) e monta o formato
 *    da tela;
 *  - mescla com o que o campo já tem (pela descrição normalizada): item existente mantém hash,
 *    `checked` e posição; novo entra no fim; o que não veio fica (só `--replace-checklist` tira);
 *  - aceita como está o valor que já vem no formato da tela ou nas linhas gravadas (o que o
 *    `card read --field-ids` devolve): é a lista completa de quem já a tem.
 */

export type CheckedFlag = "S" | "N";
export type CheckListMode = "merge" | "replace";

/** Teto de itens por gravação e de caracteres por item (erro antes de gravar). */
export const CHECK_LIST_MAX_ITEMS = 50;
export const CHECK_LIST_MAX_TEXT = 500;

/** Item no formato da tela (o que vai no `values` e o back valida). */
export interface ScreenCheckListItem {
  value: string;
  label: string;
  order?: string;
  checked?: string;
}

/** Item como o agente manda. `checked` ausente = mantém o atual (novo = "N"). */
export interface CheckListEntry {
  description: string;
  checked?: CheckedFlag;
}

/** Item lido do campo (o JSON original fica em `record`, para preservar as chaves extras). */
export interface CheckListItem {
  description: string;
  checked: CheckedFlag;
  hash: string | undefined;
  record: Record<string, unknown> | undefined;
}

export type CheckListInput =
  | { kind: "screen"; value: ScreenCheckListItem[] }
  | { kind: "items"; items: CheckListEntry[] };

export interface CheckListStats {
  /** Itens que já estavam no campo e continuam. */
  kept: number;
  /** Itens novos (entram no fim, desmarcados salvo `checked` explícito). */
  added: number;
  /** Itens que saíram (só com --replace-checklist). */
  removed: number;
  /** Itens marcados na lista final. */
  checked: number;
  total: number;
}

export type CheckListOutcome<T> = { ok: true; value: T } | { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
}

/**
 * Linha gravada do item (texto JSON com `description` e a identidade que a tela grava, `hash` ou
 * `index`), o que o `--field-ids` devolve. Sem nenhuma das duas é item escrito por quem manda:
 * entra na mescla, não troca a lista.
 */
function storedLineRecord(item: unknown): Record<string, unknown> | undefined {
  if (typeof item !== "string") return undefined;
  const record = parseJsonRecord(item);
  return record && "description" in record && ("hash" in record || "index" in record) ? record : undefined;
}

/** O item da tela (ou a linha gravada) é legível: a posição é número e o JSON tem a descrição em texto. */
function isReadableScreenItem(item: unknown): boolean {
  if (typeof item === "string") return typeof storedLineRecord(item)?.description === "string";
  const record = item as Record<string, unknown>;
  return /^\d+$/.test(String(record.value).trim()) && typeof parseJsonRecord(record.label as string)?.description === "string";
}

const CHECK_LIST_FORMAT = 'mande a lista de pendências: ["Pendência 1","Pendência 2"] (ou [{"description":"...","checked":true}])';

/**
 * Texto do `--set` → valor: JSON de lista ou de objeto é lido; número e true/false são recusados
 * (não são pendência); JSON quebrado também; o resto é texto (UM item), como veio.
 */
function readText(raw: string): CheckListOutcome<unknown> {
  const text = raw.trim();
  if (/^-?\d+([.,]\d+)?$/.test(text) || text === "true" || text === "false") {
    return { ok: false, error: `${text} não é uma pendência: ${CHECK_LIST_FORMAT}` };
  }
  const looksLikeJson = text.startsWith("{") || /^\[\s*(["{[]|$)/.test(text);
  if (!looksLikeJson && !text.startsWith("[")) return { ok: true, value: raw };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    // "[urgente] Falta nota" é texto; '["A", "B"' e '{description: A}' são JSON quebrado.
    return looksLikeJson ? { ok: false, error: `o JSON está quebrado: ${CHECK_LIST_FORMAT}` } : { ok: true, value: raw };
  }
}

/** Item no formato da tela: `{ value, label }` com `label` em texto. */
function isScreenEntry(item: unknown): boolean {
  const record = asRecord(item);
  return record !== undefined && typeof record.label === "string" && (typeof record.value === "string" || typeof record.value === "number");
}

function parseCheckedFlag(value: unknown): CheckedFlag | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (value === true) return "S";
  if (value === false) return "N";
  if (typeof value === "string") {
    const text = value.trim().toUpperCase();
    if (text === "S") return "S";
    if (text === "N") return "N";
  }
  return null;
}

/**
 * Entrada do agente → lista de itens ou valor da tela (como está). Texto que não é JSON é UM
 * item (pendência tem vírgula; não quebra por `,` nem `;`), e objeto solto com `description`
 * também: os dois entram na mescla. O formato da tela só vale dentro de lista. O que não dá
 * para ler como lista de itens é recusado, nunca gravado como está. Erros dizem o item e o que
 * fazer, em 1 linha.
 */
export function parseCheckListInput(raw: unknown): CheckListOutcome<CheckListInput> {
  let input = raw;
  if (typeof raw === "string") {
    const text = readText(raw);
    if (!text.ok) return text;
    input = text.value;
  }
  let list: unknown[];
  if (Array.isArray(input)) {
    list = input;
  } else if (typeof input === "string") {
    list = [input];
  } else {
    const single = asRecord(input);
    if (typeof single?.description !== "string") return { ok: false, error: CHECK_LIST_FORMAT };
    // Objeto solto: um item novo ou a marcar (mesmo que traga `hash`), nunca a lista inteira.
    list = [{ description: single.description, checked: single.checked }];
  }
  // Texto com o JSON de um item, dentro da lista, é esse item.
  list = list.map((item) => {
    const record = typeof item === "string" && storedLineRecord(item) === undefined ? parseJsonRecord(item) : undefined;
    return typeof record?.description === "string" ? record : item;
  });

  const screenLike = list.map((item) => isScreenEntry(item) || storedLineRecord(item) !== undefined);
  if (list.length > 0 && screenLike.every(Boolean)) {
    if (list.length > CHECK_LIST_MAX_ITEMS) {
      return { ok: false, error: `${list.length} itens: o limite é ${CHECK_LIST_MAX_ITEMS} por gravação` };
    }
    const broken = list.findIndex((item) => !isReadableScreenItem(item));
    if (broken >= 0) {
      return { ok: false, error: `item ${broken + 1} (${preview(JSON.stringify(list[broken]))}) não está no formato da tela: ${CHECK_LIST_FORMAT}` };
    }
    return {
      ok: true,
      value: {
        kind: "screen",
        value: list.map((item, i) => {
          if (typeof item === "string") {
            // Linha gravada: vira o item da tela com o JSON intacto (o back só aceita {value, label}).
            return { value: String(i + 1), label: item, order: String(i), checked: checkedOf(item) ?? "N" };
          }
          const record = item as Record<string, unknown>;
          return {
            ...record,
            value: String(record.value),
            label: record.label as string
          } as ScreenCheckListItem;
        })
      }
    };
  }
  if (screenLike.some(Boolean)) {
    return {
      ok: false,
      error: "a lista mistura itens no formato da tela ({value, label}) com itens novos: mande só textos (ou só o formato da tela)"
    };
  }
  if (list.length > CHECK_LIST_MAX_ITEMS) {
    return { ok: false, error: `${list.length} itens: o limite é ${CHECK_LIST_MAX_ITEMS} por gravação` };
  }

  const items: CheckListEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const position = `item ${i + 1}`;
    let description: string;
    let checked: CheckedFlag | undefined;
    if (typeof item === "string") {
      description = item;
    } else {
      const record = asRecord(item);
      if (!record || typeof record.description !== "string") {
        return {
          ok: false,
          error: `${position} (${JSON.stringify(item)}) não é texto nem {"description": "..."}: mande a pendência como texto`
        };
      }
      description = record.description;
      const flag = parseCheckedFlag(record.checked);
      if (flag === null) {
        return { ok: false, error: `${position} ("${preview(description)}"): checked aceita true/false ou "S"/"N"` };
      }
      checked = flag;
    }
    const text = description.trim();
    if (text === "") return { ok: false, error: `${position} está vazio: tire o item ou escreva a pendência` };
    if (text.length > CHECK_LIST_MAX_TEXT) {
      return {
        ok: false,
        error: `${position} ("${preview(text)}") tem ${text.length} caracteres: o limite é ${CHECK_LIST_MAX_TEXT}, encurte a pendência`
      };
    }
    // Duplicata dentro da entrada: fica a primeira, sem erro.
    const key = normalizeChecklistText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ description: text, ...(checked !== undefined ? { checked } : {}) });
  }
  return { ok: true, value: { kind: "items", items } };
}

/**
 * Itens do valor atual do campo, na ordem recebida. Aceita os 3 formatos: a linha gravada
 * (texto JSON), o item da tela (`{ value, label }`) e o item solto (`{ description, checked }`).
 * Item ilegível ou sem descrição fica de fora (a tela também o descarta).
 */
export function readCheckListItems(value: unknown): CheckListItem[] {
  let list: unknown[] = [];
  if (Array.isArray(value)) {
    list = value;
  } else if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const out: CheckListItem[] = [];
  for (const item of list) {
    const checked = checkedOf(item);
    if (checked === undefined || !hasDescription(item)) continue;
    let record: Record<string, unknown> | undefined;
    if (typeof item === "string") {
      record = parseJsonRecord(item);
    } else {
      const raw = item as Record<string, unknown>;
      record = (typeof raw.label === "string" ? parseJsonRecord(raw.label) : undefined) ?? raw;
    }
    if (!record || typeof record.description !== "string") continue;
    out.push({
      description: record.description,
      checked: checked === "S" ? "S" : "N",
      hash: typeof record.hash === "string" && record.hash !== "" ? record.hash : undefined,
      record
    });
  }
  return out;
}

/**
 * Mescla a entrada com o que o campo tem, pela descrição normalizada (`normalizeChecklistText`:
 * espaços e maiúsculas não contam; acento conta).
 *  - merge: a lista atual fica inteira, na ordem dela; o item que casa só muda o `checked` se a
 *    entrada trouxer `checked`; o novo entra no fim, na ordem da entrada.
 *  - replace: a lista final é a entrada, na ordem dela; o que casa preserva hash e `checked`
 *    (salvo `checked` explícito); o resto sai.
 */
export function mergeCheckList(
  base: CheckListItem[],
  input: CheckListEntry[],
  mode: CheckListMode = "merge"
): { items: CheckListItem[]; stats: CheckListStats } {
  const used = new Set<number>();
  const findBase = (description: string): number => {
    const wanted = normalizeChecklistText(description);
    return base.findIndex((item, index) => !used.has(index) && normalizeChecklistText(item.description) === wanted);
  };
  const fresh = (entry: CheckListEntry): CheckListItem => ({
    description: entry.description,
    checked: entry.checked ?? "N",
    hash: undefined,
    record: undefined
  });

  let items: CheckListItem[];
  let added = 0;
  if (mode === "replace") {
    items = input.map((entry) => {
      const hit = findBase(entry.description);
      if (hit < 0) {
        added += 1;
        return fresh(entry);
      }
      used.add(hit);
      const current = base[hit]!;
      return { ...current, checked: entry.checked ?? current.checked };
    });
  } else {
    items = base.map((item) => ({ ...item }));
    for (const entry of input) {
      const hit = findBase(entry.description);
      if (hit < 0) {
        added += 1;
        items.push(fresh(entry));
        continue;
      }
      used.add(hit);
      if (entry.checked !== undefined) items[hit] = { ...items[hit]!, checked: entry.checked };
    }
  }
  const kept = items.length - added;
  return {
    items,
    stats: {
      kept,
      added,
      removed: base.length - kept,
      checked: items.filter((item) => item.checked === "S").length,
      total: items.length
    }
  };
}

/**
 * Formato da tela (`getValue` do CheckListField): posição 1-based no `value` e no `index`,
 * 0-based no `order`, `checked` repetido fora do JSON. Item existente preserva as chaves do
 * JSON original (só `index` e `checked` mudam); novo ganha hash sha1 de 40 hex.
 */
export function toScreenCheckList(items: CheckListItem[]): ScreenCheckListItem[] {
  return items.map((item, i) => {
    const index = i + 1;
    const json = item.record
      ? { ...item.record, hash: item.hash ?? newChecklistHash(item.description), description: item.description, checked: item.checked, index }
      : { hash: item.hash ?? newChecklistHash(item.description), description: item.description, checked: item.checked, index };
    return { value: String(index), label: JSON.stringify(json), order: String(i), checked: item.checked };
  });
}

/** Leitura para o agente: `[{ description, checked }]` (checked boolean, como os checklists do cartão). */
export function checkListView(value: unknown): Array<{ description: string; checked: boolean }> {
  return readCheckListItems(value).map((item) => ({ description: item.description, checked: item.checked === "S" }));
}

/** Contagens de uma lista que foi gravada como está (formato da tela). */
export function checkListStatsOf(value: unknown): CheckListStats {
  const items = readCheckListItems(value);
  const checked = items.filter((item) => item.checked === "S").length;
  return { kept: items.length, added: 0, removed: 0, checked, total: items.length };
}

/** A regra da gravação, no fim dos erros: o agente corrige na 1ª tentativa. */
export const CHECK_LIST_RULE =
  "sem a flag, os itens enviados são somados aos que o campo já tem; para trocar ou limpar a lista, use --replace-checklist";
export const CHECK_LIST_EMPTY_ERROR = `lista vazia não remove itens: ${CHECK_LIST_RULE}`;

/** Item sem pendência escrita: texto em branco, `null`, ou item/linha gravada com a descrição em branco. */
function isBlankItem(item: unknown): boolean {
  if (item === null) return true;
  if (typeof item === "string" && item.trim() === "") return true;
  if (isScreenEntry(item) || storedLineRecord(item) !== undefined) return isReadableScreenItem(item) && readCheckListItems([item]).length === 0;
  const description = asRecord(item)?.description;
  return typeof description === "string" && description.trim() === "";
}

/**
 * A entrada deixa a lista vazia? Vazio, `null` (também como texto no `--set`), só espaços, `[]`
 * ou lista só de itens em branco.
 */
export function isEmptyCheckListInput(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text === "" || text === "null" || text === '""' || text === "''") return true;
    if (!text.startsWith("[") && !text.startsWith("{")) return false;
    try {
      return isEmptyCheckListInput(JSON.parse(text));
    } catch {
      return false;
    }
  }
  return Array.isArray(raw) ? raw.every(isBlankItem) : asRecord(raw) !== undefined && isBlankItem(raw);
}

/**
 * Valor final do campo a partir da entrada e do valor atual (`base`; undefined = não lido, só
 * codifica). Entrada vazia sem `replace` é erro quando há base (apagaria o que o revisor
 * marcou); com `replace` limpa o campo.
 */
export function encodeCheckListValue(
  raw: unknown,
  options: { base?: unknown; hasBase?: boolean; mode?: CheckListMode } = {}
): CheckListOutcome<{ value: ScreenCheckListItem[]; stats: CheckListStats; asIs: boolean }> {
  const mode = options.mode ?? "merge";
  if (options.hasBase && isEmptyCheckListInput(raw)) {
    if (mode === "merge") return { ok: false, error: CHECK_LIST_EMPTY_ERROR };
    const cleared = mergeCheckList(readCheckListItems(options.base), [], mode);
    return { ok: true, value: { value: [], stats: cleared.stats, asIs: false } };
  }
  const parsed = parseCheckListInput(raw);
  if (!parsed.ok) return options.hasBase && mode === "merge" ? { ok: false, error: `${parsed.error}. Lembre: ${CHECK_LIST_RULE}` } : parsed;
  if (parsed.value.kind === "screen") {
    return { ok: true, value: { value: parsed.value.value, stats: checkListStatsOf(parsed.value.value), asIs: true } };
  }
  const merged = mergeCheckList(readCheckListItems(options.base), parsed.value.items, mode);
  return { ok: true, value: { value: toScreenCheckList(merged.items), stats: merged.stats, asIs: false } };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Pendências: 1 novo, 3 mantidos, 2 marcados" (+ removidos quando houver). */
export function checkListSentence(title: string, stats: CheckListStats): string {
  const parts = [
    plural(stats.added, "novo", "novos"),
    plural(stats.kept, "mantido", "mantidos"),
    ...(stats.removed > 0 ? [plural(stats.removed, "removido", "removidos")] : []),
    plural(stats.checked, "marcado", "marcados")
  ];
  return `${title}: ${parts.join(", ")}`;
}

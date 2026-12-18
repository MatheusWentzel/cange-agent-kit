import type { NormalizedField } from "../schemas/fields.js";

import {
  extractAllowedOptionDescriptors,
  normalizeFieldType,
  isMultipleEmailField,
  validateValueByFieldType,
  type OptionDescriptor
} from "./fieldTypeGuards.js";
import { encodeCheckListValue, type CheckListMode, type CheckListStats } from "./checkListField.js";
import { isEmptyForField, isRequiredOnScreen } from "./requiredFields.js";
import { docTypeOf, hasScreenFormat, screenFormattedValue } from "./screenFormat.js";

export { isHiddenOnForm } from "./requiredFields.js";

/**
 * P4 (05/10, card #1367455): resolvedor ÚNICO de valores de escrita.
 *
 * 27 erros de validação em 13 runs: número como texto (7x, o agente não aprende
 * entre runs), título do campo como chave (4x), hash "não existe" porque o mover
 * filtrava pelo idForm errado (10x), cadastro como texto (2x), obrigatório
 * ausente (4x). Todas as escritas (card create, update-values, move, add-child,
 * register create/update) passam por aqui:
 *
 *  - CHAVE: hash (`name`), id numérico ou TÍTULO do campo (sem maiúscula/acento,
 *    espaços normalizados). Título repetido: vale o formulário de prioridade
 *    menor (ex.: etapa atual antes do inicial); empate = erro com as opções.
 *  - VALOR: número/moeda em texto ("2.500,00", "R$ 2.500,00", "2500.5"), data
 *    "06/10/2026" ou ISO, rótulo de opção, usuário por id/e-mail/nome, cadastro
 *    por id ou rótulo da entrada (busca no cadastro).
 *  - ERRO: tudo de uma vez, numa mensagem curta (`formatValueIssues`).
 */

/** Um formulário em que as chaves podem cair (inicial, etapa atual, destino, cadastro). */
export interface FormScope {
  formId: string;
  /** Rótulo humano: "formulário inicial", "etapa Agendamento", "cadastro Clientes". */
  label: string;
  fields: NormalizedField[];
  /** Menor = preferido quando o mesmo título aparece em mais de um formulário. */
  priority: number;
}

export interface RegisterEntryCandidate {
  id: number;
  title: string;
}

/**
 * N-2: o resultado da busca de entradas com o aviso de que ela foi cortada (`hasMore` ou página
 * cheia). Uma lista solta (formato antigo) com `REGISTER_ENTRY_SEARCH_PAGE` ou mais itens conta
 * como cortada.
 */
export interface RegisterEntrySearch {
  entries: RegisterEntryCandidate[];
  truncated: boolean;
}

/** Tamanho da página da busca de entrada de cadastro do resolvedor. */
export const REGISTER_ENTRY_SEARCH_PAGE = 20;

export interface CompanyUser {
  id: number;
  name?: string;
  email?: string;
  /** `user.type` ("AG" = bot de agente: só pelo nome exato ou pelo id, K-02). */
  userType?: string;
}

/** Consultas sob demanda (só chamadas quando o valor precisa). */
export interface ResolverLookups {
  searchRegisterEntries?: (registerId: string, text: string) => Promise<RegisterEntryCandidate[] | RegisterEntrySearch>;
  listUsers?: () => Promise<CompanyUser[]>;
  /**
   * R4-P1 (revisão 4 do EXTRA-06): os usuários que o campo de usuário da TELA lista para este
   * campo (`ComboBoxUser`: `GET /user/by-flow?form_id` sem o leitor; variation "2" pela
   * empresa). Usuário fora da lista a tela não seleciona e o campo vai vazio. undefined = não
   * deu para ler a lista (o kit não confere).
   */
  screenUsers?: (field: NormalizedField) => Promise<ReadonlySet<number> | undefined>;
  /**
   * v9 (C1): quem conversa com o agente (RUNNER_SPEAKER_USER_ID), para o valor `eu` num campo
   * de usuário. undefined = fora de conversa (o `eu` vira erro de uso). Sem a função, `eu` é
   * um nome como outro qualquer.
   */
  speakerUserId?: () => number | undefined;
  /**
   * I1 (review do Alex, onda 1): campo de anexo recebe ids de anexo. Só na criação de cartão e
   * no cadastro, que conferem os ids depois (`checkAttachmentValues`). Sem a opção (update-values
   * e move de cartão), o campo de anexo é recusado e o erro aponta para o `attachment link-field`.
   */
  acceptAttachmentIds?: boolean;
  /**
   * Card 1608269: o valor ATUAL do campo checklist (CHECK_LIST_FIELD) no formulário, para mesclar
   * a entrada com o que o campo já tem (o back troca a lista inteira; sem a mescla, regravar
   * desmarcaria o que o revisor marcou). Chamada só quando o comando tem campo checklist, logo
   * antes de gravar. Sem a função (ex.: `card create`), o kit só monta o formato da tela.
   */
  currentCheckList?: (field: NormalizedField, form: FormScope) => Promise<unknown>;
  /** `merge` (padrão): o que não veio fica. `replace` (--replace-checklist): a lista final é a entrada. */
  checkListMode?: CheckListMode;
  /** Contagens da mescla de cada campo checklist (vão no envelope e no summary). */
  onCheckList?: (field: NormalizedField, form: FormScope, stats: CheckListStats) => void;
}

/** Erro de `eu` fora de conversa (rotina, automação ou terminal). */
export const SPEAKER_OUTSIDE_CHAT_MESSAGE =
  '"eu" só vale numa conversa: informe o nome, o e-mail ou o id da pessoa.';

/** Tipos que a tela monta com o `ComboBoxUser` (a lista do campo vale para eles). */
export const SCREEN_USER_TYPES = new Set(["COMBO_BOX_USER_FIELD", "REQUESTER_FIELD"]);

export type ValueIssueKind =
  | "unknown_field"
  | "ambiguous_field"
  | "out_of_scope"
  | "invalid_value"
  | "missing_required"
  /** O mover não pode seguir como veio (etapa de origem errada, campo que ficaria vazio). */
  | "move_conflict"
  /** Como resolver (não bloqueia sozinho): sai no fim da mensagem, só quando há bloqueio. */
  | "hint";

export interface ValueIssue {
  kind: ValueIssueKind;
  /** Frase curta, pronta para a mensagem. */
  text: string;
  /** Formulário do problema (agrupa os obrigatórios ausentes numa linha). */
  formLabel?: string;
  /** Campo em "Título (tipo)", para a linha de obrigatórios. */
  fieldLabel?: string;
  blocking: boolean;
}

export interface ResolvedValue {
  /** Chave como veio (título, id ou hash). */
  key: string;
  field: NormalizedField;
  form: FormScope;
  value: unknown;
  /**
   * v9 (h): valor como veio, quando a máscara da tela o mudou (telefone e documento). O
   * `value` já é o que a tela grava (o que o back aceita e o que a aprovação prende).
   */
  formattedFrom?: string;
}

export interface ResolveResult {
  resolved: ResolvedValue[];
  issues: ValueIssue[];
  /** Chaves técnicas desconhecidas mantidas como vieram (payload por arquivo sem validação). */
  passthrough: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** Minúsculas, sem acento, espaços normalizados, sem `*`/`:` no fim (rótulo de tela). */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s*:]+$/, "")
    .trim();
}

// ---------------------------------------------------------------------------
// Busca por nome (K-02)
// ---------------------------------------------------------------------------

/**
 * K-02 (code review do Alex, lote v9): a busca por TRECHO gravava a pessoa, a etiqueta ou a
 * entrada errada (`--responsible "Ana"` casava com "Luciana Souza" e podia casar com o bot de
 * um agente, que aciona outro agente). Régua única:
 *
 *  - aceita só a igualdade (sem acento e sem caixa) ou o início de palavra (`word`) ou do
 *    título inteiro (`prefix`, entrada de cadastro);
 *  - igualdade vence; mais de um candidato = `ambiguous`;
 *  - trecho no meio da palavra = `partial` (os candidatos saem no erro, nada é escolhido);
 *  - `exactOnly` (bot de agente) só é escolhido pela igualdade.
 */
export type NamePick<T> =
  | { ok: true; item: T }
  | { ok: false; reason: "none" | "ambiguous" | "partial"; candidates: T[] };

function startsAtWord(name: string, wanted: string): boolean {
  let index = name.indexOf(wanted);
  while (index >= 0) {
    if (index === 0 || !/[\p{L}\p{N}]/u.test(name[index - 1]!)) return true;
    index = name.indexOf(wanted, index + 1);
  }
  return false;
}

export function pickByName<T>(
  text: string,
  items: readonly T[],
  nameOf: (item: T) => string | undefined,
  options: { mode?: "word" | "prefix"; exactOnly?: (item: T) => boolean } = {}
): NamePick<T> {
  const wanted = normalizeText(text);
  if (wanted === "") return { ok: false, reason: "none", candidates: [] };
  const named = items
    .map((item) => ({ item, name: normalizeText(nameOf(item) ?? "") }))
    .filter((entry) => entry.name !== "");
  const exact = named.filter((entry) => entry.name === wanted).map((entry) => entry.item);
  if (exact.length === 1) return { ok: true, item: exact[0]! };
  if (exact.length > 1) return { ok: false, reason: "ambiguous", candidates: exact };
  const starts = named.filter((entry) =>
    options.mode === "prefix" ? entry.name.startsWith(wanted) : startsAtWord(entry.name, wanted)
  );
  const eligible = starts.filter((entry) => !options.exactOnly?.(entry.item)).map((entry) => entry.item);
  if (eligible.length === 1) return { ok: true, item: eligible[0]! };
  if (eligible.length > 1) return { ok: false, reason: "ambiguous", candidates: eligible };
  const partial = named.filter((entry) => entry.name.includes(wanted)).map((entry) => entry.item);
  return partial.length > 0 ? { ok: false, reason: "partial", candidates: partial } : { ok: false, reason: "none", candidates: [] };
}

/** Tipo de usuário do bot de um agente (`user.type`): só é escolhido pelo nome exato. */
export const AGENT_USER_TYPE = "AG";

export function isAgentUser(user: { userType?: string }): boolean {
  return user.userType === AGENT_USER_TYPE;
}

/** "Ana Souza (id 7, ana@acme.com)" para as listas de candidatos. */
export function describeUser(user: { id: number; name?: string; email?: string; userType?: string }): string {
  const extra = [user.email, isAgentUser(user) ? "bot de agente: só pelo nome exato ou id" : undefined].filter(Boolean);
  return `${user.name ?? "?"} (id ${user.id}${extra.length > 0 ? `, ${extra.join(", ")}` : ""})`;
}

/**
 * Chave que NÃO é hash nem id: tem espaço, acento ou começa com maiúscula.
 * Chave técnica desconhecida (hash) pode seguir como veio no payload sem
 * `--validate-fields`; título desconhecido é sempre erro.
 */
export function looksLikeTitleKey(key: string): boolean {
  return /\s/.test(key) || /[^\x00-\x7F]/.test(key) || /^[A-Z]/.test(key);
}

// ---------------------------------------------------------------------------
// Número
// ---------------------------------------------------------------------------

export type ParseOutcome<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * "2500", "2500.5", "2.500,00", "R$ 2.500,00", "1,234.56", "-3,5".
 * Ambíguo ("2.500" ou "1,500": milhar ou decimal?) = erro pedindo a forma sem dúvida.
 */
export function parseLocaleNumber(raw: string): ParseOutcome<number> {
  let text = raw.trim().replace(/^r\$\s*/i, "").replace(/^\$\s*/, "").replace(/\s+/g, "");
  let sign = 1;
  if (text.startsWith("-")) {
    sign = -1;
    text = text.slice(1);
  } else if (text.startsWith("+")) {
    text = text.slice(1);
  }
  text = text.replace(/^r\$/i, "");

  if (!/^[0-9][0-9.,]*$/.test(text) || /[.,]$/.test(text)) {
    return { ok: false, error: `"${raw}" não é número` };
  }

  const dots = (text.match(/\./g) ?? []).length;
  const commas = (text.match(/,/g) ?? []).length;

  const groupsOk = (intPart: string, sep: string): boolean => {
    const groups = intPart.split(sep);
    return /^\d{1,3}$/.test(groups[0] ?? "") && groups.slice(1).every((group) => /^\d{3}$/.test(group));
  };

  let normalized: string;
  if (dots > 0 && commas > 0) {
    const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
    const decimalSep = text[last]!;
    const thousandsSep = decimalSep === "." ? "," : ".";
    const intPart = text.slice(0, last);
    const fraction = text.slice(last + 1);
    if (intPart.includes(decimalSep) || !groupsOk(intPart, thousandsSep) || !/^\d+$/.test(fraction)) {
      return { ok: false, error: `"${raw}" não é número` };
    }
    normalized = `${intPart.split(thousandsSep).join("")}.${fraction}`;
  } else if (dots + commas === 1) {
    const sep = dots === 1 ? "." : ",";
    const [intPart = "", fraction = ""] = text.split(sep);
    if (fraction.length === 3 && intPart !== "0") {
      return {
        ok: false,
        error: `"${raw}" é ambíguo (milhar ou decimal?): escreva ${intPart}${fraction} ou ${intPart}${sep === "." ? "," : "."}${fraction}`
      };
    }
    normalized = `${intPart}.${fraction}`;
  } else if (dots + commas > 1) {
    const sep = dots > 0 ? "." : ",";
    if (!groupsOk(text, sep)) {
      return { ok: false, error: `"${raw}" não é número` };
    }
    normalized = text.split(sep).join("");
  } else {
    normalized = text;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value)) {
    return { ok: false, error: `"${raw}" não é número` };
  }
  return { ok: true, value: sign * value };
}

/**
 * K4: número LIDO do banco (`value` de campo número/moeda/fórmula), não digitado por
 * gente. Espelha o `parseNumber` do back (CardFieldSnapshotService), o mesmo que
 * alimenta o `value_number` que o agregador do V2 soma. Assim a soma do V1 bate com a
 * do V2: separador sozinho é decimal ("1.500" = 1,5; "12,345" = 12,345); com os dois,
 * o último é o decimal ("1.234,56", "1,234.56"). Nunca "ambíguo": o banco tem um
 * formato só. Para entrada do usuário use `parseLocaleNumber`.
 */
export function parseStoredNumber(raw: string | number): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  let cleaned = raw.replace(/[R$\s]/g, "");
  if (cleaned === "") return undefined;
  const isPercent = /\d%$/.test(cleaned);
  if (isPercent) cleaned = cleaned.slice(0, -1);
  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  if (hasComma && hasDot) {
    cleaned =
      cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (hasComma) {
    cleaned = cleaned.replace(/,/g, ".");
  }
  // Texto que não é número inteiro (ex.: "abc", "12abc") fica de fora, ao contrário
  // do parseFloat do back, que aceitaria o prefixo: aqui ele vira `ignored` na soma.
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(cleaned)) return undefined;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return undefined;
  return isPercent ? value / 100 : value;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/**
 * "06/10/2026", "06/10/2026 14:30", "2026-10-06", "2026-10-06T14:30", ISO com fuso.
 * Sai no formato que os campos de data gravam (ISO 8601 em UTC, como o
 * `toISOString` da tela). Data sem fuso é hora LOCAL (o runner roda em
 * America/Sao_Paulo), igual à tela.
 */
export function parseFlexibleDate(raw: string): ParseOutcome<string> {
  const text = raw.trim();
  const invalid: ParseOutcome<string> = {
    ok: false,
    error: `"${raw}" não é data (use dd/mm/aaaa, dd/mm/aaaa hh:mm ou aaaa-mm-dd)`
  };

  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (br) {
    const [, d, m, y, hh, mi, ss] = br;
    return localDate(Number(y), Number(m), Number(d), Number(hh ?? 0), Number(mi ?? 0), Number(ss ?? 0)) ?? invalid;
  }

  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (isoDateOnly) {
    const [, y, m, d] = isoDateOnly;
    return localDate(Number(y), Number(m), Number(d), 0, 0, 0) ?? invalid;
  }

  const isoLocal = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(text);
  if (isoLocal) {
    const [, y, m, d, hh, mi, ss] = isoLocal;
    return localDate(Number(y), Number(m), Number(d), Number(hh), Number(mi), Number(ss ?? 0)) ?? invalid;
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? invalid : { ok: true, value: date.toISOString() };
  }

  return invalid;
}

function localDate(y: number, m: number, d: number, hh: number, mi: number, ss: number): ParseOutcome<string> | undefined {
  const date = new Date(y, m - 1, d, hh, mi, ss);
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d ||
    hh > 23 ||
    mi > 59 ||
    ss > 59
  ) {
    return undefined;
  }
  return { ok: true, value: date.toISOString() };
}

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

const NUMBER_TYPES = new Set(["NUMBER_FIELD", "NUMERIC_FIELD", "CURRENCY_FIELD", "MONEY_FIELD"]);
const MONEY_TYPES = new Set(["CURRENCY_FIELD", "MONEY_FIELD"]);
const DATE_TYPES = new Set(["DATE_PICKER_FIELD", "DUE_DATE_FIELD", "DATE_FIELD"]);
const SINGLE_OPTION_TYPES = new Set(["COMBO_BOX_FIELD", "RADIO_BOX_FIELD"]);
const MULTI_OPTION_TYPES = new Set(["CHECK_BOX_FIELD", "CHECKBOX_FIELD"]);
const USER_TYPES = new Set(["COMBO_BOX_USER_FIELD", "USER_FIELD", "REQUESTER_FIELD"]);
const REGISTER_TYPES = new Set(["COMBO_BOX_REGISTER_FIELD", "REGISTER_FIELD"]);
const FLOW_LINK_TYPES = new Set(["COMBO_BOX_FLOW_FIELD", "FLOW_FIELD"]);
const BOOLEAN_TYPES = new Set(["SWITCH_FIELD", "TOGGLE_FIELD"]);
const TEXT_TYPES = new Set([
  "TEXT_SHORT_FIELD",
  "TEXT_LONG_FIELD",
  "RICH_TEXT_FIELD",
  "INPUT_RICH_TEXT_FIELD",
  "HTML_FIELD",
  "PHONE_FIELD",
  "PHONE_NUMBER_FIELD",
  "DOC_FIELD",
  "DOCUMENT_FIELD",
  "DOCUMENTS_FIELD",
  "LINK_FIELD",
  "URL_FIELD",
  "MAIL_FIELD",
  "EMAIL_FIELD",
  "DYNAMIC_TEXT_FIELD"
]);

function optionsOf(field: NormalizedField): OptionDescriptor[] {
  return extractAllowedOptionDescriptors(field.options);
}

function optionLabels(field: NormalizedField): string {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const option of optionsOf(field)) {
    const label = option.label ?? String(option.value);
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels.slice(0, 12).join(" | ") + (labels.length > 12 ? " | ..." : "");
}

/** O que basta de um campo para saber se ele é percentual. */
export type PercentFieldLike = { type: string; variation?: string; raw?: Record<string, unknown> };

export function isPercentField(field: PercentFieldLike): boolean {
  const variation = field.variation ?? (typeof field.raw?.variation === "string" ? field.raw.variation : undefined);
  return normalizeFieldType(field.type) === "NUMBER_FIELD" && variation === "2";
}

/** Tipo esperado em linguagem de gente, para as mensagens ("moeda", "Sim | Não"). */
export function describeExpected(field: NormalizedField): string {
  const type = normalizeFieldType(field.type);
  if (MONEY_TYPES.has(type)) return "moeda";
  if (isPercentField(field)) return "percentual, ex.: 90%";
  if (NUMBER_TYPES.has(type)) return "número";
  if (DATE_TYPES.has(type)) return "data";
  if (SINGLE_OPTION_TYPES.has(type)) return optionLabels(field) || "opção";
  if (MULTI_OPTION_TYPES.has(type)) return `lista de: ${optionLabels(field) || "opções"}`;
  if (USER_TYPES.has(type)) return "usuário: id, e-mail ou nome";
  if (REGISTER_TYPES.has(type)) return "cadastro: id ou nome da entrada";
  if (FLOW_LINK_TYPES.has(type)) return "cartão: id";
  if (BOOLEAN_TYPES.has(type)) return "sim ou não";
  if (type === "CHECK_LIST_FIELD") return 'checklist: lista de pendências ["Item 1","Item 2"]';
  if (type === "MAIL_FIELD" || type === "EMAIL_FIELD") {
    // Card 1634130: o E-mail múltiplo (variation 2) recebe a lista; o comum, um só.
    return isMultipleEmailField(type, field.variation ?? field.raw?.variation)
      ? 'e-mails separados por ";"'
      : "e-mail";
  }
  if (type === "DOC_FIELD") {
    // R4-P2: o tipo do documento pela variation (a tela recusa CNPJ em campo de CPF).
    const doc = docTypeOf(field.variation ?? field.raw?.variation);
    return doc === 1 ? "CPF" : doc === 2 ? "CNPJ" : "CPF ou CNPJ";
  }
  if (type === "PHONE_FIELD") return "telefone com DDD";
  if (TEXT_TYPES.has(type)) return "texto";
  return type.replace(/_FIELD$/, "").toLowerCase();
}

/** "da etapa X" / "do formulário inicial" / "do cadastro 175". */
export function withArticle(label: string, kind: "de" | "para"): string {
  const feminine = /^etapa\b/i.test(label);
  if (kind === "de") return `${feminine ? "da" : "do"} ${label}`;
  return `${feminine ? "a" : "o"} ${label}`;
}

function fieldLabel(field: NormalizedField): string {
  return field.title ?? field.name;
}

function isEmptyValue(value: unknown): boolean {
  return value === null || (typeof value === "string" && value.trim().length === 0);
}

/** Texto do --set que é lista JSON (`[1,2]`, `["A","B"]`). */
function parseJsonArray(text: string): unknown[] | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function toIdNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^#?\d+$/.test(value.trim())) {
    const n = Number(value.trim().replace(/^#/, ""));
    return n > 0 ? n : undefined;
  }
  return undefined;
}

type Coerced = { ok: true; value: unknown } | { ok: false; error: string };

function matchOption(field: NormalizedField, raw: unknown): ParseOutcome<string | number> {
  const options = optionsOf(field);
  if (options.length === 0) {
    return typeof raw === "string" || typeof raw === "number"
      ? { ok: true, value: raw }
      : { ok: false, error: "valor de opção inválido" };
  }
  if (typeof raw !== "string" && typeof raw !== "number") {
    return { ok: false, error: `use uma das opções: ${optionLabels(field)}` };
  }
  const text = String(raw);
  const exact = options.find((option) => String(option.value) === text);
  if (exact) return { ok: true, value: exact.value };
  const wanted = normalizeText(text);
  const byLabel = options.find((option) => option.label !== undefined && normalizeText(option.label) === wanted);
  if (byLabel) return { ok: true, value: byLabel.value };
  const byValue = options.find((option) => normalizeText(String(option.value)) === wanted);
  if (byValue) return { ok: true, value: byValue.value };
  return { ok: false, error: `"${text}" não é opção (${optionLabels(field)})` };
}

function splitList(text: string): string[] {
  const separator = text.includes(";") ? ";" : ",";
  return text
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function resolveUser(raw: unknown, lookups: ResolverLookups | undefined, fieldTitle?: string): Promise<Coerced> {
  const id = toIdNumber(raw);
  if (id !== undefined) return { ok: true, value: id };
  if (typeof raw !== "string") return { ok: false, error: "use o id, o e-mail ou o nome do usuário" };
  const text = raw.trim();
  // v9 (C1): `eu` = quem conversa com o agente (o id vem do ambiente do processo).
  if (lookups?.speakerUserId && text.replace(/^@/, "").toLowerCase() === "eu") {
    const speaker = lookups.speakerUserId();
    return speaker !== undefined ? { ok: true, value: speaker } : { ok: false, error: SPEAKER_OUTSIDE_CHAT_MESSAGE };
  }
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);

  let users: CompanyUser[] | undefined;
  try {
    users = lookups?.listUsers ? await lookups.listUsers() : undefined;
  } catch {
    users = undefined;
  }
  if (!users) {
    // Sem a lista, o e-mail segue como texto: o back resolve e-mail → usuário.
    return isEmail
      ? { ok: true, value: text }
      : { ok: false, error: `não deu para buscar o usuário "${text}": use o id ou o e-mail` };
  }

  if (isEmail) {
    const hit = users.find((user) => user.email?.toLowerCase() === text.toLowerCase());
    return hit ? { ok: true, value: hit.id } : { ok: false, error: `nenhum usuário com o e-mail ${text}` };
  }

  // K-02: nome exato ou início de palavra; trecho no meio, mais de um candidato ou bot de agente
  // sem o nome exato = erro com os candidatos e o valor pronto (nunca grava o errado).
  const pick = pickByName(text, users, (user) => user.name, { exactOnly: isAgentUser });
  if (pick.ok) return { ok: true, value: pick.item.id };
  if (pick.reason === "none") return { ok: false, error: `nenhum usuário chamado "${text}"` };
  const candidates = pick.candidates.map((user) => ({ id: user.id, label: describeUser(user) }));
  return { ok: false, error: candidatesError(text, pick, "usuário", candidates, fieldTitle) };
}

/** "Ana" casa com 2 usuários: A (id 7), B (id 8). Use o id: --set "Campo=7" */
function candidatesError(
  text: string,
  pick: { reason: "none" | "ambiguous" | "partial" },
  what: string,
  candidates: Array<{ id: number; label: string }>,
  fieldTitle: string | undefined
): string {
  const head =
    pick.reason === "ambiguous"
      ? `"${text}" casa com ${candidates.length} ${what === "usuário" ? (candidates.length === 1 ? "usuário" : "usuários") : candidates.length === 1 ? "entrada" : "entradas"}`
      : `"${text}" não é o nome exato nem o início de ${what === "usuário" ? "um nome" : "um título"}; ${what === "usuário" ? "parecidos" : "parecidas"}`;
  const list = candidates.slice(0, 8).map((candidate) => candidate.label).join(", ") + (candidates.length > 8 ? ", ..." : "");
  const first = candidates[0];
  const ready = !fieldTitle || !first
    ? " Use o id"
    : candidates.length === 1
      ? ` Se for essa, use o id: --set "${fieldTitle}=${first.id}"`
      : ` Use o id da certa (ex.: --set "${fieldTitle}=${first.id}")`;
  return `${head}: ${list}.${ready}`;
}

async function resolveRegisterEntry(
  field: NormalizedField,
  label: string,
  lookups: ResolverLookups | undefined
): Promise<ParseOutcome<number>> {
  const registerId = field.raw?.register_id ?? field.raw?.registerId;
  if (registerId === undefined || registerId === null || !lookups?.searchRegisterEntries) {
    return { ok: false, error: `use o id da entrada (cange register entries --search "${label}")` };
  }
  let entries: RegisterEntryCandidate[];
  let truncated: boolean;
  try {
    const found = await lookups.searchRegisterEntries(String(registerId), label);
    entries = Array.isArray(found) ? found : found.entries;
    truncated = Array.isArray(found) ? found.length >= REGISTER_ENTRY_SEARCH_PAGE : found.truncated;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `não deu para buscar "${label}" no cadastro ${registerId} (${message})` };
  }
  // K-02: só o título exato ou o prefixo do título. Com 1 resultado da busca que não bate,
  // antes gravava mesmo assim; agora é erro com o candidato e o id pronto.
  const pick = pickByName(label, entries, (entry) => entry.title, { mode: "prefix" });
  // N-2: com a busca cortada (`hasMore` ou página cheia), o prefixo não decide: a entrada que só
  // começa pelo texto pode ter irmãs fora da página. Só o título exato resolve; o resto é ambíguo.
  if (pick.ok && (!truncated || normalizeText(pick.item.title) === normalizeText(label))) {
    return { ok: true, value: pick.item.id };
  }
  if (!pick.ok && pick.reason === "none" && entries.length === 0) {
    return { ok: false, error: `nenhuma entrada "${label}" no cadastro ${registerId}` };
  }
  const prefixed = pick.ok ? [pick.item] : pick.reason === "none" ? entries : pick.candidates;
  const reason = pick.ok || pick.reason === "ambiguous" ? "ambiguous" : "partial";
  const message = candidatesError(
    label,
    { reason },
    "entrada",
    prefixed.map((entry) => ({ id: entry.id, label: `${entry.title} (id ${entry.id})` })),
    field.title
  );
  return {
    ok: false,
    error: truncated
      ? `${message} A busca no cadastro ${registerId} trouxe só as primeiras ${entries.length} entradas e há mais: só o título exato ou o id escolhem (cange register entries --register-id ${registerId} --search "${label}").`
      : message
  };
}

/**
 * I1: ids de anexo para o campo de anexo (`7001`, `"7001, 7002"`, `"#7001"`, `[7001]`,
 * `"[7001]"`), sem repetir. Os ids saem do `cange attachment upload` (ou do cadastro).
 */
function parseAttachmentIdList(raw: unknown): Coerced {
  let items: unknown[];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === "string") {
    items = parseJsonArray(raw) ?? raw.split(",");
  } else {
    items = [raw];
  }
  const ids: number[] = [];
  for (const item of items) {
    const text = typeof item === "number" ? String(item) : typeof item === "string" ? item.trim().replace(/^#/, "") : "";
    if (text === "" && typeof item === "string") continue;
    if (!/^\d+$/.test(text) || Number(text) <= 0) {
      return {
        ok: false,
        error:
          `campo de anexo recebe o número do anexo (veio ${JSON.stringify(item)}): suba o arquivo com ` +
          "`cange attachment upload --file <arquivo>` e use o attachmentId que ele devolve"
      };
    }
    const id = Number(text);
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) return { ok: false, error: "informe o número do anexo (o attachmentId do `cange attachment upload`)" };
  return { ok: true, value: ids };
}

/** Converte o valor para o formato que o campo grava. Não lança. */
export async function coerceFieldValue(
  field: NormalizedField,
  raw: unknown,
  lookups?: ResolverLookups,
  form?: FormScope
): Promise<Coerced> {
  const type = normalizeFieldType(field.type);
  // Vazio num checklist de cartão que já existe apagaria a lista (com o que o revisor marcou):
  // segue para o ramo do checklist, que só limpa com --replace-checklist.
  const hasBase = type === "CHECK_LIST_FIELD" && lookups?.currentCheckList !== undefined && form !== undefined;
  if (isEmptyValue(raw) && !hasBase) return { ok: true, value: raw };

  // Card 1608269: campo checklist do formulário. Lista de textos ou de {description, checked?}
  // vira o formato da tela, mesclada com o que o campo já tem (pela descrição); o formato da
  // tela (ou as linhas gravadas) passa como está.
  if (type === "CHECK_LIST_FIELD") {
    const mode = lookups?.checkListMode ?? "merge";
    let base: unknown;
    if (hasBase) {
      try {
        base = await lookups!.currentCheckList!(field, form!);
      } catch (error) {
        return {
          ok: false,
          error: `não deu para ler a lista atual do campo antes de gravar (${error instanceof Error ? error.message : String(error)}); nada foi gravado`
        };
      }
    }
    const encoded = encodeCheckListValue(raw, { base, hasBase, mode });
    if (!encoded.ok) return encoded;
    if (form && lookups?.onCheckList) lookups.onCheckList(field, form, encoded.value.stats);
    return { ok: true, value: encoded.value.value };
  }

  // C2 (onda 1): o campo de anexo guarda a LISTA de arquivos e o `PUT /form/answer` troca
  // a lista inteira (um `--set` apagava os arquivos que já estavam lá). Arquivo em campo
  // tem comando próprio, que soma à lista e passa pela permissão de Anexos.
  // Lista vazia (limpar o campo) segue como antes.
  if (type === "INPUT_ATTACH_FIELD" && !(Array.isArray(raw) && raw.length === 0)) {
    if (lookups?.acceptAttachmentIds) return parseAttachmentIdList(raw);
    return {
      ok: false,
      error:
        "campo de anexo não é gravado por --set: suba o arquivo com `cange attachment upload --file <arquivo>` " +
        'e ponha no campo com `cange attachment link-field --card-id <id> --field "<campo>" --attachment-id <id>`'
    };
  }

  if (NUMBER_TYPES.has(type)) {
    if (typeof raw === "number") return { ok: true, value: raw };
    if (typeof raw !== "string") return { ok: false, error: "não é número" };
    const percent = isPercentField(field) && raw.trim().endsWith("%");
    const parsed = parseLocaleNumber(percent ? raw.trim().slice(0, -1) : raw);
    if (!parsed.ok) return parsed;
    return { ok: true, value: percent ? Number((parsed.value / 100).toPrecision(12)) : parsed.value };
  }

  if (DATE_TYPES.has(type)) {
    if (typeof raw !== "string") return { ok: false, error: "data em texto (dd/mm/aaaa ou aaaa-mm-dd)" };
    return parseFlexibleDate(raw);
  }

  if (SINGLE_OPTION_TYPES.has(type)) {
    return matchOption(field, raw);
  }

  if (MULTI_OPTION_TYPES.has(type)) {
    let items: unknown[];
    if (Array.isArray(raw)) {
      items = raw;
    } else if (typeof raw === "string") {
      const asJson = parseJsonArray(raw);
      if (asJson) {
        items = asJson;
      } else {
        const whole = matchOption(field, raw);
        items = whole.ok ? [raw] : splitList(raw);
      }
    } else {
      items = [raw];
    }
    const values: string[] = [];
    for (const item of items) {
      const hit = matchOption(field, item);
      if (!hit.ok) return hit;
      values.push(String(hit.value));
    }
    return { ok: true, value: values };
  }

  if (USER_TYPES.has(type)) {
    const user = await resolveUser(raw, lookups, field.title);
    if (!user.ok || typeof user.value !== "number" || !SCREEN_USER_TYPES.has(type) || !lookups?.screenUsers) return user;
    // R4-P1: o id precisa estar na lista que a tela mostra para o campo (como o --set de quem usa a tela).
    let allowed: ReadonlySet<number> | undefined;
    try {
      allowed = await lookups.screenUsers(field);
    } catch {
      allowed = undefined;
    }
    if (allowed && !allowed.has(user.value)) {
      return {
        ok: false,
        error:
          `o usuário ${user.value} não aparece neste campo na tela (bloqueado, leitor do fluxo ou fora do fluxo privado): ` +
          "escolha outro usuário"
      };
    }
    return user;
  }

  if (REGISTER_TYPES.has(type) || FLOW_LINK_TYPES.has(type)) {
    let items: unknown[];
    if (Array.isArray(raw)) {
      items = raw;
    } else if (typeof raw === "string") {
      const asJson = parseJsonArray(raw);
      const list = asJson ?? splitList(raw);
      items = list.every((item) => toIdNumber(item) !== undefined) ? list : asJson ?? (raw.includes(";") ? splitList(raw) : [raw]);
    } else {
      items = [raw];
    }
    const ids: number[] = [];
    for (const item of items) {
      const id = toIdNumber(item);
      if (id !== undefined) {
        ids.push(id);
        continue;
      }
      if (FLOW_LINK_TYPES.has(type) || typeof item !== "string") {
        return { ok: false, error: `"${String(item)}" não é id de cartão` };
      }
      const entry = await resolveRegisterEntry(field, item, lookups);
      if (!entry.ok) return entry;
      ids.push(entry.value);
    }
    return { ok: true, value: Array.from(new Set(ids)) };
  }

  if (BOOLEAN_TYPES.has(type)) {
    if (typeof raw === "boolean") return { ok: true, value: raw };
    const text = normalizeText(String(raw));
    if (["sim", "s", "true", "1", "yes", "y", "ligado", "on"].includes(text)) return { ok: true, value: true };
    if (["nao", "n", "false", "0", "no", "desligado", "off"].includes(text)) return { ok: true, value: false };
    return { ok: false, error: `"${String(raw)}" não é sim/não` };
  }

  if (TEXT_TYPES.has(type) && (typeof raw === "number" || typeof raw === "boolean")) {
    return { ok: true, value: String(raw) };
  }

  return { ok: true, value: raw };
}

// ---------------------------------------------------------------------------
// Chaves
// ---------------------------------------------------------------------------

interface FieldHit {
  field: NormalizedField;
  form: FormScope;
}

function findCandidates(key: string, forms: FormScope[]): FieldHit[] {
  const hits: FieldHit[] = [];
  const plain = key.trim();
  for (const form of forms) {
    for (const field of form.fields) {
      if (field.name === plain) hits.push({ field, form });
    }
  }
  if (hits.length > 0) return hits;

  if (/^#?\d+$/.test(plain)) {
    const id = plain.replace(/^#/, "");
    for (const form of forms) {
      for (const field of form.fields) {
        if (field.id !== undefined && String(field.id) === id) hits.push({ field, form });
      }
    }
    if (hits.length > 0) return hits;
  }

  const wanted = normalizeText(plain);
  if (wanted.length === 0) return hits;
  for (const form of forms) {
    for (const field of form.fields) {
      if (field.title && normalizeText(field.title) === wanted) hits.push({ field, form });
    }
  }
  return hits;
}

/**
 * C4 (card #1367459): a MESMA resolução de chave das escritas (hash, id, título sem
 * maiúscula/acento), para leitura (`card read --fields`) e agregação (`cards count/sum`).
 * Devolve todos os campos que casam (sem prioridade): na leitura, título repetido em
 * duas etapas traz os dois; quem precisa de um só decide com a lista.
 */
export function matchFieldsByKey(key: string, fields: NormalizedField[]): NormalizedField[] {
  const form: FormScope = { formId: "*", label: "fluxo", fields, priority: 0 };
  const seen = new Set<string>();
  const out: NormalizedField[] = [];
  for (const hit of findCandidates(key, [form])) {
    const id = String(hit.field.id ?? hit.field.name);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(hit.field);
  }
  return out;
}

/** Títulos para a mensagem de "campo não existe" (até 15, sem repetir). */
export function listFieldTitles(fields: NormalizedField[]): string {
  return listTitles([{ formId: "*", label: "fluxo", fields, priority: 0 }]);
}

function pickByPriority(hits: FieldHit[]): FieldHit[] {
  // O mesmo campo (mesmo hash) visto por dois escopos conta uma vez só.
  const unique = new Map<string, FieldHit>();
  for (const hit of hits) {
    const existing = unique.get(hit.field.name);
    if (!existing || hit.form.priority < existing.form.priority) unique.set(hit.field.name, hit);
  }
  const list = Array.from(unique.values());
  if (list.length <= 1) return list;
  const best = Math.min(...list.map((hit) => hit.form.priority));
  return list.filter((hit) => hit.form.priority === best);
}

function listTitles(forms: FormScope[]): string {
  const titles = forms.flatMap((form) => form.fields.map((field) => fieldLabel(field)));
  const unique = Array.from(new Set(titles));
  return unique.slice(0, 15).join(", ") + (unique.length > 15 ? ", ..." : "");
}

/**
 * Resolve chaves e valores contra os formulários do escopo. `outOfScope` são
 * formulários do mesmo fluxo em que o campo existe mas NÃO pode ser gravado por
 * este comando: a mensagem diz de qual etapa ele é.
 */
export async function resolveFieldValues(input: {
  values: Record<string, unknown>;
  forms: FormScope[];
  outOfScope?: FormScope[];
  lookups?: ResolverLookups;
  /**
   * Payload por arquivo sem --validate-fields: chave técnica (hash) que não está
   * na estrutura segue como veio e o servidor decide, como antes do P4. Título
   * e id desconhecidos continuam sendo erro.
   */
  passthroughUnknown?: boolean;
}): Promise<ResolveResult> {
  const resolved: ResolvedValue[] = [];
  const issues: ValueIssue[] = [];
  const passthrough: Record<string, unknown> = {};
  const seenFields = new Map<string, string>();

  for (const [key, raw] of Object.entries(input.values)) {
    const hits = pickByPriority(findCandidates(key, input.forms));

    if (hits.length === 0) {
      if (input.passthroughUnknown && !looksLikeTitleKey(key) && !/^#?\d+$/.test(key.trim())) {
        passthrough[key] = raw;
        continue;
      }
      const elsewhere = input.outOfScope ? pickByPriority(findCandidates(key, input.outOfScope)) : [];
      if (elsewhere.length > 0) {
        const hit = elsewhere[0]!;
        issues.push({
          kind: "out_of_scope",
          blocking: true,
          text: `"${fieldLabel(hit.field)}" é ${withArticle(hit.form.label, "de")} (form ${hit.form.formId}), que este comando não grava (aqui: ${input.forms
            .map((form) => form.label)
            .join(", ")})`
        });
        continue;
      }
      issues.push({
        kind: "unknown_field",
        blocking: true,
        text: `campo "${key}" não existe (${input.forms.map((form) => form.label).join(", ")}: ${listTitles(input.forms)})`
      });
      continue;
    }

    if (hits.length > 1) {
      issues.push({
        kind: "ambiguous_field",
        blocking: true,
        text: `"${key}" casa com ${hits.length} campos: ${hits
          .map((hit) => `${fieldLabel(hit.field)} (id ${hit.field.id ?? hit.field.name}, ${hit.form.label})`)
          .join(", ")}. Use o id`
      });
      continue;
    }

    const { field, form } = hits[0]!;
    const previousKey = seenFields.get(field.name);
    if (previousKey !== undefined) {
      issues.push({
        kind: "ambiguous_field",
        blocking: true,
        text: `"${key}" e "${previousKey}" são o mesmo campo (${fieldLabel(field)}): mande um só`
      });
      continue;
    }
    seenFields.set(field.name, key);

    const coerced = await coerceFieldValue(field, raw, input.lookups, form);
    if (!coerced.ok) {
      issues.push({
        kind: "invalid_value",
        blocking: true,
        text: `${fieldLabel(field)} (${describeExpected(field)}): ${coerced.error}`
      });
      continue;
    }

    const valueIssue = checkCoercedValue(field, coerced.value);
    if (valueIssue) {
      issues.push(valueIssue);
      continue;
    }

    // v9 (h): telefone e documento vão como a tela grava (conversa 858: o telefone sem
    // máscara passava na conferência e o back recusava depois da aprovação).
    const masked = screenMaskOf(field, coerced.value);
    resolved.push({ key, field, form, value: masked.value, ...(masked.from !== undefined ? { formattedFrom: masked.from } : {}) });
  }

  return { resolved, issues, passthrough };
}

/**
 * v9 (h, conversa 858 e run 1011): telefone (PHONE_FIELD) e documento (DOC_FIELD) gravam o
 * que a TELA grava: o valor do componente depois das 2 passadas da máscara
 * (`screenFormattedValue`: telefone "51981740992" vira "(51) 981740992", como o `InputPhone`;
 * CPF/CNPJ pela variation, CNPJ alfanumérico em maiúscula). Idempotente: valor já no formato
 * da tela não muda. Valor que a tela recusa volta em `issue` (o mesmo texto do `--set`) e
 * não é mexido. Outros tipos, vazio e não texto: como vieram.
 */
export function screenMaskOf(field: NormalizedField, value: unknown): { value: unknown; from?: string; issue?: ValueIssue } {
  const type = normalizeFieldType(field.type ?? "");
  if (!hasScreenFormat(type)) return { value };
  // Telefone ou documento como número (payload por arquivo): o campo grava texto.
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string" || text.trim() === "") return { value };
  const issue = checkCoercedValue(field, text);
  if (issue) return { value, issue };
  const masked = screenFormattedValue(type, field.variation ?? field.raw?.variation, text);
  return masked !== value && masked.trim() !== "" ? { value: masked, from: text } : { value };
}

/** Percentual guarda fração: acima disto (1000%) é quase certo que o número veio como percentual. */
export const PERCENT_FRACTION_LIMIT = 10;

/** "15 vira 1.500%. Para 15% mande "15%" ou 0.15" */
export function percentSuspectText(value: number): string {
  return `${value} vira ${(value * 100).toLocaleString("pt-BR")}%. Para ${value}% mande "${value}%" ou ${value / 100}`;
}

/** Guarda final pelo tipo (mesmas regras do validate-fields de sempre). */
function checkCoercedValue(field: NormalizedField, value: unknown): ValueIssue | undefined {
  if (isEmptyValue(value)) return undefined;
  if (isPercentField(field) && typeof value === "number" && Math.abs(value) > PERCENT_FRACTION_LIMIT) {
    return {
      kind: "invalid_value",
      blocking: true,
      text: `${fieldLabel(field)} (percentual): ${percentSuspectText(value)}`
    };
  }
  const check = validateValueByFieldType(field.type, value, field.options, field.variation ?? field.raw?.variation);
  if (check.expected === "unknown" || check.valid) return undefined;
  return {
    kind: "invalid_value",
    blocking: true,
    // R4-P2: documento e telefone dizem o motivo da tela ("CPF inválido", "Telefone inválido ...").
    text: `${fieldLabel(field)} (${describeExpected(field)}): ${JSON.stringify(value)} não serve${check.reason ? ` (${check.reason})` : ""}`
  };
}

/**
 * Obrigatórios do formulário ainda vazios depois desta escrita. `alreadyFilled`
 * são os hashes que o cartão já tem preenchidos (contam como presentes). Só entra o
 * que a TELA cobra (`isRequiredOnScreen`: regra `required` do campo, visível no
 * formulário) e vazio é o vazio da tela (`isEmptyForField`: rich text `<p></p>` é vazio,
 * switch desligado não é).
 */
export function missingRequiredFields(
  form: FormScope,
  values: Record<string, unknown>,
  alreadyFilled: ReadonlySet<string> = new Set()
): NormalizedField[] {
  return form.fields.filter((field) => {
    if (!isRequiredOnScreen(field)) return false;
    const present = field.name in values ? !isEmptyForField(field, values[field.name]) : alreadyFilled.has(field.name);
    return !present;
  });
}

/** Linha "Falta para <formulário>: Campo (tipo)" de um obrigatório vazio. */
export function missingRequiredIssue(form: FormScope, field: NormalizedField): ValueIssue {
  const label = `${fieldLabel(field)} (${describeExpected(field)})`;
  return { kind: "missing_required", blocking: true, formLabel: form.label, fieldLabel: label, text: label };
}

export function findMissingRequired(
  form: FormScope,
  values: Record<string, unknown>,
  alreadyFilled: ReadonlySet<string> = new Set()
): ValueIssue[] {
  return missingRequiredFields(form, values, alreadyFilled).map((field) => missingRequiredIssue(form, field));
}

/**
 * Mensagem COMPACTA, de uma vez (sem travessão):
 *   Falta para a etapa Agendamento: Data da ligação (data), Agendamento (Sim | Não)
 *   Valor inválido: Horas (número): "doze" não é número
 */
export function formatValueIssues(issues: ValueIssue[]): string {
  const lines: string[] = [];
  const missingByForm = new Map<string, string[]>();
  for (const issue of issues) {
    if (issue.kind === "missing_required") {
      const label = issue.formLabel ?? "formulário";
      missingByForm.set(label, [...(missingByForm.get(label) ?? []), issue.fieldLabel ?? issue.text]);
    }
  }
  for (const [label, fields] of missingByForm) {
    lines.push(`Falta para ${withArticle(label, "para")}: ${fields.join(", ")}`);
  }
  const prefix: Partial<Record<ValueIssueKind, string>> = {
    invalid_value: "Valor inválido",
    unknown_field: "Campo desconhecido",
    ambiguous_field: "Campo ambíguo",
    out_of_scope: "Campo de outro formulário",
    move_conflict: "Para mover"
  };
  for (const issue of issues) {
    if (issue.kind === "missing_required" || issue.kind === "hint") continue;
    lines.push(`${prefix[issue.kind] ?? "Problema"}: ${issue.text}`);
  }
  // Dica de como resolver: por último, sem prefixo (é o próximo passo, não um problema).
  for (const issue of issues) {
    if (issue.kind === "hint") lines.push(issue.text);
  }
  return lines.join("\n");
}

/**
 * K-04: marcador que a leitura enxuta põe no valor cortado (`card read` e `register entries`).
 * Valor com ele é um PEDAÇO do original: gravar de volta apagaria o resto do campo.
 */
export const TRUNCATED_VALUE_MARKER = "…(cortado:";

/**
 * N-4 (2ª rodada do Alex): o agente que copia o valor às vezes troca a reticência "…" por três
 * pontos ASCII ("...(cortado:") ou perde o começo; o miolo `(cortado:` basta para recusar.
 */
const TRUNCATED_MARKER_CORE = "(cortado:";

function hasTruncatedMarker(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return value.includes(TRUNCATED_MARKER_CORE);
  if (depth > 4 || value === null || typeof value !== "object") return false;
  return Object.values(value as Record<string, unknown>).some((item) => hasTruncatedMarker(item, depth + 1));
}

/** Um `issue` (exit 2, nada gravado) por valor que veio com o marcador de texto cortado. */
export function truncatedValueIssues(values: Record<string, unknown> | undefined): ValueIssue[] {
  if (!values) return [];
  return Object.entries(values)
    .filter(([, value]) => hasTruncatedMarker(value))
    .map(([key]) => ({
      kind: "invalid_value" as const,
      blocking: true,
      text:
        `"${key}" tem o marcador ${TRUNCATED_VALUE_MARKER} da leitura enxuta: é um pedaço do valor, e gravar apagaria o resto. ` +
        `Leia o campo inteiro (card read --fields "<campo>" ou register entries --entry-id <id> --fields "<campo>") e mande o valor completo`
    }));
}

/** Mapa hash → valor a partir dos resolvidos (opcionalmente só de um formulário). */
export function valuesOf(resolved: ResolvedValue[], formId?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const item of resolved) {
    if (formId !== undefined && item.form.formId !== formId) continue;
    out[item.field.name] = item.value;
  }
  return out;
}

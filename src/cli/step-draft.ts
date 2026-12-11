import { CangeValidationError } from "../client/errors.js";
import type { CangeAgentKit } from "../index.js";

/**
 * Card 1597270: gravar campo da ETAPA ATUAL como a tela faz.
 *
 * A tela, enquanto a pessoa preenche, salva o rascunho da etapa (`POST /form/pre-new-answer`,
 * origin `/Flow/Card-Pre`, `flow_step_id` NULL) e só envia a etapa quando o cartão é movido.
 * O kit gravava com `PUT /form/answer`, que sem resposta da etapa cria uma resposta ENVIADA;
 * o mover criava outra: o histórico mostrava o cartão "processado duas vezes".
 *
 * Regra: formulário da etapa atual → rascunho. Formulário inicial e de etapas já
 * respondidas → `PUT /form/answer`, como antes. O mover junta rascunho + `--set` numa
 * resposta só (`utils/carryOver.ts` já lê o rascunho).
 */

export const STEP_CHANGED = "STEP_CHANGED";

/** Origin da resposta sintética do back (última passagem, sem rascunho): não é rascunho. */
const SYNTHETIC_ORIGIN = "return-step-autocomplete";

export interface CurrentStep {
  stepId: number | undefined;
  stepName: string | undefined;
  formId: number | undefined;
}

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
  if (root.id_card !== undefined || root.flow_step !== undefined) return root;
  return asRecord(root.card ?? root.data ?? root.raw);
}

/** Etapa atual do cartão pelo `GET /card/` (o back traz `flow_step` com o `form_id`). */
export function currentStepOf(cardRaw: unknown): CurrentStep {
  const card = cardRecord(cardRaw);
  const step = asRecord(card?.flow_step);
  return {
    stepId: toInt(step?.id_step ?? card?.flow_step_id),
    stepName: typeof step?.name === "string" ? step.name : undefined,
    formId: toInt(step?.form_id)
  };
}

/** Cartão de modo teste (`deleted = 'T'`): o rascunho precisa do `isTestMode`, senão 404. */
export function isTestModeCard(cardRaw: unknown): boolean {
  return String(cardRecord(cardRaw)?.deleted ?? "").toUpperCase() === "T";
}

/** Valor que apaga o campo (o back remove as linhas e não grava nada). */
export function isClearingValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Rascunho REAL (persistido) devolvido pelo `GET /form/pre-answer`, ou undefined. Sem
 * rascunho o back devolve a última passagem confirmada como objeto sintético (sem id,
 * origin `return-step-autocomplete`): isso não prova gravação nenhuma.
 */
export function realDraftOf(preAnswerRaw: unknown, formId: number): Record<string, unknown> | undefined {
  const root = asRecord(preAnswerRaw);
  const answer = asRecord(root?.formsAnswers ?? root?.formAnswer);
  if (!answer) return undefined;
  if (toInt(answer.id_form_answer) === undefined) return undefined;
  if (answer.origin === SYNTHETIC_ORIGIN) return undefined;
  if (answer.flow_step_id !== null && answer.flow_step_id !== undefined) return undefined;
  if (String(answer.deleted ?? "").toUpperCase() === "S") return undefined;
  const answerForm = toInt(answer.form_id ?? answer.id_form);
  if (answerForm !== undefined && answerForm !== formId) return undefined;
  return answer;
}

/** Chaves (hash `field.name` e id) com linha ativa no rascunho. */
export function draftKeys(draft: Record<string, unknown> | undefined): Set<string> {
  const keys = new Set<string>();
  const rows = Array.isArray(draft?.form_answer_fields) ? draft!.form_answer_fields : [];
  for (const entry of rows) {
    const row = asRecord(entry);
    if (!row || String(row.deleted ?? "").toUpperCase() === "S") continue;
    const field = asRecord(row.field);
    if (typeof field?.name === "string") keys.add(field.name);
    const id = row.field_id ?? field?.id_field;
    if (id !== undefined && id !== null) keys.add(String(id));
  }
  return keys;
}

export interface DraftWriteResult {
  /** Chaves (hash) que o rascunho confirmou. */
  applied: string[];
  /** Chaves que o back descartou em silêncio (perfil do agente no fluxo não deixa gravar). */
  notApplied: string[];
}

/**
 * Grava o rascunho e PROVA a gravação lendo o `GET /form/pre-answer`. `ignored` do back vira
 * erro STEP_CHANGED (nunca sucesso silencioso). Chave mandada com valor e ausente no
 * rascunho = `notApplied` (o back filtra pelo perfil sem avisar).
 */
export async function saveStepDraftProven(
  kit: CangeAgentKit,
  input: {
    flowId: number;
    cardId: number;
    idForm: number;
    values: Record<string, unknown>;
    stepName: string | undefined;
    isTestMode: boolean;
  }
): Promise<DraftWriteResult> {
  const result = await kit.contracts.saveStepDraft({
    flowId: input.flowId,
    cardId: input.cardId,
    idForm: input.idForm,
    values: input.values,
    ...(input.isTestMode ? { isTestMode: true } : {})
  });
  if (result.ignored) {
    throw new CangeValidationError(
      `O cartão saiu da etapa ${input.stepName ?? "atual"} antes da gravação. Releia com cange card read.`,
      { code: STEP_CHANGED, details: { cardId: input.cardId, idForm: input.idForm } }
    );
  }
  const pre = await kit.contracts.getPreAnswer({ cardId: input.cardId, formId: input.idForm });
  const present = draftKeys(realDraftOf(pre?.raw, input.idForm));
  const applied: string[] = [];
  const notApplied: string[] = [];
  for (const [key, value] of Object.entries(input.values)) {
    if (isClearingValue(value) || present.has(key)) applied.push(key);
    else notApplied.push(key);
  }
  return { applied, notApplied };
}

export const NOT_APPLIED_WARNING =
  "O perfil do agente no fluxo não permite gravar este campo: ele ficou de fora do rascunho. Peça a quem administra o fluxo.";

/** Frase do resumo: onde foi gravado e o que acontece no mover. */
export function draftSentence(titles: string[], stepName: string | undefined): string {
  return `${titles.join(", ")} gravado como rascunho da etapa ${stepName ?? "atual"}; vai junto quando mover.`;
}

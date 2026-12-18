import type { CangeAgentKit } from "../index.js";
import type { NormalizedField } from "../schemas/fields.js";
import { readCarryOver } from "../utils/carryOver.js";
import { checkListSentence, type CheckListMode, type CheckListStats } from "../utils/checkListField.js";
import type { FormScope, ResolverLookups } from "../utils/valueResolver.js";

import { readCurrentFormCarry } from "./move-required.js";
import { currentStepOf } from "./step-draft.js";

/**
 * Card 1608269: a base da mescla do campo checklist (o que o campo tem agora), sob demanda.
 *
 *  - Formulário da ETAPA ATUAL: o que a tela mostra (rascunho ou última passagem), pela mesma
 *    fonte do mover (`readCurrentFormCarry`: `GET /form/pre-answer`).
 *  - Formulário inicial e etapas anteriores: a resposta confirmada mais recente (`GET /card`).
 *
 * Nada é lido se o comando não tem campo checklist (as funções só rodam quando o resolvedor
 * encontra um). Uma leitura por formulário, memoizada; o cartão é lido uma vez (ou reaproveitado
 * de quem já leu). A leitura acontece no resolver, logo antes de gravar: o revisor que marcar
 * entre a leitura e a gravação (segundos) perde a marcação, o mesmo que duas pessoas editando o
 * campo na tela (limite registrado no AGENTS.md).
 */
export interface CheckListBase {
  lookups: Pick<ResolverLookups, "currentCheckList" | "checkListMode" | "onCheckList">;
  /** Contagens por título do campo (envelope `checkList`). */
  stats: () => Record<string, CheckListStats>;
  /** Frases do summary ("Pendências: 1 novo, 3 mantidos, 2 marcados"). */
  sentences: () => string[];
}

export function createCheckListBase(
  kit: CangeAgentKit,
  input: {
    cardId: number | string;
    flowId: number | string;
    /** Cartão já lido (`GET /card` cru). Ausente: lido na 1ª necessidade. */
    cardRaw?: unknown;
    ensureAuth?: () => Promise<unknown>;
    mode?: CheckListMode;
  }
): CheckListBase {
  let cardPromise: Promise<unknown> | undefined = input.cardRaw !== undefined ? Promise.resolve(input.cardRaw) : undefined;
  const byForm = new Map<string, Promise<Record<string, unknown>>>();
  const collected = new Map<string, { title: string; stats: CheckListStats }>();

  const card = (): Promise<unknown> => {
    cardPromise ??= (async () => {
      await input.ensureAuth?.();
      const read = await kit.contracts.getCard({ cardId: input.cardId, flowId: input.flowId, withRelationObjects: false });
      return read.raw;
    })();
    return cardPromise;
  };

  const formValues = (form: FormScope): Promise<Record<string, unknown>> => {
    let pending = byForm.get(form.formId);
    if (!pending) {
      pending = (async () => {
        const raw = await card();
        const step = currentStepOf(raw);
        const carry =
          step.formId !== undefined && String(step.formId) === String(form.formId)
            ? await readCurrentFormCarry(kit, raw, form, input.cardId, input.flowId)
            : readCarryOver(raw, form.formId, form.fields);
        return carry.values;
      })();
      byForm.set(form.formId, pending);
    }
    return pending;
  };

  return {
    lookups: {
      checkListMode: input.mode ?? "merge",
      async currentCheckList(field: NormalizedField, form: FormScope) {
        return (await formValues(form))[field.name];
      },
      onCheckList(field, _form, stats) {
        collected.set(field.name, { title: field.title ?? field.name, stats });
      }
    },
    stats: () => Object.fromEntries([...collected.values()].map(({ title, stats }) => [title, stats])),
    sentences: () => [...collected.values()].map(({ title, stats }) => checkListSentence(title, stats))
  };
}

/** Envelope: `checkList` só quando houve campo checklist no comando. */
export function checkListInfo(base: CheckListBase): { checkList?: Record<string, CheckListStats> } {
  const stats = base.stats();
  return Object.keys(stats).length > 0 ? { checkList: stats } : {};
}

/** Frase do summary (vazia quando não houve campo checklist). */
export function checkListSummary(base: CheckListBase): string {
  const sentences = base.sentences();
  return sentences.length > 0 ? ` ${sentences.join("; ")}.` : "";
}

export const REPLACE_CHECKLIST_FLAG = "--replace-checklist";
export const REPLACE_CHECKLIST_HELP =
  "Campo checklist: troca a lista pela enviada (o que não veio sai; itens que casam pela descrição mantêm o marcado); com [] ou vazio, limpa. Sem a flag, os itens enviados são somados aos que o campo já tem";

export function checkListModeOf(options: { replaceChecklist?: boolean }): CheckListMode {
  return options.replaceChecklist === true ? "replace" : "merge";
}

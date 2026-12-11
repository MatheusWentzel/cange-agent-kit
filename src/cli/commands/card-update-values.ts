import type { Command } from "commander";

import { CangeCliUsageError, CangeError, CangeValidationError } from "../../client/errors.js";
import type { CangeAgentKit } from "../../index.js";
import { updateCardValuesPayloadSchema } from "../../schemas/cards.js";
import { createDryRunResult } from "../../utils/dryRun.js";
import type { FormScope, ResolvedValue } from "../../utils/valueResolver.js";
import { valuesOf } from "../../utils/valueResolver.js";
import {
  REPLACE_CHECKLIST_FLAG,
  REPLACE_CHECKLIST_HELP,
  checkListInfo,
  checkListModeOf,
  checkListSummary,
  createCheckListBase
} from "../checklist-base.js";
import { annotateCommand } from "../command-metadata.js";
import { createCommandAction, withExitCode } from "../context.js";
import { EXIT_CODES } from "../exit-codes.js";
import { readPayloadFile } from "../helpers.js";
import {
  NOT_APPLIED_WARNING,
  currentStepOf,
  draftSentence,
  isTestModeCard,
  saveStepDraftProven,
  type CurrentStep
} from "../step-draft.js";
import {
  addInlineValueOptions,
  authOnce,
  createWriteLookups,
  fieldTitles,
  formattedInfo,
  formattedOf,
  initScope,
  loadFlowContext,
  mergedValues,
  otherStepScopes,
  parseInlineValues,
  requireCardId,
  resolveLayers,
  resolveWriteFlowId,
  scopesFromFields,
  stepScope,
  throwIfInvalid,
  validationSummary,
  type InlineValueOptions
} from "../write-support.js";

interface CardUpdateValuesOptions extends InlineValueOptions {
  payload?: string;
  cardId?: string;
  flowId?: string;
  validateFields?: boolean;
  dryRun?: boolean;
  replaceChecklist?: boolean;
}

/** Card 1597270: para onde vai a gravação. Etapa atual = rascunho; o resto = resposta (PUT). */
type UpdateRoute = "rascunho" | "resposta";

interface UpdateCall {
  idForm: number;
  flowId: number;
  cardId: number;
  values: Record<string, unknown>;
  route: UpdateRoute;
}

export function registerCardUpdateValuesCommand(cardCommand: Command): void {
  const command = cardCommand
    .command("update-values")
    .description(
      "MUTAÇÃO: grava campos do cartão sem mover (1 passo: --card-id + --set). Campo da etapa ATUAL fica como rascunho da etapa (a pessoa vê na tela; vai junto no `card move`); formulário inicial e etapas anteriores gravam direto. Campo pelo título, id ou hash"
    )
    .option("--card-id <id>", "Cartão (número ou link)")
    .option("--flow-id <id>", "Fluxo do cartão (opcional: vem do link do cartão ou do ambiente do run)")
    .option("--payload <path>", "AVANÇADO: arquivo JSON {idForm, flowId, cardId, values}");
  addInlineValueOptions(command);
  command
    .option("--validate-fields", "Também recusa chave desconhecida (o --payload é sempre convertido pelos campos; no modo inline a validação já é sempre feita)")
    .option(REPLACE_CHECKLIST_FLAG, REPLACE_CHECKLIST_HELP)
    .option("--dry-run", "Mostra o payload resolvido e a validação, sem gravar (exit 2 se inválido)")
    .action(
      createCommandAction(async ({ kit, ensureAuth }, options: CardUpdateValuesOptions) => {
        const inline = parseInlineValues(options);
        const auth = authOnce(kit, ensureAuth);

        if (options.payload) {
          return runPayloadMode(kit, auth, options, inline);
        }
        if (!inline) {
          throw new CangeCliUsageError(
            'Informe os campos: `cange card update-values --card-id <id> --set "Campo=valor"` (ou --values-json / --payload).'
          );
        }
        return runInlineMode(kit, auth, options, inline);
      })
    );

  annotateCommand(command, {
    mutates: true,
    envelope:
      "{ ok, cardId, flowId, updated: [títulos], draft: [títulos gravados no rascunho da etapa atual], saved: [títulos gravados em resposta enviada], notApplied?: [títulos que o perfil do agente não grava], checkList?: {\"<campo checklist>\": {kept, added, removed, checked, total}}, summary }. " +
      "notApplied sai com exit 5 (PARTIAL). Cartão que saiu da etapa antes da gravação: erro code STEP_CHANGED. --dry-run: { dryRun, executed:false, calls[{idForm, route: \"rascunho\"|\"resposta\", values}], validation }",
    fieldsLocation:
      "Chave do campo: título, id ou hash. Campos de formulários diferentes (etapa atual e inicial) viram uma gravação por formulário. Etapa atual = rascunho (POST /form/pre-new-answer, só as chaves gravadas); inicial e etapas anteriores = PUT /form/answer. " +
      'Campo checklist (CHECK_LIST_FIELD): lista de textos --set \'Pendências=["CNPJ divergente","Falta nota"]\' ou [{"description":"...","checked":true}]; o kit mescla pela descrição com o que o campo tem (marcado continua marcado, novo entra no fim, nada sai); --replace-checklist troca a lista (com [] limpa); vazio sem a flag é recusado. Texto sem [ = 1 item.',
    example:
      'card update-values --card-id 1234 --set "Valor do Negócio=R$ 2.500,00" --set "Data da ligação=06/10/2026"  ·  ' +
      'card update-values --card-id 1234 --set \'Pendências=["CNPJ divergente","Falta nota"]\''
  });
}

async function runInlineMode(
  kit: CangeAgentKit,
  auth: () => Promise<unknown>,
  options: CardUpdateValuesOptions,
  inline: Record<string, unknown>
): Promise<unknown> {
  const cardId = requireCardId(options.cardId, "card update-values");
  const flowId = resolveWriteFlowId(options.flowId);
  await auth();

  const [ctx, card] = await Promise.all([
    loadFlowContext(kit, flowId),
    kit.contracts.getCard({ flowId, cardId, withRelationObjects: false })
  ]);
  const currentStepId = card.summary.currentStepId;
  const currentStep = ctx.steps.find((step) => String(step.id) === String(currentStepId));

  // Escopo: etapa atual > formulário inicial > etapas que o cartão já respondeu.
  const forms: FormScope[] = [];
  const current = currentStep ? stepScope(ctx, currentStep, 0, " (atual)") : undefined;
  if (current) forms.push(current);
  const init = initScope(ctx, 1);
  if (init && !forms.some((form) => form.formId === init.formId)) forms.push(init);
  const answered = answeredFormIds(card.raw);
  for (const step of ctx.steps) {
    if (step.formId === undefined || !answered.has(String(step.formId))) continue;
    if (forms.some((form) => form.formId === String(step.formId))) continue;
    const scope = stepScope(ctx, step, 2);
    if (scope) forms.push(scope);
  }
  const outOfScope = otherStepScopes(ctx, new Set(forms.map((form) => form.formId)));

  // Card 1608269: campo checklist mescla com o que o campo tem (lido só se houver um no comando).
  const checkList = createCheckListBase(kit, {
    cardId,
    flowId,
    cardRaw: card.raw,
    mode: checkListModeOf(options)
  });
  const { resolved, issues } = await resolveLayers({
    layers: [inline],
    forms,
    outOfScope,
    lookups: { ...createWriteLookups(kit, auth), ...checkList.lookups }
  });

  const calls = buildCalls(resolved, forms, Number(flowId), Number(cardId), current?.formId);
  // v9 (h): telefone e documento já vão nos `calls[].payload` como a tela grava.
  const formatted = formattedInfo(formattedOf(resolved));
  if (options.dryRun) {
    const validation = validationSummary(issues);
    return withExitCode(
      { dryRun: true, executed: false, calls, validation, ...formatted, ...checkListInfo(checkList) },
      validation.valid ? EXIT_CODES.SUCCESS : EXIT_CODES.USAGE
    );
  }
  throwIfInvalid(issues);
  if (calls.length === 0) {
    throw new CangeCliUsageError("Nenhum campo para gravar.");
  }

  const step: CurrentStep = {
    stepId: currentStepId !== undefined ? Number(currentStepId) : undefined,
    stepName: currentStep?.name,
    formId: currentStep?.formId !== undefined ? Number(currentStep.formId) : undefined
  };
  const done: ResolvedValue[] = [];
  const draft: ResolvedValue[] = [];
  const saved: ResolvedValue[] = [];
  const notApplied: ResolvedValue[] = [];
  for (const call of calls) {
    const ofCall = resolved.filter((item) => Number(item.form.formId) === call.idForm);
    try {
      if (call.route === "rascunho") {
        const result = await saveStepDraftProven(kit, {
          flowId: call.flowId,
          cardId: call.cardId,
          idForm: call.idForm,
          values: call.values,
          stepName: step.stepName,
          isTestMode: isTestModeCard(card.raw)
        });
        const missing = new Set(result.notApplied);
        draft.push(...ofCall.filter((item) => !missing.has(item.field.name)));
        notApplied.push(...ofCall.filter((item) => missing.has(item.field.name)));
      } else {
        await kit.contracts.updateCardValues(call);
        saved.push(...ofCall);
      }
    } catch (error) {
      if (done.length === 0) throw error;
      return withExitCode(
        {
          ok: false,
          partial: true,
          cardId: Number(cardId),
          updated: done.map(titleOf),
          ...routeLists(draft, saved),
          failedForm: call.idForm,
          error: error instanceof CangeError || error instanceof Error ? error.message : String(error),
          warning: "Parte dos campos foi gravada e parte NÃO. Confira o cartão e grave só o que falta."
        },
        EXIT_CODES.PARTIAL
      );
    }
    done.push(...ofCall);
  }

  const written = [...draft, ...saved];
  const sentences = [
    ...(draft.length > 0 ? [draftSentence(draft.map(titleOf), step.stepName)] : []),
    ...(saved.length > 0 ? [`${draft.length > 0 ? "Gravou" : "gravou"} ${fieldTitles(saved)}.`] : [])
  ];
  const envelope = {
    ok: notApplied.length === 0,
    cardId: Number(cardId),
    flowId: Number(flowId),
    updated: written.map(titleOf),
    ...routeLists(draft, saved),
    ...(notApplied.length > 0 ? { notApplied: notApplied.map(titleOf), warning: NOT_APPLIED_WARNING } : {}),
    ...formatted,
    ...checkListInfo(checkList),
    summary: `Cartão ${cardId}: ${sentences.join(" ")}${
      notApplied.length > 0 ? ` NÃO gravou ${fieldTitles(notApplied)}.` : ""
    }${checkListSummary(checkList)}`.trim()
  };
  return notApplied.length > 0 ? withExitCode(envelope, EXIT_CODES.PARTIAL) : envelope;
}

function titleOf(item: ResolvedValue): string {
  return item.field.title ?? item.field.name;
}

function routeLists(draft: ResolvedValue[], saved: ResolvedValue[]): { draft: string[]; saved: string[] } {
  return { draft: draft.map(titleOf), saved: saved.map(titleOf) };
}

function buildCalls(
  resolved: ResolvedValue[],
  forms: FormScope[],
  flowId: number,
  cardId: number,
  currentFormId: string | undefined
): UpdateCall[] {
  const calls: UpdateCall[] = [];
  for (const form of forms) {
    const values = valuesOf(resolved, form.formId);
    if (Object.keys(values).length === 0) continue;
    const route: UpdateRoute = currentFormId !== undefined && form.formId === currentFormId ? "rascunho" : "resposta";
    calls.push({ idForm: Number(form.formId), flowId, cardId, values, route });
  }
  return calls;
}

/** Formulários com resposta no cartão (form_answers ativos). */
function answeredFormIds(raw: unknown): Set<string> {
  const ids = new Set<string>();
  const root = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const card = Array.isArray(root.form_answers)
    ? root
    : ((root.card ?? root.data ?? root.raw ?? {}) as Record<string, unknown>);
  for (const answer of Array.isArray(card.form_answers) ? card.form_answers : []) {
    if (!answer || typeof answer !== "object") continue;
    const record = answer as Record<string, unknown>;
    if (String(record.deleted ?? "").toUpperCase() === "S") continue;
    const formId = record.form_id ?? record.id_form;
    if (formId !== undefined && formId !== null) ids.add(String(formId));
  }
  return ids;
}

async function runPayloadMode(
  kit: CangeAgentKit,
  auth: () => Promise<unknown>,
  options: CardUpdateValuesOptions,
  inline: Record<string, unknown> | undefined
): Promise<unknown> {
  const payloadRaw = await readPayloadFile<unknown>(options.payload!);
  const parsed = updateCardValuesPayloadSchema.safeParse(payloadRaw);
  if (!parsed.success) {
    throw new CangeValidationError("Payload inválido para card update-values.", {
      details: parsed.error.format()
    });
  }
  const payload = parsed.data;
  // K-01: o modo payload converte SEMPRE (rótulo de opção, dd/mm/aaaa, R$, nome, máscara), com
  // ou sem --validate-fields. O gate confere com `--dry-run --validate-fields` e a execução real
  // vem sem a flag: os `values` gravados têm de ser os mesmos que a aprovação mostrou. A flag só
  // acrescenta a validação (chave desconhecida vira erro em vez de seguir como veio).
  await auth();
  // Card 1597270: o payload também segue a regra do inline (etapa atual = rascunho). Sem ler o
  // cartão, o agente que usa payload continuava gravando resposta enviada e duplicando a etapa.
  const [{ fields }, card] = await Promise.all([
    kit.contracts.getFieldsByFlow({ flowId: payload.flowId }),
    kit.contracts.getCard({ flowId: payload.flowId, cardId: payload.cardId, withRelationObjects: false })
  ]);
  const step = currentStepOf(card.raw);
  const route: UpdateRoute = step.formId !== undefined && step.formId === Number(payload.idForm) ? "rascunho" : "resposta";
  const { target, others } = scopesFromFields(fields, payload.idForm);
  if (target.fields.length === 0) {
    throw new CangeValidationError(
      `Nenhum campo do fluxo ${payload.flowId} pertence ao idForm ${payload.idForm}. Use \`cange card update-values --card-id ${payload.cardId} --set "Campo=valor"\` (o kit acha o formulário pelo campo).`
    );
  }
  const checkList = createCheckListBase(kit, {
    cardId: payload.cardId,
    flowId: payload.flowId,
    cardRaw: card.raw,
    mode: checkListModeOf(options)
  });
  const { resolved, issues, passthrough } = await resolveLayers({
    layers: [payload.values, inline],
    forms: [target],
    outOfScope: others,
    lookups: { ...createWriteLookups(kit, auth), ...checkList.lookups },
    passthroughUnknown: options.validateFields !== true
  });
  const values = mergedValues({ resolved, passthrough });
  const formatted = formattedInfo(formattedOf(resolved));
  if (options.dryRun) {
    const validation = validationSummary(issues);
    return withExitCode(
      { ...createDryRunResult({ ...payload, values }), route, validation, ...formatted, ...checkListInfo(checkList) },
      validation.valid ? EXIT_CODES.SUCCESS : EXIT_CODES.USAGE
    );
  }
  throwIfInvalid(issues);
  payload.values = values;

  if (route === "resposta") {
    const saved = await kit.contracts.updateCardValues(payload);
    const extra = checkListSummary(checkList);
    return {
      ...saved,
      route,
      ...formatted,
      ...checkListInfo(checkList),
      ...(extra !== "" ? { summary: `Cartão ${payload.cardId}: gravou na resposta do formulário ${payload.idForm}.${extra}` } : {})
    };
  }
  const result = await saveStepDraftProven(kit, {
    flowId: Number(payload.flowId),
    cardId: Number(payload.cardId),
    idForm: Number(payload.idForm),
    values,
    stepName: step.stepName,
    isTestMode: isTestModeCard(card.raw)
  });
  const titleByName = new Map(target.fields.map((field) => [field.name, field.title ?? field.name]));
  const title = (key: string) => titleByName.get(key) ?? key;
  const draft = result.applied.map(title);
  const missing = result.notApplied.map(title);
  const envelope = {
    ok: missing.length === 0,
    cardId: Number(payload.cardId),
    flowId: Number(payload.flowId),
    idForm: Number(payload.idForm),
    route,
    updated: draft,
    draft,
    saved: [] as string[],
    ...(missing.length > 0 ? { notApplied: missing, warning: NOT_APPLIED_WARNING } : {}),
    ...formatted,
    ...checkListInfo(checkList),
    summary: `Cartão ${payload.cardId}: ${draft.length > 0 ? draftSentence(draft, step.stepName) : "nada gravado."}${
      missing.length > 0 ? ` NÃO gravou ${missing.join(", ")}.` : ""
    }${checkListSummary(checkList)}`
  };
  return missing.length > 0 ? withExitCode(envelope, EXIT_CODES.PARTIAL) : envelope;
}

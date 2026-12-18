import type { Command } from "commander";

import { CangeCliUsageError, CangeError } from "../../client/errors.js";
import type { BatchAbort } from "../../utils/batchRunner.js";
import {
  BACKEND_READ_RPS_LIMIT,
  DEFAULT_READ_RPS,
  isRateLimitError,
  mapWithThrottle,
  retryAfterMs
} from "../../utils/rateLimit.js";
import type { CangeAgentKit } from "../../index.js";
import { cardStateOf, dueLabel } from "../../utils/cardState.js";
import { loadUserEmailDirectory, withEmail, type UserEmailDirectory, type UserRef } from "../../utils/userEmails.js";
import { dropEmpty, htmlToMarkdown, looksLikeHtml, type OutputProfile } from "../../utils/lean.js";
import { TRUNCATED_VALUE_MARKER, listFieldTitles, matchFieldsByKey } from "../../utils/valueResolver.js";
import type { NormalizedField } from "../../schemas/fields.js";
import { annotateCommand } from "../command-metadata.js";
import { createCommandAction, withExitCode } from "../context.js";
import { envCardId, envFlowId } from "../env-defaults.js";
import { FLOW_FROM_CARD_HINT } from "../resource-ref.js";
import { exitCodeForBatch } from "../exit-codes.js";
import { cardChecklistViews, checklistUserNames } from "../card-checklists.js";
import { checkedByIds, checklistViews, readCardChecklists } from "../../utils/cardChecklists.js";
import { checkListView } from "../../utils/checkListField.js";
import { currentStepOf, realDraftOf } from "../step-draft.js";

interface CardReadOptions {
  flowId?: string;
  cardId?: string;
  cardIds?: string;
  fieldIds?: string;
  fields?: string;
  rps?: string;
}

/**
 * Pedido de campos da leitura. `original` (--field-ids): valor cru, para reescrever.
 * `readable` (--fields): valor legível (markdown) INTEIRO, sem o corte do padrão.
 */
interface FieldRequest {
  ids: string[];
  mode: "original" | "readable";
  /** Título de cada id pedido (do fluxo): campo vazio no cartão sai com o título. */
  titles: Record<string, string>;
}

/** Teto do batch: acima disso o output deixa de ser "enxuto" e vira despejo. */
const READ_MANY_MAX = 30;
/**
 * Concorrência do batch. Sozinha ela NÃO limita a taxa: 5 leituras em voo de
 * 60 ms cada dão ~80 req/s, muito acima do teto de GET do backend (10 req/s) —
 * e estourar bloqueia a chave por 5 minutos. Quem limita a taxa é o `rps`.
 */
const READ_MANY_CONCURRENCY = 5;
/**
 * Bloqueio do `apiRateLimiter` do backend (`blockTimeInMinutes` = 5). Piso
 * usado quando o 429 vem sem `Retry-After` — hoje, sempre.
 */
const RATE_LIMIT_BLOCK_FALLBACK_SECONDS = 300;

/**
 * `cange card read` — leitura ENXUTA de um card, feita para agentes.
 *
 * `card get` devolve o envelope completo com `raw` (a resposta crua pode passar
 * de 1 MB) e o agente paga esse tamanho em tokens de contexto. Este comando faz
 * a MESMA consulta e devolve só o que um agente precisa para decidir.
 *
 * Dois problemas reais que este comando resolve (runs do agente Comprador,
 * cards 1219728/1219776):
 *   · O summary legado COLAPSA campo multi-valor (o último valor vence): um
 *     vínculo "Itens do Pedido" com 3 cards mostrava só 1. Aqui `fieldValues`
 *     agrega multi-valor em ARRAY e ignora respostas deletadas.
 *   · Os VÍNCULOS entre flows (COMBO_BOX_FLOW_FIELD) não apareciam com os ids
 *     dos cards apontados — o agente tinha que baixar o raw de 1,3 MB do pai só
 *     para achar os filhos. Aqui `links` traz `{ fieldId: [{cardId, label}] }`
 *     prontos (direção pai -> filhos; a direção inversa é `card relationship`).
 */
export function registerCardReadCommand(cardCommand: Command): void {
  const command = cardCommand
    .command("read")
    .description(
      "LEITURA ENXUTA do card (etapa atual + valores legíveis + vínculos, sem raw) — use este por padrão; `card get` só quando precisar do raw"
    )
    .option("--flow-id <id>", "ID do flow (default: RUNNER_FLOW_ID/CANGE_CARD_FLOW_ID do ambiente do runner)")
    .option("--card-id <id>", "ID do card (default: RUNNER_CARD_ID do ambiente do runner)")
    .option(
      "--card-ids <ids>",
      `Lote: lista de card ids separados por vírgula (máx ${READ_MANY_MAX}) — 1 comando lê N cards do mesmo flow`
    )
    .option(
      "--fields <campos>",
      'Só estes campos, pelo TÍTULO (sem diferença de maiúscula/acento), id ou hash, separados por vírgula: --fields "Valor,Data da ligação". Valor legível e INTEIRO (sem o corte de ' +
        "600 caracteres do padrão)"
    )
    .option(
      "--field-ids <ids>",
      "Filtra por IDs de field (lista separada por vírgula) e devolve o valor ORIGINAL (HTML do rich text), para reescrever"
    )
    .option(
      "--rps <n>",
      `Lote: requisições por segundo (default ${DEFAULT_READ_RPS}; teto do backend em leitura: ${BACKEND_READ_RPS_LIMIT}/s, e estourar bloqueia a chave por ~5 min)`
    )
    .action(
      createCommandAction(async ({ kit, profile }, options: CardReadOptions) => {
        // Defaults do ambiente do runner (flag explícita vence). Sem os dois →
        // erro CLARO aqui, não um usage error genérico.
        const flowId = options.flowId ?? envFlowId();
        if (!flowId) {
          throw new CangeCliUsageError(FLOW_FROM_CARD_HINT);
        }
        options.flowId = flowId;
        if (!options.cardId && !options.cardIds) {
          options.cardId = envCardId();
        }
        const request = await resolveFieldRequest(kit, flowId, options);

        // ── Modo LOTE (redução de custo do agente: 1 passo lê N cards — em
        // pedidos com 10-20 itens, cada passo economizado poupa o contexto
        // inteiro re-lido pelo modelo).
        if (options.cardIds) {
          if (options.cardId) {
            throw new CangeCliUsageError("Use --card-id OU --card-ids, não os dois.");
          }
          const ids = options.cardIds
            .split(",")
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          if (ids.length === 0) {
            throw new CangeCliUsageError("--card-ids vazio.");
          }
          if (ids.length > READ_MANY_MAX) {
            throw new CangeCliUsageError(
              `--card-ids aceita no máximo ${READ_MANY_MAX} cards por chamada (recebi ${ids.length}).`
            );
          }
          let errors = 0;
          let notAttempted = 0;
          let firstError: unknown;
          // Disjuntor de bloqueio: com a chave bloqueada (429) TODA leitura
          // seguinte falha — e cada uma ainda gasta os retries internos do
          // cliente. Ao primeiro 429 o lote para e o resto volta como NÃO
          // TENTADO, para o agente saber o que reprocessar.
          let aborted: BatchAbort | undefined;
          const cards = await mapWithThrottle(
            ids,
            { rps: parseRps(options.rps), concurrency: READ_MANY_CONCURRENCY },
            async (cardId) => {
              if (aborted) {
                notAttempted += 1;
                return {
                  cardId: Number(cardId),
                  notAttempted: true,
                  error: "não tentado — leitura interrompida por bloqueio de rate limit (429)"
                };
              }
              try {
                const result = await kit.contracts.getCard({ flowId, cardId, withRelationObjects: false });
                return { read: result } as BatchRead;
              } catch (error) {
                // Um card com erro não derruba o lote — vira entrada de erro
                // legível E entra na contagem: lote incompleto sai com exit 5,
                // nunca como leitura completa (ver EXIT_CODES.PARTIAL).
                errors += 1;
                firstError ??= error;
                if (isRateLimitError(error)) {
                  const waitMs = retryAfterMs(error);
                  aborted = {
                    reason: "RATE_LIMIT_BLOCK",
                    message:
                      "Teto de requisições da API estourado (429). A chave fica bloqueada por ~5 minutos e, " +
                      "enquanto isso, TODA leitura falha: o lote foi INTERROMPIDO para não queimar requisições " +
                      "e o tempo da execução. Espere o bloqueio passar e leia de novo SÓ os cards que faltaram.",
                    retryAfterSeconds:
                      waitMs !== undefined ? Math.round(waitMs / 1000) : RATE_LIMIT_BLOCK_FALLBACK_SECONDS
                  };
                }
                return { cardId: Number(cardId), error: describeError(error) };
              }
            }
          );
          // Card 1634130: e-mail dos usuários com UMA leitura de /user/by-company para o lote
          // inteiro, e só quando algum cartão lido tem responsável ou campo de usuário.
          const emails = cards.some((card) => isBatchRead(card) && cardHasUsers(card.read.raw))
            ? await loadEmails(kit)
            : undefined;
          const built: Array<Record<string, unknown>> = cards.map((card) =>
            isBatchRead(card)
              ? { ...buildLeanRead(card.read, request, profile, emails), checklists: readCardChecklists(card.read.raw) }
              : (card as Record<string, unknown>)
          );
          // Card 1597270: quem marcou cada item, com o nome (1 leitura de usuários para o lote).
          const allChecklists = built.flatMap((card) =>
            Array.isArray(card.checklists) ? (card.checklists as ReturnType<typeof readCardChecklists>) : []
          );
          const names = await checklistUserNames(kit, flowId, checkedByIds(allChecklists));
          for (const card of built) {
            if (!Array.isArray(card.checklists)) continue;
            if (profile !== "lean" && card.checklists.length === 0) {
              delete card.checklists;
              continue;
            }
            card.checklists = checklistViews(card.checklists as ReturnType<typeof readCardChecklists>, names);
          }
          const envelope = {
            count: built.length,
            ok: built.length - errors - notAttempted,
            errors,
            ...(notAttempted > 0 ? { notAttempted } : {}),
            ...(aborted ? { aborted } : {}),
            cards: profile === "lean" ? built.map((card) => dropEmpty(card)) : built
          };
          // `errors > 0 ? PARTIAL` mentia quando NADA foi lido (flow errado ⇒
          // 30 falhas com exit 5, que o contrato define como "parte passou").
          return withExitCode(
            envelope,
            exitCodeForBatch({ succeeded: envelope.ok, failed: errors + notAttempted, firstError })
          );
        }

        if (!options.cardId) {
          throw new CangeCliUsageError("Informe --card-id (ou --card-ids para lote).");
        }

        const fetched = await kit.contracts.getCard({
          flowId: options.flowId,
          cardId: options.cardId,
          withRelationObjects: false
        });
        // Card 1597270: o rascunho da etapa atual (o que a tela mostra preenchido antes do
        // mover; o GET /card não o traz) vence a passagem anterior do mesmo formulário.
        const { raw, draftTitles } = await withStepDraft(kit, options.cardId, fetched.raw);
        const result = { ...fetched, raw };
        const checklists = await cardChecklistViews(kit, flowId, raw);
        // Enxuto: `checklists` sempre (vazio = []); --full: só quando há (o formato completo é o de antes).
        const emails = cardHasUsers(result.raw) ? await loadEmails(kit) : undefined;
        const read = {
          ...buildLeanRead(result, request, profile, emails),
          ...(draftTitles.length > 0 ? { draft: draftTitles } : {}),
          ...(profile === "lean" || checklists.length > 0 ? { checklists } : {})
        };
        return profile === "lean" ? dropEmpty(read) : read;
      })
    );

  annotateCommand(command, {
    envelope:
      "Enxuto (padrão): { cardId, title, flowId, flowName, stepId, stepName, due (\"27/10/2026 00:00\", hora de Brasília, ou null), completedAt?, responsible ({id, name, email} ou null; e-mail ausente quando o usuário não tem, está bloqueado ou é bot), tags ([{id, name}], sem etiqueta = []), archived, complete, fields: [{id, title, value} | {id, title, cards: [{cardId, label}]} | {id, title, entries: [{entryId, label}]} | {id, title, users: [{id, name, email}]}], draft?: [títulos que estão no rascunho da etapa atual (vão no mover)], checklists: [{id, name, done, total, pending, items: [{id, description, checked, checkedBy?: {id, name}, updatedAt}], truncated?}] (sem checklist = []; até 60 itens no total, done/total/pending contam todos) } (users = campo de usuário/solicitante, com o e-mail; rich text em markdown; valor acima de 600 caracteres sai cortado com a dica do --fields; --fields \"<título>\" traz só esses campos, inteiros; --field-ids devolve o valor original). " +
      "Com --full: { cardId, title, flowId, flowName, stepId, stepName, createdAt, archived, complete, fieldValues, links?, registerLinks?, responsible? ({id, name, email}), userLinks?, draft?, checklists? } — com --card-ids: { count, ok, errors, notAttempted?, aborted?, cards: [<mesmo shape>; card que falhou vira {cardId, error}] }. Lote parcial sai com exit code 5; lote em que NADA foi lido sai com a categoria do erro (ex.: 4). Em 429 o lote PARA e o restante volta como notAttempted.",
    fieldsLocation:
      "fieldValues: chave = field id, valor = texto legível (multi-valor vira array). links: vínculos COMBO_BOX_FLOW_FIELD — [{cardId, label}] (acha os FILHOS de um pai). registerLinks: COMBO_BOX_REGISTER_FIELD — [{entryId, label}] (o entryId pronto p/ usar em campo de register de outro card). userLinks: campos de usuário (COMBO_BOX_USER_FIELD/REQUESTER_FIELD) — [{id, name, email}] (fieldValues continua com o nome). Campo E-mail múltiplo recebe vários e-mails separados por \";\"",
    example: 'card read --card-id 1223901 --fields "Valor,Data da ligação"  ·  card read --flow-id 22795 --card-ids 1223901,1223902'
  });
}

/**
 * Card 1597270: junta o rascunho da etapa atual ao cartão lido. O `GET /card` só traz
 * respostas enviadas; o rascunho (`GET /form/pre-answer`, o que a tela mostra preenchido) vem
 * à parte e, por campo, vence a passagem anterior do mesmo formulário. Falha na leitura do
 * rascunho não derruba a leitura do cartão (sai como antes). Só no cartão único: no lote
 * seria uma leitura a mais por cartão.
 */
async function withStepDraft(
  kit: CangeAgentKit,
  cardId: string,
  raw: unknown
): Promise<{ raw: unknown; draftTitles: string[] }> {
  const record = asRecord(raw);
  const step = currentStepOf(raw);
  if (!record || step.formId === undefined) return { raw, draftTitles: [] };
  let preRaw: unknown;
  try {
    // Sem `withNormalizeData`: no back ele quebra (500) com rascunho de campo de texto; o
    // rótulo da opção sai das `fields` da própria resposta (abaixo).
    preRaw = (await kit.contracts.getPreAnswer({ cardId, formId: step.formId }))?.raw;
  } catch {
    return { raw, draftTitles: [] };
  }
  const draft = realDraftOf(preRaw, step.formId);
  const labels = optionLabels(asRecord(preRaw)?.fields);
  const rows = toRecordArray(draft?.form_answer_fields)
    .filter((row) => !isDeleted(row))
    .map((row) => withOptionLabel(row, labels));
  if (!draft || rows.length === 0) return { raw, draftTitles: [] };
  const keyOf = (row: Record<string, unknown>) =>
    String(pickIdish(row, ["field_id", "id_field"]) ?? pickIdish(asRecord(row.field) ?? {}, ["id_field", "field_id", "id"]) ?? "");
  const keys = new Set(rows.map(keyOf));
  const answers = toRecordArray(record.form_answers).map((answer) =>
    String(answer.form_id ?? answer.id_form) === String(step.formId)
      ? { ...answer, form_answer_fields: toRecordArray(answer.form_answer_fields).filter((row) => !keys.has(keyOf(row))) }
      : answer
  );
  answers.push({ ...draft, form_answer_fields: rows });
  const titles: string[] = [];
  for (const row of rows) {
    const title = pickText(asRecord(row.field) ?? {}, ["title"]);
    if (title !== undefined && !titles.includes(title)) titles.push(title);
  }
  return { raw: { ...record, form_answers: answers }, draftTitles: titles };
}

/** Rótulo de cada opção dos campos do formulário (`fields[].options`), por campo e valor. */
function optionLabels(fields: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of toRecordArray(fields)) {
    const id = pickIdish(field, ["id_field", "id"]);
    if (id === undefined) continue;
    for (const option of toRecordArray(field.options)) {
      const value = pickText(option, ["value"]);
      const label = pickText(option, ["label", "title", "name"]);
      if (value !== undefined && label !== undefined) out.set(`${id}:${value}`, label);
    }
  }
  return out;
}

/** O rascunho vem cru (sem `valueString`): campo de opção ganha o rótulo, como a tela mostra. */
function withOptionLabel(row: Record<string, unknown>, labels: Map<string, string>): Record<string, unknown> {
  if (pickText(row, ["valueString"]) !== undefined) return row;
  const id = pickIdish(row, ["field_id", "id_field"]) ?? pickIdish(asRecord(row.field) ?? {}, ["id_field", "id"]);
  const value = pickText(row, ["value"]);
  const label = id !== undefined && value !== undefined ? labels.get(`${id}:${value}`) : undefined;
  return label !== undefined ? { ...row, valueString: label } : row;
}

/** Monta a visão enxuta a partir do envelope do getCard (single e lote usam o mesmo). */
function buildLeanRead(
  result: { raw: unknown; summary: unknown },
  request: FieldRequest | undefined,
  profile: OutputProfile = "full",
  emails?: UserEmailDirectory
): Record<string, unknown> {
  const s = result.summary as Record<string, unknown>;
  const extracted = extractValuesAndLinks(result.raw);
  if (profile === "lean") {
    return buildAgentRead(s, extracted, request, result.raw, emails);
  }
  const requestedFieldIds = request?.ids ?? [];

  // Preferência: valores agregados do raw (multi-valor vira array, deletado
  // sai); fallback no summary legado quando o raw não tiver form_answers.
  let fieldValues =
    extracted.fieldValues ??
    ((s.fieldValues ?? s.fields ?? {}) as Record<string, unknown>);
  // Card 1608269: campo checklist sai como [{description, checked}]; --field-ids, o original.
  if (request?.mode !== "original") fieldValues = withCheckListViews(fieldValues, extracted.checkListIds);

  if (requestedFieldIds.length > 0) {
    const filtered: Record<string, unknown> = {};
    for (const id of requestedFieldIds) {
      filtered[id] = id in fieldValues ? fieldValues[id] : null;
    }
    fieldValues = filtered;
  } else {
    // Cap de campo gigante (só quando NÃO foi pedido campo específico): um
    // rich-text com ata de reunião inteira (14KB, caso real do card 1079918)
    // dominava o digest e era relido a cada turno do agente. Pedir o campo
    // explicitamente (--field-ids) devolve o valor completo.
    fieldValues = capOversizedFieldValues(fieldValues);
  }

  // Card 1634130: só chaves novas, e só quando há o que mostrar (o formato de antes fica igual).
  const responsible = cardStateOf(result.raw, emails).responsible;
  const userLinks = userLinksWithEmail(extracted.userLinks, emails);
  return {
    cardId: s.cardId ?? s.id_card,
    title: s.title,
    flowId: s.flowId ?? s.flow_id,
    flowName: s.flowName,
    stepId: s.currentStepId ?? s.step_id,
    stepName: s.stepName,
    createdAt: s.createdAt,
    archived: s.archived,
    complete: s.complete,
    fieldValues,
    ...(extracted.links && Object.keys(extracted.links).length > 0
      ? { links: extracted.links }
      : {}),
    ...(extracted.registerLinks && Object.keys(extracted.registerLinks).length > 0
      ? { registerLinks: extracted.registerLinks }
      : {}),
    ...(responsible !== null ? { responsible } : {}),
    ...(userLinks ? { userLinks } : {})
  };
}

/**
 * Rodada 5 (saída enxuta, padrão): o TÍTULO de cada campo vem junto do valor (o
 * agente rodava `map` só para saber o que era `fieldValues[381929]`), o vínculo
 * aparece uma vez só, dentro do campo (antes o rótulo vinha em `fieldValues` E em
 * `links`), e rich text vira markdown com os links preservados antes do corte.
 * `--field-ids` devolve o valor ORIGINAL (sem converter nem cortar): é o que se
 * usa para reescrever um campo.
 */
function buildAgentRead(
  s: Record<string, unknown>,
  extracted: ExtractedCard,
  request: FieldRequest | undefined,
  raw: unknown,
  emails?: UserEmailDirectory
): Record<string, unknown> {
  const values: Record<string, unknown> =
    extracted.fieldValues ?? ((s.fieldValues ?? s.fields ?? {}) as Record<string, unknown>);
  const titles = { ...(request?.titles ?? {}), ...(extracted.fieldTitles ?? {}) };
  const links = extracted.links ?? {};
  const registerLinks = extracted.registerLinks ?? {};
  const userLinks = userLinksWithEmail(extracted.userLinks, emails) ?? {};
  const requested = request !== undefined && request.ids.length > 0;

  const order: string[] = requested
    ? request.ids
    : Array.from(new Set([...Object.keys(values), ...Object.keys(links), ...Object.keys(registerLinks)]));

  const fields = order.map((fieldId) => {
    const entry: Record<string, unknown> = {
      id: /^\d+$/.test(fieldId) ? Number(fieldId) : fieldId,
      title: titles[fieldId]
    };
    if (links[fieldId]) {
      entry.cards = links[fieldId];
    } else if (registerLinks[fieldId]) {
      entry.entries = registerLinks[fieldId];
    } else if (userLinks[fieldId]) {
      // Card 1634130: campo de usuário com o e-mail junto do nome (mesmo molde de cards/entries).
      entry.users = userLinks[fieldId];
    } else {
      const value = fieldId in values ? values[fieldId] : null;
      if (requested && request.mode === "original") {
        entry.value = value;
      } else if (extracted.checkListIds?.has(fieldId)) {
        // Card 1608269: campo checklist = [{description, checked}] na ordem da tela.
        entry.value = checkListView(value);
      } else {
        // C4: sem --fields o valor longo é cortado em 600 caracteres; com --fields sai inteiro.
        const readable = readableValue(value, requested ? undefined : cutHint(fieldId, titles[fieldId]));
        entry.value = readable.value;
        // R5-KR-07: o valor convertido de HTML para markdown vem MARCADO. Gravar o
        // markdown de volta num campo rich text mostraria `[texto](url)` literal:
        // antes de reescrever, o agente busca o original com `--field-ids`.
        if (readable.converted) entry.format = "markdown";
      }
    }
    return entry;
  });

  // v9 (g, conversas 857 e runs 1125/1126): vencimento, responsável e etiquetas SEMPRE
  // presentes (null e [] querem dizer vazio), para o agente não confundir vazio com não lido.
  // O dropEmpty não tira null nem [] no primeiro nível.
  const state = cardStateOf(raw, emails);
  return {
    cardId: s.cardId ?? s.id_card,
    title: s.title,
    flowId: s.flowId ?? s.flow_id,
    flowName: s.flowName,
    stepId: s.currentStepId ?? s.step_id,
    stepName: s.stepName,
    createdAt: s.createdAt,
    due: state.due === null ? null : dueLabel(state.due),
    completedAt: s.completedAt,
    responsible: state.responsible,
    tags: state.tags,
    archived: s.archived,
    complete: s.complete,
    fields
  };
}

/**
 * Valor legível: HTML vira markdown e o que passa do teto é cortado com marcador.
 * `converted` diz se algum item veio de HTML (o campo sai com `format: "markdown"`).
 */
function readableValue(value: unknown, hint: string | undefined): { value: unknown; converted: boolean } {
  let converted = false;
  const one = (item: unknown): unknown => {
    if (typeof item !== "string") return item;
    const isHtml = looksLikeHtml(item);
    if (isHtml) converted = true;
    const text = isHtml ? htmlToMarkdown(item) : item;
    if (hint === undefined || text.length <= LEAN_FIELD_VALUE_CAP) return text;
    return `${text.slice(0, LEAN_FIELD_VALUE_CAP)}${TRUNCATED_VALUE_MARKER} use ${hint} para ler inteiro)`;
  };
  const out = Array.isArray(value) ? value.map(one) : one(value);
  return { value: out, converted };
}

/**
 * C4 (card #1367459): teto do valor no padrão enxuto. Ler o cartão era 8% do custo
 * em produção, com 62 releituras do mesmo cartão: o rich text inteiro (ata de
 * reunião) ia junto em cada uma. O inteiro vem com `--fields "<título>"`.
 */
const LEAN_FIELD_VALUE_CAP = 600;

/** `--fields "<título>"` (ou o id, quando o título falta ou tem aspas/vírgula). */
function cutHint(fieldId: string, title: string | undefined): string {
  const key = title && !/[",]/.test(title) ? title : fieldId;
  return `--fields "${key}"`;
}

/**
 * Resolve `--fields` (título, id ou hash, como nas escritas) e `--field-ids` (ids).
 * `--fields` consulta os campos do fluxo uma vez (também no lote).
 */
async function resolveFieldRequest(
  kit: { contracts: { getFieldsByFlow: (input: { flowId: string | number }) => Promise<{ fields: NormalizedField[] }> } },
  flowId: string,
  options: CardReadOptions
): Promise<FieldRequest | undefined> {
  const split = (text: string | undefined): string[] =>
    (text ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  const keys = split(options.fields);
  const fieldIds = split(options.fieldIds);
  if (keys.length > 0 && fieldIds.length > 0) {
    throw new CangeCliUsageError(
      "Use --fields (valor legível, inteiro) OU --field-ids (valor original, para reescrever), não os dois."
    );
  }
  if (fieldIds.length > 0) return { ids: fieldIds, mode: "original", titles: {} };
  if (keys.length === 0) return undefined;

  const { fields } = await kit.contracts.getFieldsByFlow({ flowId });
  const ids: string[] = [];
  const titles: Record<string, string> = {};
  const unknown: string[] = [];
  for (const key of keys) {
    const hits = matchFieldsByKey(key, fields);
    if (hits.length === 0) {
      unknown.push(key);
      continue;
    }
    for (const field of hits) {
      const id = String(field.id ?? field.name);
      if (!ids.includes(id)) ids.push(id);
      if (field.title) titles[id] = field.title;
    }
  }
  if (unknown.length > 0) {
    throw new CangeCliUsageError(
      `Campo ${unknown.map((key) => `"${key}"`).join(", ")} não existe no fluxo ${flowId} (campos: ${listFieldTitles(fields)}).`
    );
  }
  return { ids, mode: "readable", titles };
}

/**
 * Cap por CAMPO no digest do card read: valores string acima de 2.000 chars são
 * truncados com marcador dizendo como obter o inteiro (`--field-ids <id>`).
 * Multi-valor (array) tem cada item capado individualmente.
 */
const FIELD_VALUE_CAP = 2_000;

function capOversizedFieldValues(fieldValues: Record<string, unknown>): Record<string, unknown> {
  const capOne = (fieldId: string, value: unknown): unknown => {
    if (typeof value !== "string" || value.length <= FIELD_VALUE_CAP) return value;
    return (
      value.slice(0, FIELD_VALUE_CAP) +
      ` […truncado ${value.length - FIELD_VALUE_CAP} chars — use --field-ids ${fieldId} p/ o valor completo]`
    );
  };
  const out: Record<string, unknown> = {};
  for (const [fieldId, value] of Object.entries(fieldValues)) {
    out[fieldId] = Array.isArray(value)
      ? value.map((item) => capOne(fieldId, item))
      : capOne(fieldId, value);
  }
  return out;
}

function parseRps(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_READ_RPS;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new CangeCliUsageError(`--rps inválido: "${raw}" (esperado número > 0).`);
  }
  if (value > BACKEND_READ_RPS_LIMIT) {
    throw new CangeCliUsageError(
      `--rps ${value} passa do teto de leitura do backend (${BACKEND_READ_RPS_LIMIT} req/s) — estourar bloqueia a chave por ~5 minutos.`
    );
  }
  return value;
}

function describeError(error: unknown): string {
  if (error instanceof CangeError && error.status !== undefined) {
    return `[${error.status}] ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

interface CardLink {
  cardId: number | string;
  label?: string;
}

interface RegisterLink {
  entryId: number;
  label?: string;
}

interface ExtractedCard {
  fieldValues?: Record<string, unknown>;
  /** Card 1608269: campos CHECK_LIST_FIELD (o valor em `fieldValues` são as linhas JSON, na ordem do index). */
  checkListIds?: Set<string>;
  /** Rodada 5: título de cada campo (do `field` do raw), para a saída enxuta. */
  fieldTitles?: Record<string, string>;
  links?: Record<string, CardLink[]>;
  registerLinks?: Record<string, RegisterLink[]>;
  /** Card 1634130: campos de usuário (`value` = id do usuário, `valueString` = nome). */
  userLinks?: Record<string, UserRef[]>;
}

/**
 * Reconstrói valores e vínculos direto do raw do card: agrega multi-valor,
 * filtra respostas/answer-fields deletados (`deleted === "S"`) e materializa os
 * COMBO_BOX_FLOW_FIELD como `{cardId, label}` (value = id do card apontado,
 * valueString = título dele).
 */
function extractValuesAndLinks(raw: unknown): ExtractedCard {
  const record = asRecord(raw);
  const formAnswers = record ? toRecordArray(record.form_answers) : [];
  if (formAnswers.length === 0) return {};

  const valuesByField = new Map<string, unknown[]>();
  const titlesByField = new Map<string, string>();
  const linksByField = new Map<string, CardLink[]>();
  const registerLinksByField = new Map<string, RegisterLink[]>();
  /** Checklist: as linhas da resposta mais nova que traz o campo (a lista é trocada inteira a cada gravação). */
  const checkListByField = new Map<string, { answer: number; rows: Array<{ index: number; value: string }> }>();
  const userLinksByField = new Map<string, UserRef[]>();

  for (const [answerOrder, answer] of formAnswers.entries()) {
    if (isDeleted(answer)) continue;
    const answerRank = Number(answer.id_form_answer ?? answer.id ?? 0) || answerOrder;
    for (const answerField of toRecordArray(answer.form_answer_fields)) {
      if (isDeleted(answerField)) continue;

      const field = asRecord(answerField.field);
      const fieldId = pickIdish(answerField, ["field_id", "id_field", "id"]) ?? pickIdish(field ?? {}, ["id_field", "field_id", "id"]);
      if (fieldId === undefined) continue;
      const key = String(fieldId);
      const fieldTitle = field ? pickText(field, ["title"]) : undefined;
      if (fieldTitle !== undefined && !titlesByField.has(key)) titlesByField.set(key, fieldTitle);

      if (field && String(field.type ?? "").toUpperCase() === "CHECK_LIST_FIELD") {
        const line = pickText(answerField, ["value"]) ?? pickText(answerField, ["valueString", "value_string"]);
        if (line === undefined) continue;
        const current = checkListByField.get(key);
        const row = { index: Number(answerField.index ?? 0) || 0, value: line };
        if (!current || answerRank > current.answer) checkListByField.set(key, { answer: answerRank, rows: [row] });
        else if (answerRank === current.answer) current.rows.push(row);
        continue;
      }

      const valueString = pickText(answerField, ["valueString", "value_string"]);
      const rawValue = pickText(answerField, ["value"]);
      const display = valueString ?? rawValue;
      if (display !== undefined) {
        const bucket = valuesByField.get(key) ?? [];
        bucket.push(display);
        valuesByField.set(key, bucket);
      }

      const fieldType = field ? String(field.type ?? "") : "";
      if (fieldType === "COMBO_BOX_FLOW_FIELD" && rawValue !== undefined && /^\d+$/.test(String(rawValue))) {
        const bucket = linksByField.get(key) ?? [];
        bucket.push({
          cardId: Number(rawValue),
          ...(valueString !== undefined ? { label: valueString } : {})
        });
        linksByField.set(key, bucket);
      }
      // 5.1 (retro runs 16-19): o id da ENTRADA do cadastro (value numérico do
      // COMBO_BOX_REGISTER_FIELD) era invisível — 3 de 4 runs queimaram passos
      // parseando o raw para achá-lo (é o que o card create exige no campo de
      // register). Agora sai pronto em `registerLinks`.
      if (fieldType === "COMBO_BOX_REGISTER_FIELD" && rawValue !== undefined && /^\d+$/.test(String(rawValue))) {
        const bucket = registerLinksByField.get(key) ?? [];
        bucket.push({
          entryId: Number(rawValue),
          ...(valueString !== undefined ? { label: valueString } : {})
        });
        registerLinksByField.set(key, bucket);
      }
      if (USER_FIELD_TYPES.has(fieldType) && rawValue !== undefined && /^\d+$/.test(String(rawValue))) {
        const bucket = userLinksByField.get(key) ?? [];
        bucket.push({
          id: Number(rawValue),
          ...(valueString !== undefined ? { name: valueString } : {})
        });
        userLinksByField.set(key, bucket);
      }
    }
  }

  if (
    valuesByField.size === 0 &&
    linksByField.size === 0 &&
    registerLinksByField.size === 0 &&
    userLinksByField.size === 0 &&
    checkListByField.size === 0
  ) {
    return {};
  }

  const fieldValues: Record<string, unknown> = {};
  for (const [key, values] of valuesByField) {
    fieldValues[key] = values.length === 1 ? values[0] : values;
  }
  for (const [key, { rows }] of checkListByField) {
    fieldValues[key] = [...rows].sort((a, b) => a.index - b.index).map((row) => row.value);
  }
  const links: Record<string, CardLink[]> = {};
  for (const [key, list] of linksByField) {
    links[key] = list;
  }
  const registerLinks: Record<string, RegisterLink[]> = {};
  for (const [key, list] of registerLinksByField) {
    registerLinks[key] = list;
  }

  return {
    fieldValues: Object.keys(fieldValues).length > 0 ? fieldValues : undefined,
    ...(checkListByField.size > 0 ? { checkListIds: new Set(checkListByField.keys()) } : {}),
    fieldTitles: titlesByField.size > 0 ? Object.fromEntries(titlesByField) : undefined,
    links: Object.keys(links).length > 0 ? links : undefined,
    registerLinks: Object.keys(registerLinks).length > 0 ? registerLinks : undefined,
    userLinks: userLinksByField.size > 0 ? Object.fromEntries(userLinksByField) : undefined
  };
}

/** Card 1608269: campos checklist como `[{description, checked}]` (os outros como vieram). */
function withCheckListViews(fieldValues: Record<string, unknown>, ids: Set<string> | undefined): Record<string, unknown> {
  if (!ids || ids.size === 0) return fieldValues;
  const out = { ...fieldValues };
  for (const id of ids) {
    if (id in out) out[id] = checkListView(out[id]);
  }
  return out;
}

/** Campos que guardam o id de um usuário da empresa (a tela mostra o nome). */
const USER_FIELD_TYPES = new Set(["COMBO_BOX_USER_FIELD", "REQUESTER_FIELD"]);

function userLinksWithEmail(
  userLinks: Record<string, UserRef[]> | undefined,
  emails: UserEmailDirectory | undefined
): Record<string, UserRef[]> | undefined {
  if (!userLinks || Object.keys(userLinks).length === 0) return undefined;
  const out: Record<string, UserRef[]> = {};
  for (const [fieldId, users] of Object.entries(userLinks)) {
    out[fieldId] = users.map((user) => withEmail(user, emails));
  }
  return out;
}

/** O cartão mostra algum usuário (responsável ou campo de usuário preenchido)? */
export function cardHasUsers(raw: unknown): boolean {
  if (cardStateOf(raw).responsible !== null) return true;
  const userLinks = extractValuesAndLinks(raw).userLinks;
  return userLinks !== undefined && Object.keys(userLinks).length > 0;
}

function loadEmails(kit: CangeAgentKit): Promise<UserEmailDirectory | undefined> {
  return loadUserEmailDirectory(() => kit.contracts.listCompanyUsers());
}

interface BatchRead {
  read: { raw: unknown; summary: unknown };
}

function isBatchRead(value: unknown): value is BatchRead {
  return value !== null && typeof value === "object" && "read" in value;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function toRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined)
    : [];
}

function isDeleted(record: Record<string, unknown>): boolean {
  return typeof record.deleted === "string" && record.deleted.trim().toUpperCase() === "S";
}

function pickIdish(record: Record<string, unknown>, keys: string[]): number | string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function pickText(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

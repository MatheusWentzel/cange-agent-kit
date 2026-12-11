import type { Command } from "commander";

import { CangeCliUsageError, CangeError, CangeValidationError } from "../../client/errors.js";
import type { CangeAgentKit } from "../../index.js";
import {
  findChecklistItem,
  normalizeChecklistText,
  readCardChecklists,
  type CardChecklist
} from "../../utils/cardChecklists.js";
import { annotateCommand } from "../command-metadata.js";
import { createCommandAction, withExitCode } from "../context.js";
import { EXIT_CODES } from "../exit-codes.js";
import { authOnce, requireCardId, resolveWriteFlowId } from "../write-support.js";

/**
 * Card 1597270: checklist do CARTÃO (aba "Checklists" do CardV2), para o agente deixar as
 * pendências como itens que o revisor marca na tela, e ler de volta quem marcou (`card read`).
 *
 *   cange card checklist add   --card-id N --name "Pendências da IA" --item "texto" [--item ...]
 *   cange card checklist check --card-id N --item "<id, descrição ou trecho>" [--checklist "<nome>"] [--uncheck]
 *
 * Não é o campo CHECK_LIST_FIELD de formulário (esse grava pelo `update-values --set`, com a
 * mescla pela descrição do card 1608269: `utils/checkListField.ts`).
 * Excluir checklist ou item não é exposto.
 */

interface BaseOptions {
  cardId?: string;
  flowId?: string;
  dryRun?: boolean;
}

interface AddOptions extends BaseOptions {
  name?: string;
  item?: string[];
}

interface CheckOptions extends BaseOptions {
  item?: string;
  checklist?: string;
  uncheck?: boolean;
}

/** Teto de itens por comando (pendências de um cartão, não importação). */
const MAX_ITEMS = 50;
/** Teto do texto de um item (o checklist é para itens curtos, a tela mostra numa linha). */
const MAX_ITEM_LENGTH = 500;

function collect(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

export function registerCardChecklistCommands(cardCommand: Command): void {
  const checklist = cardCommand
    .command("checklist")
    .description("Checklist do cartão (aba Checklists da tela): card checklist add (criar e acrescentar itens) e card checklist check (marcar item)");

  const add = checklist
    .command("add")
    .description(
      "MUTAÇÃO: cria um checklist no cartão (ou usa o de mesmo nome) e acrescenta itens. Idempotente: repetir não duplica checklist nem item"
    )
    .option("--card-id <id>", "Cartão (número ou link)")
    .option("--flow-id <id>", "Fluxo do cartão (opcional: vem do link do cartão ou do ambiente do run)")
    .option("--name <nome>", 'Nome do checklist (ex.: "Pendências da IA"); o mesmo nome reaproveita o checklist')
    .option("--item <texto>", "Item (repetível): --item \"Falta a NF\" --item \"Valor divergente\"", collect)
    .option("--dry-run", "Mostra o que seria criado/acrescentado, sem gravar")
    .action(
      createCommandAction(async ({ kit, ensureAuth }, options: AddOptions) => runAdd(kit, authOnce(kit, ensureAuth), options))
    );
  annotateCommand(add, {
    mutates: true,
    envelope:
      "{ ok, cardId, flowId, checklist: {id, name}, created (checklist novo?), added: [itens gravados], skipped: [itens que já existiam], summary }. --dry-run: { dryRun, executed:false, checklist, created, added, skipped }",
    fieldsLocation:
      "Checklist pelo nome (sem diferença de maiúscula e espaços). Item já existente (mesma descrição) vai para skipped. Itens novos entram no fim, desmarcados.",
    example: 'card checklist add --card-id 1596075 --name "Pendências da IA" --item "Boleto sem código de barras" --item "Valor diverge da NF"'
  });

  const check = checklist
    .command("check")
    .description("MUTAÇÃO: marca (ou desmarca com --uncheck) um item do checklist do cartão")
    .option("--card-id <id>", "Cartão (número ou link)")
    .option("--flow-id <id>", "Fluxo do cartão (opcional: vem do link do cartão ou do ambiente do run)")
    .option("--item <ref>", "Item: id, descrição exata ou trecho único da descrição")
    .option("--checklist <nome>", "Só procura neste checklist (quando o cartão tem mais de um)")
    .option("--uncheck", "Desmarca em vez de marcar")
    .option("--dry-run", "Mostra o item e o estado final, sem gravar")
    .action(
      createCommandAction(async ({ kit, ensureAuth }, options: CheckOptions) =>
        runCheck(kit, authOnce(kit, ensureAuth), options)
      )
    );
  annotateCommand(check, {
    mutates: true,
    envelope:
      "{ ok, cardId, flowId, checklist: {id, name}, item: {id, description}, checked, unchanged?, summary }. Item ambíguo ou inexistente: erro com candidates [{id, description, checklist}]. --dry-run: { dryRun, executed:false, checklist, item, checked }",
    fieldsLocation: "Item por id, depois descrição exata, depois trecho único (sem diferença de maiúscula e espaços).",
    example: 'card checklist check --card-id 1596075 --item "Boleto sem código"'
  });
}

async function readChecklists(
  kit: CangeAgentKit,
  auth: () => Promise<unknown>,
  flowId: string,
  cardId: string
): Promise<CardChecklist[]> {
  await auth();
  const card = await kit.contracts.getCard({ flowId, cardId, withRelationObjects: false });
  return readCardChecklists(card.raw);
}

async function runAdd(kit: CangeAgentKit, auth: () => Promise<unknown>, options: AddOptions): Promise<unknown> {
  const cardId = requireCardId(options.cardId, "card checklist add");
  const flowId = resolveWriteFlowId(options.flowId);
  const name = (options.name ?? "").trim();
  if (name === "") {
    throw new CangeCliUsageError('Informe o nome do checklist: --name "Pendências da IA".');
  }
  const wanted = uniqueItems(options.item ?? []);
  if (wanted.length === 0) {
    throw new CangeCliUsageError('Informe pelo menos um item: --item "texto" (repetível).');
  }
  if (wanted.length > MAX_ITEMS) {
    throw new CangeCliUsageError(`No máximo ${MAX_ITEMS} itens por comando (recebi ${wanted.length}).`);
  }
  const tooLong = wanted.find((item) => item.length > MAX_ITEM_LENGTH);
  if (tooLong) {
    throw new CangeCliUsageError(
      `Item com mais de ${MAX_ITEM_LENGTH} caracteres: "${tooLong.slice(0, 60)}…". Resuma; o detalhe vai num comentário.`
    );
  }

  const checklists = await readChecklists(kit, auth, flowId, cardId);
  const existing = checklists.find((entry) => normalizeChecklistText(entry.name) === normalizeChecklistText(name));
  const known = new Set((existing?.items ?? []).map((item) => normalizeChecklistText(item.description)));
  const added = wanted.filter((item) => !known.has(normalizeChecklistText(item)));
  const skipped = wanted.filter((item) => known.has(normalizeChecklistText(item)));
  const created = existing === undefined;
  const target = { id: existing?.id ?? null, name: existing?.name ?? name };

  if (options.dryRun) {
    return { dryRun: true, executed: false, cardId: Number(cardId), flowId: Number(flowId), checklist: target, created, added, skipped };
  }

  if (!existing) {
    const nextIndex = checklists.reduce((max, entry) => Math.max(max, entry.index), 0) + 1;
    const result = await kit.contracts.createChecklist({
      flowId: Number(flowId),
      cardId: Number(cardId),
      name,
      index: nextIndex,
      items: added.map((description, position) => ({ description, index: position + 1, checked: "N" as const }))
    });
    return {
      ok: true,
      cardId: Number(cardId),
      flowId: Number(flowId),
      checklist: { id: result.checklistId ?? null, name },
      created: true,
      added,
      skipped,
      summary: `Cartão ${cardId}: checklist "${name}" criado com ${added.length} ${added.length === 1 ? "item" : "itens"}.`
    };
  }

  const startIndex = existing.items.reduce((max, item) => Math.max(max, item.index), 0);
  const done: string[] = [];
  for (const [position, description] of added.entries()) {
    try {
      await kit.contracts.addChecklistItem({
        checklistId: existing.id,
        flowId: Number(flowId),
        cardId: Number(cardId),
        description,
        index: startIndex + position + 1,
        checked: "N"
      });
      done.push(description);
    } catch (error) {
      if (done.length === 0) throw error;
      return withExitCode(
        {
          ok: false,
          partial: true,
          cardId: Number(cardId),
          checklist: { id: existing.id, name: existing.name },
          added: done,
          skipped,
          failed: added.slice(position),
          error: error instanceof CangeError || error instanceof Error ? error.message : String(error),
          warning: "Parte dos itens foi gravada e parte NÃO. Repita o mesmo comando: o que já existe é pulado."
        },
        EXIT_CODES.PARTIAL
      );
    }
  }
  return {
    ok: true,
    cardId: Number(cardId),
    flowId: Number(flowId),
    checklist: { id: existing.id, name: existing.name },
    created: false,
    added: done,
    skipped,
    summary:
      done.length > 0
        ? `Cartão ${cardId}: ${done.length} ${done.length === 1 ? "item acrescentado" : "itens acrescentados"} em "${existing.name}"${
            skipped.length > 0 ? ` (${skipped.length} já existia${skipped.length === 1 ? "" : "m"})` : ""
          }.`
        : `Cartão ${cardId}: nada a acrescentar em "${existing.name}" (todos os itens já existiam).`
  };
}

async function runCheck(kit: CangeAgentKit, auth: () => Promise<unknown>, options: CheckOptions): Promise<unknown> {
  const cardId = requireCardId(options.cardId, "card checklist check");
  const flowId = resolveWriteFlowId(options.flowId);
  const ref = (options.item ?? "").trim();
  if (ref === "") {
    throw new CangeCliUsageError('Informe o item: --item "<id, descrição ou trecho>".');
  }

  let checklists = await readChecklists(kit, auth, flowId, cardId);
  if (checklists.length === 0) {
    throw new CangeValidationError(
      `O cartão ${cardId} não tem checklist. Crie com cange card checklist add --card-id ${cardId} --name "<nome>" --item "<texto>".`,
      { code: "CHECKLIST_NOT_FOUND" }
    );
  }
  if (options.checklist !== undefined) {
    const wanted = normalizeChecklistText(options.checklist);
    const only = checklists.filter((entry) => normalizeChecklistText(entry.name) === wanted);
    if (only.length === 0) {
      throw new CangeValidationError(
        `Checklist "${options.checklist}" não existe no cartão ${cardId} (checklists: ${checklists.map((entry) => `"${entry.name}"`).join(", ")}).`,
        { code: "CHECKLIST_NOT_FOUND" }
      );
    }
    checklists = only;
  }

  const match = findChecklistItem(checklists, ref);
  if (match.kind !== "found") {
    const ambiguous = match.kind === "ambiguous";
    throw new CangeValidationError(
      ambiguous
        ? `"${ref}" bate com mais de um item. Use o id do item (ou a descrição inteira).`
        : `Nenhum item do checklist bate com "${ref}". Use o id ou a descrição de um dos candidatos.`,
      {
        code: ambiguous ? "CHECKLIST_ITEM_AMBIGUOUS" : "CHECKLIST_ITEM_NOT_FOUND",
        details: { candidates: match.candidates.slice(0, 30) }
      }
    );
  }

  const { checklist, item } = match;
  const checked = options.uncheck !== true;
  const base = {
    cardId: Number(cardId),
    flowId: Number(flowId),
    checklist: { id: checklist.id, name: checklist.name },
    item: { id: item.id, description: item.description },
    checked
  };
  if (options.dryRun) {
    return { dryRun: true, executed: false, ...base, ...(item.checked === checked ? { unchanged: true } : {}) };
  }
  if (item.checked === checked) {
    // Regravar trocaria o "quem marcou" (`user_id_last_check`) pelo agente: não grava.
    return {
      ok: true,
      ...base,
      unchanged: true,
      summary: `Item "${item.description}" já estava ${checked ? "marcado" : "desmarcado"}; nada gravado.`
    };
  }
  await kit.contracts.updateChecklistItem({
    idChecklistItem: item.id,
    checklistId: checklist.id,
    flowId: Number(flowId),
    cardId: Number(cardId),
    // O back regrava descrição e posição: vão os valores atuais do item.
    hash: item.hash,
    description: item.description,
    index: item.index,
    checked: checked ? "S" : "N"
  });
  return {
    ok: true,
    ...base,
    summary: `Item "${item.description}" ${checked ? "marcado" : "desmarcado"} em "${checklist.name}".`
  };
}

/** Itens aparados, sem vazio e sem repetição dentro do próprio comando. */
function uniqueItems(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const text = entry.trim().replace(/\s+/g, " ");
    if (text === "") continue;
    const key = normalizeChecklistText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

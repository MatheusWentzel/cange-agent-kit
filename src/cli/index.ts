#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { Command } from "commander";

import { CangeCliUsageError } from "../client/errors.js";
import { createCliPrinter } from "../utils/output.js";
import {
  DISCOVERY_HINT,
  explainExcessArguments,
  explainMissingMandatory,
  explainUnknownCommand,
  explainUnknownOption,
  unknownOptionFlag,
  type UsageExplanation
} from "./command-suggest.js";
import { exitCodeForError } from "./exit-codes.js";
import { resolveOutputMode } from "./output-mode.js";
import { registerArtifactPublishCommand } from "./commands/artifact-publish.js";
import { registerArtifactListCommand } from "./commands/artifact-list.js";
import { registerArtifactGetCommand } from "./commands/artifact-get.js";
import { registerDocumentCommands } from "./commands/document.js";
import { registerAgentHeadCommands } from "./commands/agent-head.js";
import { registerAccessCommands, registerCatalogCommand } from "./commands/access.js";
import { registerRoutineCommands } from "./commands/routine-propose.js";
import { registerAttachmentDownloadCommand } from "./commands/attachment-download.js";
import { registerAttachmentLinkCardCommand } from "./commands/attachment-link-card.js";
import { registerAttachmentLinkFieldCommand } from "./commands/attachment-link-field.js";
import { registerAttachmentListCommand } from "./commands/attachment-list.js";
import { registerAttachmentUploadCommand } from "./commands/attachment-upload.js";
import { registerToolCallCommand } from "./commands/tool-call.js";
import { registerToolProposeCommand } from "./commands/tool-propose.js";
import { registerAuthCommand } from "./commands/auth.js";
import { registerCardAddChildCommand } from "./commands/card-add-child.js";
import { registerCardChecklistCommands } from "./commands/card-checklist.js";
import { registerCardAddLabelCommand } from "./commands/card-add-label.js";
import { registerCardCommentCreateCommand } from "./commands/card-comment-create.js";
import { registerCardRelationshipCommand } from "./commands/card-relationship.js";
import { registerCardCommentListCommand } from "./commands/card-comment-list.js";
import { registerCardCreateCommand } from "./commands/card-create.js";
import { registerCardGetCommand } from "./commands/card-get.js";
import { registerCardReadCommand } from "./commands/card-read.js";
import { registerCardEmailsCommand } from "./commands/card-emails.js";
import { registerCardWhatsappCommand } from "./commands/card-whatsapp.js";
import { registerCardHistoryCommand } from "./commands/card-history.js";
import { registerCardMoveCommand } from "./commands/card-move.js";
import { registerCardMoveStepCommand } from "./commands/card-move-step.js";
import { registerCardMoveStepWithValuesCommand } from "./commands/card-move-step-with-values.js";
import { registerCardUpdateCommand } from "./commands/card-update.js";
import { registerCardUpdateValuesCommand } from "./commands/card-update-values.js";
import { registerCardsAggregateCommands } from "./commands/cards-aggregate.js";
import { registerCardsListCommand } from "./commands/cards-list.js";
import { registerFieldsByFlowCommand } from "./commands/fields-by-flow.js";
import { registerFieldsByRegisterCommand } from "./commands/fields-by-register.js";
import { registerTemplateFlowCreateCommand } from "./commands/field-template-flow.js";
import { registerTemplateRegisterCreateCommand } from "./commands/field-template-register.js";
import { registerTemplateStepMoveCommand } from "./commands/field-template-step-move.js";
import { registerFlowBuildFieldCommands } from "./commands/flow-build/field.js";
import { registerFlowBuildConditionalCommands } from "./commands/flow-build/conditional.js";
import { registerFlowBuildFieldTypesCommand } from "./commands/flow-build/field-types.js";
import { registerFlowBuildFlowCommands } from "./commands/flow-build/flow.js";
import { registerFlowBuildPingCommand } from "./commands/flow-build/ping.js";
import { registerFlowBuildStepCommands } from "./commands/flow-build/step.js";
import { registerFlowBuildStepRelationshipCommands } from "./commands/flow-build/step-relationship.js";
import { registerFlowGetCommand } from "./commands/flow-get.js";
import { registerFlowQueryCommand } from "./commands/flow-query.js";
import { registerFlowViewsListCommand } from "./commands/flow-views-list.js";
import { registerActivityCardCommand, registerActivityFlowCommand } from "./commands/activity.js";
import { registerIndicatorGetCommand, registerIndicatorListCommand } from "./commands/indicator.js";
import { registerGuideCommand } from "./commands/guide.js";
import { registerMapCommand } from "./commands/map.js";
import { registerManifestCommand } from "./commands/manifest.js";
import { registerMyFlowsCommand } from "./commands/my-flows.js";
import { registerMyRegistersCommand } from "./commands/my-registers.js";
import { registerMyTasksCommand } from "./commands/my-tasks.js";
import { registerNotificationReadCommand } from "./commands/notification-read.js";
import { registerNotificationsCommand } from "./commands/notifications.js";
import { registerRecipeCommand } from "./commands/recipe.js";
import { registerRegisterCreateCommand } from "./commands/register-create.js";
import { registerRegisterEntriesCommand } from "./commands/register-entries.js";
import { registerRegisterFormAnswerGetCommand } from "./commands/register-form-answer-get.js";
import { registerRegisterGetCommand } from "./commands/register-get.js";
import { registerRegisterStatementCommand } from "./commands/register-statement.js";
import { registerRegisterUpdateCommand } from "./commands/register-update.js";
import { registerStepFormCommand } from "./commands/step-form.js";
import { registerTimeTrackingCreateCommand } from "./commands/time-tracking-create.js";
import { registerTimeTrackingListCommand } from "./commands/time-tracking-list.js";

export function createProgram(): Command {
  const program = new Command();

  program
    .name("cange")
    .description("CLI do cange-agent-kit para discovery e mutações seguras")
    .version("0.1.0")
    .option(
      "--output <mode>",
      "Formato de saída: json|pretty (default: json quando stdout é pipe, pretty em terminal)"
    )
    .option(
      "--full",
      "Formato COMPLETO de antes (JSON indentado, campos internos e vazios); o padrão é a saída enxuta. " +
        "O mesmo que CANGE_OUTPUT_PROFILE=full"
    )
    .option(
      "--format <formato>",
      "EXPERIMENTAL: json (padrão) | toon. toon imprime as LISTAS (card list, register entries, my-flows, catalog, " +
        "cards count/sum) como tabela: cabeçalho uma vez e uma linha por item. O mesmo que CANGE_OUTPUT_FORMAT=toon"
    );

  registerAuthCommand(program);
  registerMyFlowsCommand(program);
  registerMyRegistersCommand(program);
  registerMyTasksCommand(program);
  registerStepFormCommand(program);
  registerNotificationsCommand(program);

  const notificationCommand = program.command("notification").description("Operações de notificação");
  registerNotificationReadCommand(notificationCommand);

  const flowCommand = program.command("flow").description("Operações de flow");
  registerFlowGetCommand(flowCommand);
  registerFlowQueryCommand(flowCommand);

  const flowViewsCommand = flowCommand.command("views").description("Visualizações (views salvas) de um flow");
  registerFlowViewsListCommand(flowViewsCommand);

  const registerCommand = program.command("register").description("Operações de register");
  registerRegisterGetCommand(registerCommand);
  registerRegisterEntriesCommand(registerCommand);
  registerRegisterStatementCommand(registerCommand);
  registerRegisterCreateCommand(registerCommand);
  registerRegisterUpdateCommand(registerCommand);

  const fieldsCommand = program.command("fields").description("Consulta de fields");
  registerFieldsByFlowCommand(fieldsCommand);
  registerFieldsByRegisterCommand(fieldsCommand);

  const templateCommand = program.command("template").description("Templates seguros de payload");
  registerTemplateFlowCreateCommand(templateCommand);
  registerTemplateRegisterCreateCommand(templateCommand);
  registerTemplateStepMoveCommand(templateCommand);

  const cardCommand = program.command("card").description("Operações de card");
  registerCardGetCommand(cardCommand);
  registerCardReadCommand(cardCommand);
  registerCardEmailsCommand(cardCommand);
  registerCardWhatsappCommand(cardCommand);
  registerCardHistoryCommand(cardCommand);
  registerCardsListCommand(cardCommand);
  registerCardCreateCommand(cardCommand);
  registerCardUpdateCommand(cardCommand);
  registerCardUpdateValuesCommand(cardCommand);
  registerCardMoveStepCommand(cardCommand);
  registerCardMoveStepWithValuesCommand(cardCommand);
  // P5 (05/10): mover em 1 passo (origem = etapa atual, destino por nome ou id).
  registerCardMoveCommand(cardCommand);
  registerCardAddLabelCommand(cardCommand);
  registerCardRelationshipCommand(cardCommand);
  registerCardAddChildCommand(cardCommand);
  registerCardChecklistCommands(cardCommand);
  // C4 (06/10): contar e somar no kit (no lugar de python/jq sobre a lista).
  registerCardsAggregateCommands(cardCommand);

  const cardsCommand = program
    .command("cards")
    .description("Cartões de um fluxo: cards count (contar), cards sum (somar) e cards list (o mesmo que card list)");
  registerCardsAggregateCommands(cardsCommand);
  registerCardsListCommand(cardsCommand);

  const commentCommand = program.command("comment").description("Operações de comentário");
  registerCardCommentListCommand(commentCommand);
  registerCardCommentCreateCommand(commentCommand);

  const attachmentCommand = program.command("attachment").description("Operações de attachment");
  registerAttachmentUploadCommand(attachmentCommand);
  registerAttachmentLinkCardCommand(attachmentCommand);
  registerAttachmentDownloadCommand(attachmentCommand);
  // C2 (onda 1): arquivos do cartão nos campos de anexo e nos comentários.
  registerAttachmentListCommand(attachmentCommand);
  registerAttachmentLinkFieldCommand(attachmentCommand);

  const artifactCommand = program
    .command("artifact")
    .description("Operações de artefato (páginas HTML com CSS próprio, versionadas em cards ou conversas)");
  registerArtifactPublishCommand(artifactCommand);
  registerArtifactListCommand(artifactCommand);
  registerArtifactGetCommand(artifactCommand);
  registerDocumentCommands(program);

  // Rodada 5 (01/10): auto-aperfeiçoamento. O agente lê a PRÓPRIA cabeça e propõe
  // mudanças (modelo, aprendizado, playbook); o dono do agente aprova antes de valer.
  const agentCommand = program
    .command("agent")
    .description("A própria cabeça do agente (índice, modelos de artefato e propostas de mudança)");
  registerAgentHeadCommands(agentCommand);

  // Rodada 6 (02/10): o agente acha fluxos e cadastros que não acessa (catálogo de
  // nomes) e PEDE acesso; quem pode convidar para o recurso decide no Cange.
  registerCatalogCommand(program);
  registerAccessCommands(program);
  // D3 (14/10): `routine propose` (pedido de rotina do próprio agente, com aprovação).
  registerRoutineCommands(program);

  const toolCommand = program.command("tool").description("Ferramentas de API do agente (agent_tool type='api')");
  registerToolCallCommand(toolCommand);
  // Onda 3 (bloco D): `tool propose` (pedido de ferramenta de API do próprio agente, com aprovação).
  registerToolProposeCommand(toolCommand);

  const registerFormAnswerCommand = program
    .command("register-form-answer")
    .description("Operações de resposta de formulário de register");
  registerRegisterFormAnswerGetCommand(registerFormAnswerCommand);

  const activityCommand = program
    .command("activity")
    .description("Atividades: o que mudou em um card e o que foi feito em um flow (leitura)");
  registerActivityCardCommand(activityCommand);
  registerActivityFlowCommand(activityCommand);

  // Card #1352364: indicadores do painel do fluxo (só leitura).
  const indicatorCommand = program
    .command("indicator")
    .description("Indicadores do painel de um flow (só leitura)");
  registerIndicatorListCommand(indicatorCommand);
  registerIndicatorGetCommand(indicatorCommand);

  const timeTrackingCommand = program
    .command("time-tracking")
    .description("Operações de time tracking");
  registerTimeTrackingListCommand(timeTrackingCommand);
  registerTimeTrackingCreateCommand(timeTrackingCommand);

  const flowBuildCommand = program
    .command("flow-build")
    .description(
      "Construção de fluxos via Flow V2 Build API (/flow/v2/build): fluxo, etapas, campos, relacionamentos e condicionais"
    );
  registerFlowBuildPingCommand(flowBuildCommand);
  registerFlowBuildFieldTypesCommand(flowBuildCommand);
  registerFlowBuildFlowCommands(flowBuildCommand);
  registerFlowBuildStepCommands(flowBuildCommand);
  registerFlowBuildFieldCommands(flowBuildCommand);
  registerFlowBuildStepRelationshipCommands(flowBuildCommand);
  registerFlowBuildConditionalCommands(flowBuildCommand);

  registerManifestCommand(program);
  registerGuideCommand(program);
  registerMapCommand(program);
  // Rodada 5 (custo): receitas raras sob demanda, fora do prompt fixo do agente.
  registerRecipeCommand(program);

  return program;
}


export async function runCli(argv = process.argv): Promise<void> {
  // EPIPE = o consumidor do pipe fechou/morreu (`cange … | head`, ou um
  // processador que crashou no meio). Node não segue a convenção Unix de
  // SIGPIPE: sem handler, vira "Unhandled 'error' event" com stack trace — num
  // run de agente, isso polui a trilha com um crash que não é do cange (run 22
  // do Comprador: o python3 da direita morreu e o cange "explodiu" junto).
  // Convenção das CLIs Unix (git, grep): parar de escrever e sair em silêncio.
  const exitQuietlyOnEpipe = (error: NodeJS.ErrnoException): void => {
    if (error?.code === "EPIPE") {
      process.exit(0);
    }
    throw error;
  };
  process.stdout.on("error", exitQuietlyOnEpipe);
  process.stderr.on("error", exitQuietlyOnEpipe);

  const program = createProgram();
  // Item 1: erros ensinam o próximo passo — aplicado a TODA a árvore (subcomandos
  // não herdam exitOverride/config; sem isso um comando desconhecido dentro de um
  // grupo sairia com exit 1 e mensagem crua, fora do nosso tratamento).
  applyCliErgonomics(program);

  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (isCommanderHelp(error)) {
      return;
    }

    // Item 2/3: erro vai para stderr; stdout permanece limpo. Printer TTY-aware.
    const printer = createCliPrinter(resolveOutputMode(undefined));
    const normalized = normalizeCliError(error, program, argv);
    printer.printError(normalized);
    process.exitCode = exitCodeForError(normalized);
  }
}

/**
 * Aplica recursivamente, a cada comando da árvore:
 * - exitOverride: parse-errors viram exceção tratada aqui (exit code correto).
 * - showSuggestionAfterError: "Did you mean X?" em typos.
 * - outputError no-op: o commander não escreve o erro direto; quem imprime é o
 *   runCli (uma vez só, com a rota de discovery anexada).
 */
function applyCliErgonomics(command: Command): void {
  command.exitOverride();
  command.showSuggestionAfterError(true);
  command.configureOutput({ outputError: () => {} });
  for (const child of command.commands) {
    applyCliErgonomics(child);
  }
}

function isCommanderHelp(error: unknown): boolean {
  // help e version escrevem a saída e "saem" com sucesso — não são erros.
  return (
    isCommanderError(error) &&
    (error.code === "commander.helpDisplayed" || error.code === "commander.version")
  );
}

function isCommanderError(
  error: unknown
): error is { code: string; message: string } {
  return error !== null && typeof error === "object" && "code" in error && "message" in error;
}

/** Códigos do commander que indicam comando/opção desconhecidos ou uso inválido. */
const DISCOVERY_ERROR_CODES = new Set([
  "commander.unknownCommand",
  "commander.unknownOption",
  "commander.excessArguments",
  "commander.missingArgument",
  "commander.missingMandatoryOptionValue",
  "commander.optionMissingArgument"
]);

export function normalizeCliError(error: unknown, program?: Command, argv?: readonly string[]): Error {
  if (isCommanderError(error)) {
    const explained = program && argv ? explainUsageError(error, program, argv) : undefined;
    // Item 1: sem explicação própria, anexa a rota de discovery à mensagem de comando/flag inválidos.
    const message =
      explained?.message ??
      (DISCOVERY_ERROR_CODES.has(error.code) ? `${error.message}\n${DISCOVERY_HINT}` : error.message);
    return new CangeCliUsageError(message, {
      code: error.code,
      ...(explained?.suggestion ? { suggestion: explained.suggestion } : {})
    });
  }
  if (error instanceof Error) {
    return error;
  }
  return new CangeCliUsageError("Falha ao executar CLI.", {
    details: error
  });
}

/**
 * P7: comando desconhecido responde com a sugestão mais provável (1 a 2 linhas).
 * v9 (run 1131): valor solto e opção que o comando não tem também ensinam o
 * comando certo; quando há um só, ele sai pronto em `suggestion`.
 */
function explainUsageError(
  error: { code: string; message: string },
  program: Command,
  argv: readonly string[]
): UsageExplanation | undefined {
  try {
    if (error.code === "commander.unknownCommand") return explainUnknownCommand(program, argv);
    if (error.code === "commander.excessArguments") return explainExcessArguments(program, argv);
    if (error.code === "commander.unknownOption") {
      const flag = unknownOptionFlag(error.message);
      return flag ? explainUnknownOption(program, argv, flag) : undefined;
    }
    if (error.code === "commander.missingMandatoryOptionValue") return explainMissingMandatory(program, argv);
  } catch {
    // A explicação é ajuda: se falhar, vale a mensagem do commander com a rota de discovery.
  }
  return undefined;
}

/**
 * True quando este arquivo é o entrypoint invocado pelo Node — ROBUSTO A SYMLINK.
 *
 * O Node resolve symlinks em `import.meta.url` (realpath), mas `process.argv[1]`
 * preserva o caminho do SYMLINK (ex.: `node_modules/.bin/cange`, o bin que o `bin`
 * do package.json cria — como o runner/agente invoca). Sem resolver o realpath de
 * argv[1], a comparação falha na invocação por symlink → `runCli()` NUNCA roda e o
 * CLI sai silencioso, sem fazer nada (stdout/stderr vazios, exit 0). Resolver o
 * realpath + `pathToFileURL` faz a comparação bater tanto por symlink quanto por
 * invocação direta (`node dist/cli/index.js`, usado pelo `pnpm cli`).
 *
 * ⚠️ NÃO simplificar para `import.meta.url === `file://${process.argv[1]}``: isso
 * REINTRODUZ a regressão do commit 8c572af (todos os comandos de API voltavam
 * vazios quando o agente chamava `cange` via `.bin/cange`). Pego num run E2E real.
 */
function isInvokedAsMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isInvokedAsMain()) {
  await runCli();
}

#!/usr/bin/env node
/**
 * cange-builder: ferramenta INTERNA de construção de ambiente (Bia / time de implantação).
 *
 * Não é registrada no CLI principal (`cange`) nem exportada no index do kit: o MCP e o runner
 * de agentes não a enxergam. Exige CANGE_BUILDER_ENABLE=1.
 *
 *   node dist/builder/cli.js whoami
 *   node dist/builder/cli.js snapshot --flows 192,21157 --out bp.json
 *   node dist/builder/cli.js validate bp.json
 *   node dist/builder/cli.js plan bp.json --manifest m.json --expect-company <id> --out plan.json
 *   node dist/builder/cli.js apply plan.json --expect-company <id>
 *   node dist/builder/cli.js verify bp.json --manifest m.json --expect-company <id>
 */
import fs from "node:fs";

import { Command } from "commander";

import { validateBlueprint } from "./blueprint.js";
import { apply, plan } from "./engine.js";
import { openSession } from "./session.js";
import { snapshot } from "./snapshot.js";
import { verify } from "./verify.js";

const program = new Command();
program.name("cange-builder").description("Construção de ambiente Cange a partir de blueprint (uso interno)");
program.option("--env <path>", "arquivo .env só para LEITURA com identidade de agente interno (escrita usa só variáveis do processo)");

const readJson = (path: string) => JSON.parse(fs.readFileSync(path, "utf8"));
const writeJson = (path: string, data: unknown) => fs.writeFileSync(path, JSON.stringify(data, null, 1) + "\n");
const envPath = () => program.opts().env as string | undefined;

program
  .command("whoami")
  .description("Mostra usuário e empresa da credencial em uso")
  .action(async () => {
    const s = await openSession({ envPath: envPath() });
    console.log(JSON.stringify({ userId: s.userId, companyId: s.companyId, email: s.email }));
  });

program
  .command("snapshot")
  .description("Lê fluxos (e cadastros ligados) e gera um blueprint sem ids. Só leitura.")
  .requiredOption("--flows <ids>", "ids dos fluxos, separados por vírgula")
  .option("--registers <ids>", "ids de cadastros extras")
  .option("--no-linked-registers", "não traz os cadastros usados pelos campos de ligação")
  .option("--no-automations", "não traz automações")
  .option("--no-panels", "não traz painéis")
  .option("--name <name>", "nome do blueprint")
  .requiredOption("--out <path>", "arquivo de saída")
  .action(async (opts) => {
    const s = await openSession({ envPath: envPath() });
    const ids = (v?: string) => (v ? v.split(",").map((x) => Number(x.trim())).filter(Number.isInteger) : []);
    const bp = await snapshot(s.kit.client, {
      flowIds: ids(opts.flows),
      registerIds: ids(opts.registers),
      includeLinkedRegisters: opts.linkedRegisters,
      includeAutomations: opts.automations,
      includePanels: opts.panels,
      name: opts.name
    });
    const { errors } = validateBlueprint(bp);
    writeJson(opts.out, bp);
    const count = (f: (typeof bp.flows)[number]) => f.init_fields.length + f.steps.reduce((n, st) => n + st.fields.length, 0);
    console.log(
      JSON.stringify(
        {
          out: opts.out,
          registers: bp.registers.map((r) => `${r.key} (${r.fields.length} campos)`),
          flows: bp.flows.map((f) => `${f.key}: ${f.steps.length} etapas, ${count(f)} campos, ${f.automations.length} automações, ${f.step_rules.length} regras de etapa, ${f.panels.length} painéis (${f.panels.reduce((n, p) => n + p.elements.length, 0)} elementos)`),
          notes: bp.notes.length,
          automations_unresolved: bp.flows.flatMap((f) => f.automations.filter((a) => a.unresolved?.length).map((a) => `${f.key}.${a.key}`)).length,
          schema_errors: errors
        },
        null,
        1
      )
    );
  });

program
  .command("validate")
  .argument("<blueprint>")
  .action((path: string) => {
    const { errors } = validateBlueprint(readJson(path));
    console.log(errors.length ? `ERROS (${errors.length}):\n- ${errors.join("\n- ")}` : "OK");
    if (errors.length) process.exitCode = 1;
  });

program
  .command("plan")
  .description("Compara o blueprint com o ambiente e grava o plano. Não escreve nada no Cange.")
  .argument("<blueprint>")
  .requiredOption("--manifest <path>", "manifesto do ambiente de destino (criado se não existir)")
  .requiredOption("--expect-company <id>", "empresa do ambiente de destino")
  .requiredOption("--out <path>", "arquivo do plano")
  .action(async (path: string, opts) => {
    const s = await openSession();
    const result = await plan(s, {
      blueprintPath: path,
      manifestPath: opts.manifest,
      expectCompany: Number(opts.expectCompany)
    });
    writeJson(opts.out, result);
    console.log(result.summaryText);
    if (result.blocked.length) process.exitCode = 1;
  });

program
  .command("apply")
  .description("Aplica um plano feito há pouco. Só cria o que o plano lista; nunca apaga.")
  .argument("<plan>")
  .requiredOption("--expect-company <id>", "empresa do ambiente de destino")
  .option("--max-age-min <n>", "idade máxima do plano em minutos", "30")
  .action(async (path: string, opts) => {
    const s = await openSession();
    const out = await apply(s, { planPath: path, expectCompany: Number(opts.expectCompany), maxAgeMin: Number(opts.maxAgeMin) });
    console.log(out.summaryText);
    if (out.failed) process.exitCode = 1;
  });

program
  .command("verify")
  .description("Relê o ambiente e confere contra o blueprint e o manifesto")
  .argument("<blueprint>")
  .requiredOption("--manifest <path>")
  .requiredOption("--expect-company <id>")
  .action(async (path: string, opts) => {
    const s = await openSession();
    const out = await verify(s, { blueprintPath: path, manifestPath: opts.manifest, expectCompany: Number(opts.expectCompany) });
    console.log(out.text);
    if (out.problems.length) process.exitCode = 1;
  });

program.parseAsync().catch((error: unknown) => {
  console.error(`ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

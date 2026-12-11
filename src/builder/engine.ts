import crypto from "node:crypto";
import fs from "node:fs";

import { FIELD_TYPES_FOR_API } from "../schemas/flowV2Build.js";
import { buildConditionItem, CONDITION_SOURCE_TYPES, readFlowStructure, standardFields } from "../utils/conditionalBuilder.js";

import {
  type Blueprint,
  type BlueprintAutomation,
  type BlueprintCondition,
  type BlueprintField,
  validateBlueprint
} from "./blueprint.js";
import { collectRefs, fieldRef, flowRef, formRef, registerFieldRef, registerRef, resolveTokens, stepRef, type RefResolver } from "./refs.js";
import { assertWritable, type BuilderSession } from "./session.js";

/**
 * plan → apply.
 *
 * Travas (o "não bagunçar"):
 *  - o plano não escreve nada; o apply só executa o que um plano recente listou;
 *  - só cria. Nunca apaga, nunca altera recurso que não está no manifesto;
 *  - recurso existente só é usado quando o blueprint diz `adopt: <id>` (e aí só ganha filhos novos);
 *  - o apply recusa se o blueprint ou o manifesto mudaram depois do plano, ou se o plano está velho;
 *  - escrita só com --expect-company igual à empresa da credencial e nunca na empresa interna.
 */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const newFieldName = () => crypto.randomBytes(20).toString("hex");
const LAYOUT = new Set(["TITLE_FIELD", "DESCRIPTION_FIELD", "DIVIDER_FIELD", "BUTTON_FIELD"]);
const BUILD_TYPES = new Set<string>(FIELD_TYPES_FOR_API);

// ---------------------------------------------------------------------------
// Manifesto
// ---------------------------------------------------------------------------

/** Gravações que podem ser repetidas sem duplicar (upsert por par/campo). */
const IDEMPOTENT_WRITE = [/\/step-relationships$/, /^\/field\/card-config$/, /^\/form\/auto-complete-rule$/, /\/fields\/\d+$/];

/**
 * A rota antiga `POST /field` (única que cria campo de ligação) IGNORA `variation`: o campo nascia sem
 * buscar/criar definido. A Build API (PATCH do campo) grava. Achado de 07/12/2026.
 */
const requiredMessage = (title: string) => `O campo ${title} é obrigatório!`;

/**
 * Obrigatoriedade de campo criado pela rota antiga (que dá 500 com `validations` na criação):
 * PATCH da Build API com `required` + `validations`, que é o que a tela grava.
 */
async function finishRequired(
  client: BuilderSession["kit"]["client"],
  owner: { kind: "flow" | "register"; id: number },
  idField: number,
  title: string
): Promise<void> {
  const path =
    owner.kind === "flow" ? `/flow/v2/build/flows/${owner.id}/fields/${idField}` : `/register/v2/build/registers/${owner.id}/fields/${idField}`;
  await client.patch(path, { body: { required: "1", validations: [{ type: "required", params: requiredMessage(title) }] } });
}

async function setLinkVariation(
  client: BuilderSession["kit"]["client"],
  owner: { kind: "flow" | "register"; id: number },
  idField: number,
  variation: string
): Promise<void> {
  const path =
    owner.kind === "flow"
      ? `/flow/v2/build/flows/${owner.id}/fields/${idField}`
      : `/register/v2/build/registers/${owner.id}/fields/${idField}`;
  await client.patch(path, { body: { variation } });
}
const WRITE_GAP_MS = Number(process.env.CANGE_BUILDER_WRITE_GAP_MS ?? 150);

/** Espaça as gravações e repete as idempotentes quando a API oscila (5xx ou rede). Criação não é repetida. */
export function pacedClient(
  client: BuilderSession["kit"]["client"],
  timing: { gapMs?: number; backoffMs?: number[] } = {}
): BuilderSession["kit"]["client"] {
  const gap = timing.gapMs ?? WRITE_GAP_MS;
  const backoff = timing.backoffMs ?? [1500, 4000, 8000];
  let last = 0;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const write =
    (method: "post" | "put" | "patch" | "delete") =>
    async <T>(path: string, options?: Parameters<typeof client.post>[1]): Promise<T> => {
      const retries = IDEMPOTENT_WRITE.some((re) => re.test(path)) ? 3 : 0;
      for (let attempt = 0; ; attempt++) {
        const wait = last + gap - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
        try {
          return await (client[method] as (p: string, o?: unknown) => Promise<T>)(path, options);
        } catch (error) {
          const status = (error as { status?: number }).status;
          const transient = status === undefined || status >= 500;
          if (!transient || attempt >= retries) throw error;
          await sleep(backoff[attempt] ?? backoff[backoff.length - 1] ?? 0);
        }
      }
    };
  return { ...client, post: write("post"), put: write("put"), patch: write("patch"), delete: write("delete") } as typeof client;
}

export interface ManifestItem {
  id: number;
  name?: string;
  form_id?: number;
  owner?: string;
  adopted?: boolean;
  /** Passos que faltaram depois da criação (o apply parou no meio): o próximo plano termina. */
  pending?: Array<"form_id" | "variation" | "required">;
}

export interface Manifest {
  version: 1;
  company_id?: number;
  blueprint?: string;
  items: Record<string, ManifestItem>;
  done: Record<string, unknown>;
  journal: Array<{ at: string; op: string; ref?: string; id?: number }>;
}

function loadManifest(path: string): { manifest: Manifest; text: string } {
  if (!fs.existsSync(path)) {
    const manifest: Manifest = { version: 1, items: {}, done: {}, journal: [] };
    return { manifest, text: "" };
  }
  const text = fs.readFileSync(path, "utf8");
  const manifest = JSON.parse(text) as Manifest;
  manifest.items ??= {};
  manifest.done ??= {};
  manifest.journal ??= [];
  return { manifest, text };
}

// ---------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------

export type Op =
  | { id: string; kind: "register.create" | "register.adopt"; ref: string; label: string; key: string }
  | { id: string; kind: "flow.create" | "flow.adopt"; ref: string; label: string; key: string }
  | { id: string; kind: "step.create"; ref: string; label: string; flow: string; step: string; index: number }
  | {
      id: string;
      kind: "field.create";
      ref: string;
      label: string;
      owner: string;
      form: string;
      field: string;
      index: number;
      name: string;
      legacy: boolean;
    }
  | { id: string; kind: "field.update"; ref: string; label: string; changes: { variation?: string; max_length?: number } }
  | { id: string; kind: "field.finish"; ref: string; label: string }
  | { id: string; kind: "item.finish"; ref: string; label: string }
  | { id: string; kind: "edges.set"; label: string; flow: string; pairs: Array<[string, string, "0" | "1"]> }
  | { id: string; kind: "rule.field"; label: string; field: string; flow: string; rule: number }
  | { id: string; kind: "rule.step"; label: string; flow: string; rule: number }
  | { id: string; kind: "autocomplete.set"; label: string; field: string; flow: string }
  | { id: string; kind: "cardconfig.set"; label: string; field: string }
  | { id: string; kind: "rows.insert"; label: string; register: string; from: number; count: number }
  | { id: string; kind: "automation.create"; label: string; flow: string; automation: string; active: boolean }
  | { id: string; kind: "panel.create"; label: string; flow: string; panel: string };

export interface PlanFile {
  version: 1;
  created_at: string;
  company_id: number;
  blueprint_path: string;
  blueprint_sha: string;
  manifest_path: string;
  manifest_sha: string;
  ops: Op[];
  warnings: string[];
  blocked: string[];
  summary: Record<string, number>;
  summaryText: string;
}

interface Ctx {
  bp: Blueprint;
  manifest: Manifest;
  /** nomes (hash) planejados para campos novos */
  plannedNames: Record<string, string>;
}

function findFlow(bp: Blueprint, key: string) {
  const f = bp.flows.find((x) => x.key === key);
  if (!f) throw new Error(`fluxo ${key} não está no blueprint`);
  return f;
}

function fieldOf(bp: Blueprint, ref: string): BlueprintField {
  const [kind, path] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
  const parts = path.split(".");
  if (kind === "rf") {
    const r = bp.registers.find((x) => x.key === parts[0]);
    const f = r?.fields.find((x) => x.key === parts[1]);
    if (f) return f;
  } else if (kind === "f") {
    const fl = findFlow(bp, parts[0]!);
    const list = parts[1] === "init" ? fl.init_fields : fl.steps.find((s) => s.key === parts[1])?.fields;
    const f = list?.find((x) => x.key === parts[2]);
    if (f) return f;
  }
  throw new Error(`campo ${ref} não está no blueprint`);
}

// ---------------------------------------------------------------------------
// PLAN
// ---------------------------------------------------------------------------

export async function plan(
  session: BuilderSession,
  input: { blueprintPath: string; manifestPath: string; expectCompany: number }
): Promise<PlanFile> {
  assertWritable(session, input.expectCompany);
  const client = session.kit.client;
  const bpText = fs.readFileSync(input.blueprintPath, "utf8");
  const { blueprint: bp, errors } = validateBlueprint(JSON.parse(bpText));
  if (errors.length) throw new Error(`Blueprint inválido:\n- ${errors.join("\n- ")}`);
  const { manifest, text: manText } = loadManifest(input.manifestPath);
  if (manifest.company_id !== undefined && manifest.company_id !== session.companyId) {
    throw new Error(`O manifesto é da empresa ${manifest.company_id}, a credencial é da ${session.companyId}.`);
  }

  const ops: Op[] = [];
  const warnings: string[] = [];
  const blocked: string[] = [];
  const has = (ref: string) => manifest.items[ref] !== undefined;

  // Estado atual do destino: o que o manifesto diz que existe precisa existir.
  const myFlows = (await client.get<unknown>("/flow/my-flows").catch(() => [])) as Rec[];
  const myRegisters = (await client.get<unknown>("/register/my-registers").catch(() => [])) as Rec[];
  const flowIds = new Set((Array.isArray(myFlows) ? myFlows : []).map((f) => num(f.id_flow)));
  const registerIds = new Set((Array.isArray(myRegisters) ? myRegisters : []).map((r) => num(r.id_register)));
  const flowByName = new Map((Array.isArray(myFlows) ? myFlows : []).map((f) => [String(f.name).trim().toLowerCase(), num(f.id_flow)]));
  const registerByName = new Map((Array.isArray(myRegisters) ? myRegisters : []).map((r) => [String(r.name).trim().toLowerCase(), num(r.id_register)]));
  const liveFlow = new Map<number, Rec>();
  const readFlow = async (id: number) => {
    if (!liveFlow.has(id)) liveFlow.set(id, (await client.get<Rec>("/flow", { query: { id_flow: String(id) } })) ?? {});
    return liveFlow.get(id)!;
  };

  // ---------- cadastros ----------
  for (const r of bp.registers) {
    const ref = registerRef(r.key);
    if (has(ref)) {
      if (!registerIds.has(manifest.items[ref]!.id)) blocked.push(`cadastro ${r.key}: o manifesto aponta o id ${manifest.items[ref]!.id}, que não existe mais no destino`);
      continue;
    }
    if (r.adopt) {
      if (!registerIds.has(r.adopt)) blocked.push(`cadastro ${r.key}: adopt ${r.adopt} não existe no destino ou sem acesso`);
      ops.push({ id: `register.adopt:${r.key}`, kind: "register.adopt", ref, key: r.key, label: `usar cadastro existente ${r.adopt} como "${r.key}"` });
      continue;
    }
    const same = registerByName.get(r.name.trim().toLowerCase());
    if (same) warnings.push(`cadastro "${r.name}": já existe um com esse nome no destino (id ${same}); será criado outro. Use adopt para reaproveitar.`);
    ops.push({ id: `register.create:${r.key}`, kind: "register.create", ref, key: r.key, label: `criar cadastro "${r.name}"` });
  }

  // ---------- fluxos e etapas ----------
  for (const fl of bp.flows) {
    const ref = flowRef(fl.key);
    if (has(ref)) {
      if (!flowIds.has(manifest.items[ref]!.id)) blocked.push(`fluxo ${fl.key}: o manifesto aponta o id ${manifest.items[ref]!.id}, que não existe mais no destino`);
    } else if (fl.adopt) {
      if (!flowIds.has(fl.adopt)) blocked.push(`fluxo ${fl.key}: adopt ${fl.adopt} não existe no destino ou sem acesso`);
      ops.push({ id: `flow.adopt:${fl.key}`, kind: "flow.adopt", ref, key: fl.key, label: `usar fluxo existente ${fl.adopt} como "${fl.key}"` });
    } else {
      const same = flowByName.get(fl.name.trim().toLowerCase());
      if (same) warnings.push(`fluxo "${fl.name}": já existe um com esse nome no destino (id ${same}); será criado outro. Use adopt para reaproveitar.`);
      ops.push({ id: `flow.create:${fl.key}`, kind: "flow.create", ref, key: fl.key, label: `criar fluxo "${fl.name}"` });
    }
    const adoptedId = has(ref) ? manifest.items[ref]!.id : fl.adopt;
    const existingSteps = adoptedId && flowIds.has(adoptedId) ? (((await readFlow(adoptedId)).flow_steps as Rec[]) ?? []).length : 0;
    let nextIndex = existingSteps;
    for (const s of fl.steps) {
      const sref = stepRef(fl.key, s.key);
      if (has(sref)) continue;
      ops.push({ id: `step.create:${fl.key}.${s.key}`, kind: "step.create", ref: sref, flow: fl.key, step: s.key, index: nextIndex++, label: `criar etapa "${s.name}" em ${fl.key}${s.end ? " (final)" : ""}` });
    }
  }

  // ---------- término do que ficou pela metade num apply anterior (review do Alex, PR 32) ----------
  for (const [ref, item] of Object.entries(manifest.items)) {
    if (!item.pending?.length) continue;
    const kind = ref.startsWith("f:") || ref.startsWith("rf:") ? "field.finish" : "item.finish";
    ops.push({ id: `${kind}:${ref}`, kind, ref, label: `terminar ${ref} (faltou: ${item.pending.join(", ")})` });
  }

  // ---------- campos (todos depois dos cadastros/fluxos/etapas) ----------
  const plannedNames: Record<string, string> = {};
  const planFields = async (owner: string, form: string, fields: BlueprintField[], refOf: (k: string) => string, offset: number) => {
    let index = offset;
    for (const f of fields) {
      const ref = refOf(f.key);
      if (has(ref)) continue;
      const legacy = !!f.link || !!f.read_only || f.max_length !== undefined || !BUILD_TYPES.has(f.type);
      const name = newFieldName();
      plannedNames[ref] = name;
      ops.push({ id: `field.create:${ref}`, kind: "field.create", ref, owner, form, field: f.key, index: index++, name, legacy, label: `criar campo "${f.title}" (${f.type}${f.required ? ", obrigatório" : ""}) em ${owner}${form ? `/${form}` : ""}` });
    }
  };
  const existingFieldCount = async (flowKey: string, form: string): Promise<number> => {
    const ref = flowRef(flowKey);
    const id = has(ref) ? manifest.items[ref]!.id : findFlow(bp, flowKey).adopt;
    if (!id || !flowIds.has(id)) return 0;
    const live = await readFlow(id);
    if (form === "init") return (((live.form_init as Rec)?.fields as unknown[]) ?? []).length;
    const sref = stepRef(flowKey, form);
    if (!has(sref)) return 0;
    const step = ((live.flow_steps as Rec[]) ?? []).find((s) => num(s.id_step) === manifest.items[sref]!.id);
    return (((step?.form as Rec)?.fields as unknown[]) ?? []).length;
  };
  for (const r of bp.registers) {
    const rid = has(registerRef(r.key)) ? manifest.items[registerRef(r.key)]!.id : r.adopt;
    let offset = 0;
    if (rid && registerIds.has(rid)) {
      const live = await client.get<Rec>("/register", { query: { id_register: String(rid) } }).catch(() => undefined);
      offset = (((live?.form as Rec)?.fields as unknown[]) ?? []).length;
    }
    await planFields(`r:${r.key}`, "", r.fields, (k) => registerFieldRef(r.key, k), offset);
  }
  for (const fl of bp.flows) {
    await planFields(`fl:${fl.key}`, "init", fl.init_fields, (k) => fieldRef(fl.key, "init", k), await existingFieldCount(fl.key, "init"));
    for (const s of fl.steps) {
      await planFields(`fl:${fl.key}`, s.key, s.fields, (k) => fieldRef(fl.key, s.key, k), await existingFieldCount(fl.key, s.key));
    }
  }

  // ---------- ajuste de campo de ligação já criado (só os do manifesto, nunca adotados) ----------
  // Única alteração que o builder faz em recurso existente: variation (buscar/criar) e múltiplo.
  const liveFields = new Map<number, Rec>();
  const collectLive = (fields: unknown) => {
    for (const f of (Array.isArray(fields) ? fields : []) as Rec[]) liveFields.set(num(f.id_field)!, f);
  };
  for (const fl of bp.flows) {
    const id = has(flowRef(fl.key)) && !manifest.items[flowRef(fl.key)]!.adopted ? manifest.items[flowRef(fl.key)]!.id : undefined;
    if (!id || !flowIds.has(id)) continue;
    const live = await readFlow(id);
    collectLive((live.form_init as Rec)?.fields);
    for (const st of (live.flow_steps as Rec[]) ?? []) collectLive((st.form as Rec)?.fields);
  }
  for (const r of bp.registers) {
    const id = has(registerRef(r.key)) && !manifest.items[registerRef(r.key)]!.adopted ? manifest.items[registerRef(r.key)]!.id : undefined;
    if (!id || !registerIds.has(id)) continue;
    const live = await client.get<Rec>("/register", { query: { id_register: String(id) } }).catch(() => undefined);
    collectLive((live?.form as Rec)?.fields);
  }
  const linkFields: Array<[string, BlueprintField]> = [
    ...bp.registers.flatMap((r) => r.fields.map((f) => [registerFieldRef(r.key, f.key), f] as [string, BlueprintField])),
    ...bp.flows.flatMap((fl) => [
      ...fl.init_fields.map((f) => [fieldRef(fl.key, "init", f.key), f] as [string, BlueprintField]),
      ...fl.steps.flatMap((st) => st.fields.map((f) => [fieldRef(fl.key, st.key, f.key), f] as [string, BlueprintField]))
    ])
  ];
  for (const [ref, f] of linkFields) {
    if (!f.link || !has(ref)) continue;
    const live = liveFields.get(manifest.items[ref]!.id);
    if (!live) continue;
    const changes: { variation?: string; max_length?: number } = {};
    if (f.link.variation && String(live.variation ?? "") !== f.link.variation) changes.variation = f.link.variation;
    const wantMax = f.link.multiple ? 2 : 1;
    if (num(live.max_length) !== wantMax) changes.max_length = wantMax;
    if (Object.keys(changes).length) {
      const what = [changes.variation ? `busca/criação ${String(live.variation ?? "vazio")} → ${changes.variation}` : "", changes.max_length ? `múltiplo → ${changes.max_length === 2 ? "sim" : "não"}` : ""].filter(Boolean).join(", ");
      ops.push({ id: `field.update:${ref}`, kind: "field.update", ref, changes, label: `ajustar "${f.title}" (${what})` });
    }
  }

  for (const r of bp.registers) for (const f of r.fields) {
    if (f.rules?.length || f.autocomplete) warnings.push(`cadastro ${r.key}.${f.key}: regra/autocompletar de campo de cadastro não é aplicado pelo builder; ajuste pela tela`);
  }
  for (const [where, f] of [...bp.registers.flatMap((r) => r.fields.map((f) => [`${r.key}.${f.key}`, f] as const)), ...bp.flows.flatMap((fl) => [...fl.init_fields, ...fl.steps.flatMap((st) => st.fields)].map((f) => [`${fl.key}.${f.key}`, f] as const))]) {
    if (f.unique) warnings.push(`campo ${where}: "valor único" não é aplicado pelo builder; marque pela tela`);
  }

  // ---------- transições ----------
  for (const fl of bp.flows) {
    if (!fl.transitions) continue;
    const allowed = new Set(fl.transitions.map(([a, b]) => `${a}>${b}`));
    const keys = fl.steps.map((s) => s.key);
    const pairs: Array<[string, string, "0" | "1"]> = [];
    for (const a of keys) for (const b of keys) {
      if (a === b) continue;
      const isActive = allowed.has(`${a}>${b}`) ? "1" : "0";
      if (manifest.done[`edge:${fl.key}:${a}>${b}`] === isActive) continue;
      pairs.push([a, b, isActive]);
    }
    if (pairs.length) {
      ops.push({ id: `edges.set:${fl.key}`, kind: "edges.set", flow: fl.key, pairs, label: `gravar ${pairs.length} transições de ${fl.key} (${fl.transitions.length} permitidas; o resto bloqueado)` });
    }
  }

  // ---------- regras, autocompletar, título do cartão ----------
  const fieldPass = (fl: { key: string }, form: string, f: BlueprintField) => {
    const ref = fieldRef(fl.key, form, f.key);
    (f.rules ?? []).forEach((_, i) => {
      if (!manifest.done[`rule.field:${ref}#${i}`]) {
        ops.push({ id: `rule.field:${ref}#${i}`, kind: "rule.field", field: ref, flow: fl.key, rule: i, label: `regra ${i + 1} do campo "${f.title}"` });
      }
    });
    if (f.autocomplete && !manifest.done[`autocomplete:${ref}`]) {
      ops.push({ id: `autocomplete:${ref}`, kind: "autocomplete.set", field: ref, flow: fl.key, label: `autocompletar "${f.title}"` });
    }
    if ((f.card_title || f.card_highlight) && !manifest.done[`cardconfig:${ref}`]) {
      ops.push({ id: `cardconfig:${ref}`, kind: "cardconfig.set", field: ref, label: `"${f.title}" no ${f.card_title ? "título" : "destaque"} do cartão` });
    }
  };
  for (const fl of bp.flows) {
    for (const f of fl.init_fields) fieldPass(fl, "init", f);
    for (const s of fl.steps) for (const f of s.fields) fieldPass(fl, s.key, f);
    fl.step_rules.forEach((rule, i) => {
      if (!manifest.done[`rule.step:${fl.key}#${i}`]) {
        ops.push({ id: `rule.step:${fl.key}#${i}`, kind: "rule.step", flow: fl.key, rule: i, label: `regra de etapa ${rule.from} → ${rule.to}` });
      }
    });
  }

  // ---------- linhas de cadastro ----------
  for (const r of bp.registers) {
    const done = Number(manifest.done[`rows:${r.key}`] ?? 0);
    if (r.rows.length > done) {
      ops.push({ id: `rows:${r.key}`, kind: "rows.insert", register: r.key, from: done, count: r.rows.length - done, label: `inserir ${r.rows.length - done} linhas em ${r.key}` });
    }
  }

  // ---------- painéis ----------
  for (const fl of bp.flows) {
    for (const p of fl.panels) {
      if (manifest.done[`panel:${fl.key}.${p.key}`]) continue;
      const pending = p.elements.filter((e) => e.unresolved?.length);
      if (pending.length) warnings.push(`painel ${fl.key}.${p.key}: ${pending.length} elemento(s) ficam de fora (${pending.map((e) => `"${e.title}"`).join(", ")})`);
      ops.push({ id: `panel:${fl.key}.${p.key}`, kind: "panel.create", flow: fl.key, panel: p.key, label: `criar painel "${p.name}" (${p.elements.length - pending.length} elementos)` });
    }
  }

  // ---------- automações (sempre por último) ----------
  for (const fl of bp.flows) {
    for (const a of fl.automations) {
      if (manifest.done[`automation:${fl.key}.${a.key}`]) continue;
      if (a.actions.some((x) => x.action_id <= 0)) {
        warnings.push(`automação ${fl.key}.${a.key}: sem ações válidas; não será criada.`);
        continue;
      }
      if (a.unresolved?.some((u) => u.startsWith("condição"))) {
        warnings.push(`automação ${fl.key}.${a.key} NÃO será criada: a condição não pôde ser copiada (sem ela a ação rodaria para todo cartão). Refazer pela tela.`);
        continue;
      }
      const active = a.active && !(a.unresolved?.length);
      if (a.unresolved?.length) warnings.push(`automação ${fl.key}.${a.key} nasce DESLIGADA, falta ajustar: ${a.unresolved.join("; ")}`);
      ops.push({ id: `automation:${fl.key}.${a.key}`, kind: "automation.create", flow: fl.key, automation: a.key, active, label: `criar automação "${a.name}" (${active ? "ligada" : "desligada"})` });
    }
  }

  // Refs dentro de texto (fórmula, automação) precisam existir no manifesto ou neste plano.
  const willExist = new Set<string>([...Object.keys(manifest.items), ...ops.flatMap((o) => ("ref" in o ? [o.ref] : []))]);
  for (const fl of bp.flows) {
    for (const ref of collectRefs([fl.automations, fl.init_fields, fl.steps, fl.panels])) {
      if (!willExist.has(ref) && !ref.startsWith("fm:")) blocked.push(`fluxo ${fl.key}: ref ${ref} não existirá no destino`);
    }
  }

  const summary: Record<string, number> = {};
  for (const op of ops) summary[op.kind] = (summary[op.kind] ?? 0) + 1;
  const lines = [
    `PLANO para a empresa ${session.companyId} (${bp.name})`,
    ...Object.entries(summary).map(([k, n]) => `  ${k}: ${n}`),
    ...(ops.length === 0 ? ["  nada a fazer: o ambiente já tem tudo do blueprint"] : []),
    ...(warnings.length ? [`AVISOS (${warnings.length}):`, ...warnings.map((w) => `  - ${w}`)] : []),
    ...(blocked.length ? [`BLOQUEIOS (${blocked.length}) — o apply vai recusar:`, ...blocked.map((b) => `  - ${b}`)] : [])
  ];
  return {
    version: 1,
    created_at: new Date().toISOString(),
    company_id: session.companyId,
    blueprint_path: input.blueprintPath,
    blueprint_sha: sha(bpText),
    manifest_path: input.manifestPath,
    manifest_sha: sha(manText),
    ops,
    warnings,
    blocked,
    summary,
    summaryText: lines.join("\n"),
    ...({ planned_names: plannedNames } as object)
  } as PlanFile;
}

// ---------------------------------------------------------------------------
// APPLY
// ---------------------------------------------------------------------------

export async function apply(
  session: BuilderSession,
  input: { planPath: string; expectCompany: number; maxAgeMin: number }
): Promise<{ summaryText: string; failed: boolean }> {
  assertWritable(session, input.expectCompany);
  const planFile = JSON.parse(fs.readFileSync(input.planPath, "utf8")) as PlanFile & { planned_names: Record<string, string> };
  if (planFile.company_id !== session.companyId) throw new Error(`O plano é da empresa ${planFile.company_id}.`);
  if (planFile.blocked.length) throw new Error(`O plano tem bloqueios; resolva e gere outro plano.`);
  if (!Number.isFinite(input.maxAgeMin) || input.maxAgeMin <= 0) throw new Error("--max-age-min precisa ser um número positivo.");
  const ageMin = (Date.now() - Date.parse(planFile.created_at)) / 60000;
  if (ageMin > input.maxAgeMin) throw new Error(`Plano com ${Math.round(ageMin)} min: gere um novo (limite ${input.maxAgeMin}).`);
  const lockPath = `${planFile.manifest_path}.lock`;
  try {
    fs.writeFileSync(lockPath, String(process.pid), { flag: "wx" });
  } catch {
    throw new Error(`Outro apply está rodando neste manifesto (${lockPath}). Se não estiver (ex.: Ctrl+C no meio), apague a trava e tente de novo.`);
  }
  process.once("exit", () => fs.rmSync(lockPath, { force: true }));
  const releaseOnError = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      fs.rmSync(lockPath, { force: true });
      throw e;
    }
  };
  const bpText = fs.readFileSync(planFile.blueprint_path, "utf8");
  releaseOnError(() => {
    if (sha(bpText) !== planFile.blueprint_sha) throw new Error("O blueprint mudou depois do plano: gere um novo plano.");
  });
  const { manifest, text: manText } = loadManifest(planFile.manifest_path);
  releaseOnError(() => {
    if (sha(manText) !== planFile.manifest_sha) throw new Error("O manifesto mudou depois do plano (outro apply rodou?): gere um novo plano.");
  });
  const bp = validateBlueprint(JSON.parse(bpText)).blueprint;
  manifest.company_id = session.companyId;
  manifest.blueprint = bp.name;

  session = { ...session, kit: { ...session.kit, client: pacedClient(session.kit.client) } };
  const client = session.kit.client;
  const ctx: Ctx = { bp, manifest, plannedNames: planFile.planned_names ?? {} };
  // Gravação atômica (tmp + rename) e trava contra dois apply ao mesmo tempo no mesmo manifesto.
  const save = () => {
    const tmp = `${planFile.manifest_path}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 1) + "\n");
    fs.renameSync(tmp, planFile.manifest_path);
  };

  const record = (op: string, ref?: string, id?: number) => manifest.journal.push({ at: new Date().toISOString(), op, ...(ref ? { ref } : {}), ...(id ? { id } : {}) });
  const resolver: RefResolver = {
    id: (ref) => manifest.items[ref]?.id ?? (ref.startsWith("fm:") ? formIdOf(ref) : undefined),
    name: (ref) => manifest.items[ref]?.name ?? ctx.plannedNames[ref]
  };
  const formIdOf = (ref: string): number | undefined => {
    const [flow, form] = ref.slice(3).split(".");
    if (form === "init") return manifest.items[flowRef(flow!)]?.form_id;
    return manifest.items[stepRef(flow!, form!)]?.form_id;
  };
  const data = (r: unknown): Rec => {
    if (!isRec(r)) return {};
    if (isRec(r.data)) return r.data;
    if (isRec(r.raw)) return isRec((r.raw as Rec).data) ? ((r.raw as Rec).data as Rec) : (r.raw as Rec);
    return r;
  };
  const conditionInput = (raw: BlueprintCondition) => {
    const { from_parent: _fp, ...c } = resolveTokens(raw, resolver);
    return { ...c, field: typeof c.field === "number" ? c.field : resolver.id(c.field) ?? fail(`campo ${c.field} sem id`) };
  };

  const structures = new Map<number, ReturnType<typeof readFlowStructure>>();
  let done = 0;
  let failedAt: string | undefined;
  let error: string | undefined;
  for (const op of planFile.ops) {
    try {
      switch (op.kind) {
        case "register.adopt":
        case "flow.adopt": {
          const isFlow = op.kind === "flow.adopt";
          const adopt = isFlow ? findFlow(bp, op.key).adopt! : bp.registers.find((r) => r.key === op.key)!.adopt!;
          const raw = isFlow
            ? await client.get<Rec>("/flow", { query: { id_flow: String(adopt) } })
            : await client.get<Rec>("/register", { query: { id_register: String(adopt) } });
          if (num(raw?.company_id) !== session.companyId) fail(`${op.key}: o recurso ${adopt} não é da empresa ${session.companyId}`);
          manifest.items[op.ref] = { id: adopt, form_id: num(isFlow ? raw.form_init_id : raw.form_id), adopted: true };
          break;
        }
        case "register.create": {
          const r = bp.registers.find((x) => x.key === op.key)!;
          const d = data(await client.post("/register/v2/build/registers", { body: { name: r.name, ...(r.color ? { color: r.color } : {}), ...(r.icon ? { icon: r.icon } : {}), isPrivate: r.private ? "1" : "0" } }));
          const id = num(d.id_register) ?? num((d.register as Rec)?.id_register) ?? fail("cadastro criado sem id_register");
          manifest.items[op.ref] = { id, pending: ["form_id"] };
          save();
          let formId = num(d.form_id) ?? num((d.register as Rec)?.form_id);
          if (!formId) formId = num((await client.get<Rec>("/register", { query: { id_register: String(id) } }))?.form_id);
          manifest.items[op.ref] = { id, ...(formId ? { form_id: formId } : { pending: ["form_id"] }) };
          record(op.id, op.ref, id);
          break;
        }
        case "flow.create": {
          const f = findFlow(bp, op.key);
          const d = data(await client.post("/flow/v2/build/flows", { body: { name: f.name, ...(f.color ? { color: f.color } : {}), ...(f.icon ? { icon: f.icon } : {}), ...(f.button_add_name ? { button_add_name: f.button_add_name } : {}), isPrivate: f.private ? "1" : "0" } }));
          const id = num(d.id_flow) ?? num((d.flow as Rec)?.id_flow) ?? fail("fluxo criado sem id_flow");
          manifest.items[op.ref] = { id, pending: ["form_id"] };
          save();
          let formId = num(d.form_init_id) ?? num((d.flow as Rec)?.form_init_id);
          if (!formId) formId = num((await client.get<Rec>("/flow", { query: { id_flow: String(id) } }))?.form_init_id);
          manifest.items[op.ref] = { id, ...(formId ? { form_id: formId } : { pending: ["form_id"] }) };
          record(op.id, op.ref, id);
          break;
        }
        case "step.create": {
          const s = findFlow(bp, op.flow).steps.find((x) => x.key === op.step)!;
          const idFlow = manifest.items[flowRef(op.flow)]!.id;
          const payload: Rec = { name: s.name, index: op.index, isEndStep: s.end ? "1" : "0" };
          if (s.description) payload.description = s.description;
          if (s.color) payload.color = s.color;
          if (s.icon) payload.icon = s.icon;
          if (s.restrict_move) payload.isRestrictMove = "1";
          if (s.due) Object.assign(payload, { due_time: s.due.value, due_time_type: -1, due_time_bd: s.due.business_days ? "1" : "0" });
          const d = data(await client.post(`/flow/v2/build/flows/${idFlow}/steps`, { body: payload }));
          const id = num(d.id_step) ?? num((d.step as Rec)?.id_step) ?? fail("etapa criada sem id_step");
          manifest.items[op.ref] = { id, pending: ["form_id"] };
          save();
          let formId = num(d.form_id) ?? num((d.form as Rec)?.id_form) ?? num((d.step as Rec)?.form_id);
          if (!formId) {
            const live = await client.get<Rec>("/flow", { query: { id_flow: String(idFlow) } });
            formId = num(((live?.flow_steps as Rec[]) ?? []).find((x) => num(x.id_step) === id)?.form_id);
          }
          manifest.items[op.ref] = { id, ...(formId ? { form_id: formId } : { pending: ["form_id"] }) };
          record(op.id, op.ref, id);
          break;
        }
        case "field.create": {
          const f = fieldOf(bp, op.ref);
          const created = await createField(session, ctx, op, f, resolver, (item) => {
            manifest.items[op.ref] = { ...item, owner: op.owner };
            save();
          });
          manifest.items[op.ref] = { id: created.id, name: created.name, owner: op.owner, ...(created.formId ? { form_id: created.formId } : {}) };
          record(op.id, op.ref, created.id);
          break;
        }
        case "item.finish": {
          const item = manifest.items[op.ref]!;
          const id = item.id;
          let formId: number | undefined;
          if (op.ref.startsWith("r:")) formId = num((await client.get<Rec>("/register", { query: { id_register: String(id) } }))?.form_id);
          else if (op.ref.startsWith("fl:")) formId = num((await client.get<Rec>("/flow", { query: { id_flow: String(id) } }))?.form_init_id);
          else if (op.ref.startsWith("st:")) {
            const live = await client.get<Rec>("/flow", { query: { id_flow: String(manifest.items[flowRef(op.ref.slice(3).split(".")[0]!)]!.id) } });
            formId = num(((live?.flow_steps as Rec[]) ?? []).find((x) => num(x.id_step) === id)?.form_id);
          }
          if (!formId) fail(`${op.ref}: não achei o form_id no destino`);
          manifest.items[op.ref] = { ...item, form_id: formId, pending: undefined };
          record(op.id, op.ref, id);
          break;
        }
        case "field.finish": {
          const item = manifest.items[op.ref]!;
          const f = fieldOf(bp, op.ref);
          const ownerRef = item.owner ?? `fl:${op.ref.slice(2).split(".")[0]}`;
          const owner = { kind: ownerRef.startsWith("r:") ? ("register" as const) : ("flow" as const), id: manifest.items[ownerRef]!.id };
          for (const step of [...(item.pending ?? [])]) {
            if (step === "variation") {
              const v = f.link?.variation ?? f.variation;
              if (v) await setLinkVariation(client, owner, item.id, v);
            } else if (step === "required") {
              await finishRequired(client, owner, item.id, f.title);
            }
            item.pending = (item.pending ?? []).filter((x) => x !== step);
            save();
          }
          manifest.items[op.ref] = { ...item, pending: undefined };
          record(op.id, op.ref, item.id);
          break;
        }
        case "field.update": {
          const item = manifest.items[op.ref]!;
          if (!item.form_id) fail(`campo ${op.ref}: form_id desconhecido no manifesto`);
          if (op.changes.max_length !== undefined) {
            await client.post("/field", { body: { id_field: item.id, form_id: item.form_id, company_id: session.companyId, max_length: op.changes.max_length } });
          }
          if (op.changes.variation !== undefined) {
            const ownerRef = item.owner ?? `fl:${op.ref.slice(2).split(".")[0]}`;
            const owner = { kind: ownerRef.startsWith("r:") ? ("register" as const) : ("flow" as const), id: manifest.items[ownerRef]!.id };
            await setLinkVariation(client, owner, item.id, op.changes.variation);
          }
          record(op.id, op.ref, item.id);
          break;
        }
        case "edges.set": {
          const idFlow = manifest.items[flowRef(op.flow)]!.id;
          for (const [a, b, isActive] of op.pairs) {
            await client.post(`/flow/v2/build/flows/${idFlow}/step-relationships`, {
              body: { flow_step_id: manifest.items[stepRef(op.flow, a)]!.id, step_available_id: manifest.items[stepRef(op.flow, b)]!.id, isActive }
            });
            manifest.done[`edge:${op.flow}:${a}>${b}`] = isActive;
          }
          save();
          break;
        }
        case "rule.field": {
          const f = fieldOf(bp, op.field);
          const rule = f.rules![op.rule]!;
          await session.kit.contracts.createFlowBuildConditional({
            idFlow: manifest.items[flowRef(op.flow)]!.id,
            target: { type: "field", idField: manifest.items[op.field]!.id },
            action: rule.action,
            conditions: rule.conditions.map(conditionInput) as never
          });
          manifest.done[op.id] = true;
          break;
        }
        case "rule.step": {
          const fl = findFlow(bp, op.flow);
          const rule = fl.step_rules[op.rule]!;
          await session.kit.contracts.createFlowBuildConditional({
            idFlow: manifest.items[flowRef(op.flow)]!.id,
            target: { type: "step", idStep: manifest.items[stepRef(op.flow, rule.to)]!.id, idStepFrom: manifest.items[stepRef(op.flow, rule.from)]!.id },
            action: rule.action,
            conditions: rule.conditions.map(conditionInput) as never
          });
          manifest.done[op.id] = true;
          break;
        }
        case "autocomplete.set": {
          const f = fieldOf(bp, op.field);
          const ac = f.autocomplete!;
          const item = manifest.items[op.field]!;
          const body: Rec = {
            id_field: item.id,
            form_id: item.form_id ?? formIdOf(`fm:${op.field.slice(2).split(".").slice(0, 2).join(".")}`),
            flow_id: manifest.items[flowRef(op.flow)]!.id,
            ac_type: ac.type,
            ac_parent_field_id: typeof ac.from === "number" ? ac.from : resolver.id(ac.from) ?? fail(`autocompletar: ${ac.from} sem id`)
          };
          if (ac.child) body.ac_child_field_id = resolver.id(ac.child) ?? fail(`autocompletar: ${ac.child} sem id`);
          if (ac.flow && ac.flow !== flowRef(op.flow)) {
            // Review do Alex (PR 32): flow_map_id só para fluxo conectado; no mesmo fluxo a tela não manda,
            // e com ele o back grava em field_map_ac e o autocompletar não funciona.
            body.flow_map_id = resolver.id(ac.flow) ?? fail(`autocompletar: ${ac.flow} sem id`);
          }
          await client.post("/form/auto-complete-rule", { body });
          manifest.done[op.id] = true;
          break;
        }
        case "cardconfig.set": {
          const f = fieldOf(bp, op.field);
          const item = manifest.items[op.field]!;
          await client.post("/field/card-config", {
            body: { id_field: item.id, form_id: item.form_id ?? formIdOf(`fm:${op.field.slice(2).split(".").slice(0, 2).join(".")}`), card_title: f.card_title ? "1" : "0", card_highlight: f.card_highlight ? "1" : "0" }
          });
          manifest.done[op.id] = true;
          break;
        }
        case "rows.insert": {
          const r = bp.registers.find((x) => x.key === op.register)!;
          const idRegister = manifest.items[registerRef(r.key)]!.id;
          const rows = r.rows.slice(op.from, op.from + op.count).map((row) => {
            const values: Rec = {};
            for (const [k, v] of Object.entries(row)) {
              if (v === undefined || v === null || v === "") continue;
              const name = manifest.items[registerFieldRef(r.key, k)]?.name ?? fail(`linha de ${r.key}: campo ${k} sem nome`);
              values[name] = v;
            }
            return { values };
          });
          for (let i = 0; i < rows.length; i += 20) {
            await client.post(`/register/v2/build/registers/${idRegister}/rows`, { body: { rows: rows.slice(i, i + 20) } });
            manifest.done[`rows:${r.key}`] = op.from + Math.min(i + 20, rows.length);
            save();
          }
          break;
        }
        case "panel.create": {
          const fl = findFlow(bp, op.flow);
          const p = fl.panels.find((x) => x.key === op.panel)!;
          const idFlow = manifest.items[flowRef(op.flow)]!.id;
          const elements = [];
          for (const e of p.elements) {
            if (e.unresolved?.length) continue;
            elements.push({
              hash: crypto.randomBytes(20).toString("hex"),
              title: e.title,
              type: e.type,
              pos_axis_x: e.layout.x,
              pos_axis_y: e.layout.y,
              width: e.layout.w,
              height: e.layout.h,
              ...resolveTokens(e.props, resolver),
              ...(e.filter ? { filter: JSON.stringify(await conditionItems(session, idFlow, e.filter, resolver, structures, "panel")) } : {})
            });
          }
          const d = data(await client.post("/panel", { body: { name: p.name, description: p.description ?? "", flow_id: idFlow, ...(p.icon ? { icon: p.icon } : {}), ...(p.color ? { color: p.color } : {}), elements } }));
          manifest.done[op.id] = num(d.id_panel) ?? true;
          record(op.id, undefined, num(d.id_panel));
          break;
        }
        case "automation.create": {
          const a = findFlow(bp, op.flow).automations.find((x) => x.key === op.automation)!;
          const id = await createAutomation(session, ctx, op.flow, a, op.active, resolver, structures);
          manifest.done[op.id] = id ?? true;
          record(op.id, undefined, id);
          break;
        }
      }
      done++;
      save();
    } catch (e) {
      failedAt = op.id;
      error = e instanceof Error ? e.message : String(e);
      save();
      break;
    }
  }

  fs.rmSync(lockPath, { force: true });
  const lines = [
    `APPLY na empresa ${session.companyId}: ${done} de ${planFile.ops.length} operações`,
    ...(failedAt ? [`PAROU em ${failedAt}: ${error}`, "O que foi criado está no manifesto. Corrija e rode plan + apply de novo: o que já existe é pulado."] : ["OK"])
  ];
  return { summaryText: lines.join("\n"), failed: !!failedAt };
}

function fail(message: string): never {
  throw new Error(message);
}

async function createField(
  session: BuilderSession,
  ctx: Ctx,
  op: Extract<Op, { kind: "field.create" }>,
  f: BlueprintField,
  resolver: RefResolver,
  persist: (item: ManifestItem) => void
): Promise<{ id: number; name: string; formId?: number }> {
  const client = session.kit.client;
  const { manifest } = ctx;
  const layout = LAYOUT.has(f.type);
  const required = !layout && f.required;
  const reqMsg = requiredMessage(f.title);
  const isRegister = op.owner.startsWith("r:");
  const ownerItem = manifest.items[op.owner]!;
  const formId = isRegister
    ? ownerItem.form_id
    : op.form === "init"
      ? ownerItem.form_id
      : manifest.items[stepRef(op.owner.slice(3), op.form)]?.form_id;

  const base: Rec = { name: op.name, type: f.type, title: f.title, index: op.index, required: required ? "1" : "0" };
  if (f.description) base.description = f.description;
  if (f.placeholder) base.placeholder = f.placeholder;
  if (f.help_text) base.help_text = f.help_text;
  if (f.variation) base.variation = f.variation;
  if (f.formula) base.formula = resolveTokens(f.formula, resolver);
  if (f.options) base.options = f.options.map((o, i) => ({ value: o.value, label: o.label, order: String(i), ...(o.hidden ? { hide: "S" } : {}) }));

  const pick = (d: Rec) => ({ id: num(d.id_field) ?? num((d.field as Rec)?.id_field), name: String(d.name ?? (d.field as Rec)?.name ?? op.name) });
  const unwrap = (r: unknown): Rec => (isRec(r) ? (isRec(r.data) ? r.data : r) : {});

  if (!op.legacy) {
    const body = { ...base, ...(required ? { validations: [{ type: "required", params: reqMsg }] } : {}) };
    const path = isRegister
      ? `/register/v2/build/registers/${ownerItem.id}/fields`
      : op.form === "init"
        ? `/flow/v2/build/flows/${ownerItem.id}/forms/${formId}/fields`
        : `/flow/v2/build/flows/${ownerItem.id}/steps/${manifest.items[stepRef(op.owner.slice(3), op.form)]!.id}/fields`;
    const got = pick(unwrap(await client.post(path, { body })));
    if (!got.id) throw new Error(`campo ${op.ref} criado sem id_field`);
    return { id: got.id, name: got.name, ...(formId ? { formId } : {}) };
  }

  // Rota legada: ligação, somente leitura, max_length ou tipo que a Build API não aceita.
  if (!formId) throw new Error(`campo ${op.ref}: form_id do destino desconhecido`);
  const body: Rec = { ...base, form_id: formId, company_id: session.companyId, user_id_creator: session.userId };
  if (f.max_length !== undefined) body.max_length = f.max_length;
  if (f.read_only) body.is_just_view = "S";
  if (f.link) {
    const target = resolver.id(f.link.target) ?? fail(`ligação ${op.ref}: ${f.link.target} sem id`);
    body.max_length = f.link.multiple ? 2 : 1;
    if (f.link.target.startsWith("fl:")) body.flow_id = target;
    else body.register_id = target;
  }
  const got = pick(unwrap(await client.post("/field", { body })));
  if (!got.id) throw new Error(`campo ${op.ref} (rota legada) criado sem id_field`);
  // Review do Alex (PR 32): o campo entra no manifesto já aqui, com o que falta; se parar no meio,
  // o próximo plano termina (field.finish) em vez de criar outro.
  const variation = f.link?.variation ?? f.variation;
  const pending: Array<"variation" | "required"> = [...(variation ? (["variation"] as const) : []), ...(required ? (["required"] as const) : [])];
  persist({ id: got.id, name: got.name, form_id: formId, ...(pending.length ? { pending } : {}) });
  const owner = { kind: isRegister ? ("register" as const) : ("flow" as const), id: ownerItem.id };
  if (variation) await setLinkVariation(client, owner, got.id, variation);
  if (required) await finishRequired(client, owner, got.id, f.title);
  return { id: got.id, name: got.name, formId };
}

/** Monta os itens de condição como a tela grava (selectedField completo), lendo o fluxo de destino. */
/** Campos padrão que só o filtro de PAINEL oferece (regra de campo/etapa/automação não). */
function panelOnlyField(id: number, structure: NonNullable<ReturnType<typeof readFlowStructure>>): Rec | undefined {
  const stepOptions = structure.steps.map((step, index) => ({ value: String(step.id_step), label: String(step.name), order: String(index) }));
  const defs: Record<number, Rec> = {
    [-5]: { type: "COMBO_BOX_FIELD", title: "Etiqueta", options: [] },
    [-6]: { type: "COMBO_BOX_USER_FIELD", title: "Criado por" },
    [-9]: { type: "DATE_PICKER_FIELD", title: "Data de Conclusão" },
    [-10]: { type: "COMBO_BOX_FIELD", title: "Etapa percorrida", options: stepOptions }
  };
  const def = defs[id];
  return def ? { id_field: id, name: String(id), index: id, description: def.title, ...def } : undefined;
}

async function conditionItems(
  session: BuilderSession,
  idFlow: number,
  conditions: BlueprintCondition[],
  resolver: RefResolver,
  structures: Map<number, ReturnType<typeof readFlowStructure>>,
  mode: "field" | "panel" = "field"
): Promise<unknown[]> {
  if (!structures.has(idFlow)) {
    structures.set(idFlow, readFlowStructure(await session.kit.client.get<unknown>("/flow", { query: { id_flow: String(idFlow), removeStepsCondicionals: "true" } })));
  }
  const structure = structures.get(idFlow);
  if (!structure) throw new Error(`não consegui ler o fluxo ${idFlow}`);
  const lookups = { usersByForm: async () => [], registerOfEntry: async () => undefined, flowOfCard: async () => undefined };
  const items = [];
  for (const [i, c] of conditions.entries()) {
    const resolved = resolveTokens(c, resolver);
    const { from_parent: fromParent, ...plain } = resolved;
    const input = { ...plain, field: typeof c.field === "number" ? c.field : resolver.id(c.field) ?? fail(`condição: ${c.field} sem id`) };
    if (fromParent && mode !== "panel") fail(`condição com valor do cartão-pai só existe em filtro (ação 47)`);
    // Painel: o filtro tem semântica própria (data relativa, campos padrão extras), então o item é
    // montado direto no formato que o painel grava, sem as checagens de regra de campo.
    const special =
      mode !== "panel"
        ? undefined
        : typeof input.field === "number" && input.field < 0
          ? (panelOnlyField(input.field, structure) ?? standardFields(structure).find((f) => Number(f.id_field) === input.field))
          : structure.fields.find((f) => Number(f.id_field) === Number(input.field));
    if (mode === "panel" && !special) throw new Error(`filtro de painel: campo ${String(input.field)} não está no fluxo ${idFlow}`);
    if (special && fromParent) {
      items.push({
        index: i,
        value: "",
        fields: [],
        comparators: [],
        selectedField: { ...special, conditionals: [] },
        selectedComparator: input.comparator,
        options: [],
        valueOptions: [],
        nameComponent: CONDITION_SOURCE_TYPES[String(special.type)]?.component ?? "OPTION_FILTER",
        value_source: "parent_field",
        parent_field_id: resolver.id(fromParent) ?? fail(`condição: ${fromParent} sem id`)
      });
      continue;
    }
    if (special) {
      // Mesmo formato dos filtros de painel gravados pela tela.
      const codes = (input.values ?? []).map((v) => String(typeof v === "object" && v !== null && "code" in v ? (v as { code: unknown }).code : v));
      const component =
        CONDITION_SOURCE_TYPES[String(special.type)]?.component ??
        (String(special.type).includes("DATE") ? "DATE_FILTER" : String(special.type).includes("COMBO") ? "OPTION_FILTER" : "TEXT_FILTER");
      items.push({
        index: i,
        value: input.value !== undefined ? String(input.value) : "",
        fields: [],
        comparators: [],
        selectedField: { ...special, conditionals: [] },
        selectedComparator: input.comparator,
        valueOptions: codes,
        nameComponent: component
      });
      continue;
    }
    items.push(await buildConditionItem(structure, input as never, i, lookups, { kind: "field", keepMisexecuted: false, preserveValues: false }));
  }
  return items;
}

async function createAutomation(
  session: BuilderSession,
  ctx: Ctx,
  flowKey: string,
  a: BlueprintAutomation,
  active: boolean,
  resolver: RefResolver,
  structures: Map<number, ReturnType<typeof readFlowStructure>>
): Promise<number | undefined> {
  const hash = () => crypto.randomBytes(20).toString("hex");
  const trigger = resolveTokens(a.trigger_config, resolver);
  const idFlow = ctx.manifest.items[flowRef(flowKey)]!.id;
  const conditionsOf = async (conditions: BlueprintCondition[]) => [
    { name: "condition", value: JSON.stringify(await conditionItems(session, idFlow, conditions, resolver, structures)) }
  ];
  const actions = [];
  for (const [i, x] of a.actions.entries()) {
    const config = resolveTokens(x.config, resolver) as Rec;
    const embedded = config.action_filter_schema as { $conditions?: BlueprintCondition[] } | undefined;
    if (embedded && typeof embedded === "object" && Array.isArray(embedded.$conditions)) {
      // Ação 47 (linkChildCardsByFilterSearch no back): `action_flow_target_id` é o CAMPO "Meus Fluxos"
      // do cartão-pai que recebe os vínculos; o fluxo-filho é o `flow_id` desse campo. Só no formato
      // antigo (com `action_link_parent_flow_field_id`) ele é o id do fluxo. Achado da Bia, 08/12/2026.
      const target = Number([config.action_flow_target_id].flat()[0]);
      if (!Number.isInteger(target) || target <= 0) fail(`automação ${a.key}: filtro sem alvo (action_flow_target_id)`);
      let childFlow: number | undefined;
      if (config.action_link_parent_flow_field_id !== undefined && config.action_link_parent_flow_field_id !== "") {
        childFlow = target;
      } else {
        const rawTarget = [x.config.action_flow_target_id].flat()[0];
        const m = typeof rawTarget === "string" ? /^@ref\(((?:f|rf):[^#)]+)#id/.exec(rawTarget) : null;
        const linkTarget = m ? fieldOf(ctx.bp, m[1]!).link?.target : undefined;
        if (linkTarget?.startsWith("fl:")) childFlow = resolver.id(linkTarget);
        if (!childFlow) {
          // alvo veio como número: acha o campo no fluxo da automação e usa o fluxo dele
          const parent = await session.kit.client.get<Rec>("/flow", { query: { id_flow: String(idFlow) } });
          const all = [((parent?.form_init as Rec)?.fields as Rec[]) ?? [], ...(((parent?.flow_steps as Rec[]) ?? []).map((st) => ((st.form as Rec)?.fields as Rec[]) ?? []))].flat();
          childFlow = num(all.find((f) => num(f.id_field) === target)?.flow_id);
        }
      }
      if (!childFlow) fail(`automação ${a.key}: o alvo ${target} não é um campo "Meus Fluxos" do fluxo da automação`);
      config.action_filter_schema = JSON.stringify(await conditionItems(session, childFlow, embedded.$conditions, resolver, structures, "panel"));
    }
    actions.push({
      hash: hash(),
      index: i + 1,
      action_id: x.action_id,
      action_config_fields: config,
      ...(x.conditions ? { action_config_conditions: await conditionsOf(x.conditions) } : {}),
      ...(x.condition_label ? { descriptionCondition: x.condition_label } : {}),
      is_contingency: x.contingency ? "S" : "N",
      ...(x.index_condition !== undefined && x.index_condition !== null ? { indexCondition: x.index_condition } : {})
    });
  }
  const body: Rec = {
    flow_id: idFlow,
    hash: hash(),
    name: a.name,
    active: active ? "S" : "N",
    on_error: a.on_error ?? "continue",
    trigger_id: a.trigger_id,
    trigger_config_fields: trigger,
    actions,
    ...(a.actions.some((x) => x.conditions) ? { conditional: "S" } : {})
  };
  if (a.flow_target) body.flow_target_id = resolver.id(a.flow_target) ?? fail(`automação ${a.key}: ${a.flow_target} sem id`);
  const r = await session.kit.client.post<unknown>("/automation", { body });
  const d = isRec(r) ? (isRec(r.data) ? r.data : r) : {};
  return num((d as Rec).id_automation);
}

export { formRef };

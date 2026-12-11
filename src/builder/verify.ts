import fs from "node:fs";

import { validateBlueprint } from "./blueprint.js";
import type { Manifest } from "./engine.js";
import { fieldRef, flowRef, registerFieldRef, registerRef, stepRef } from "./refs.js";
import type { BuilderSession } from "./session.js";

type Rec = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v));
const list = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);

/** Relê o destino e confere contra o blueprint + manifesto. Só leitura. */
export async function verify(
  session: BuilderSession,
  input: { blueprintPath: string; manifestPath: string; expectCompany: number }
): Promise<{ problems: string[]; text: string }> {
  if (session.companyId !== input.expectCompany) {
    throw new Error(`A credencial é da empresa ${session.companyId}, não da ${input.expectCompany}.`);
  }
  const client = session.kit.client;
  const { blueprint: bp, errors } = validateBlueprint(JSON.parse(fs.readFileSync(input.blueprintPath, "utf8")));
  if (errors.length) throw new Error(`Blueprint inválido: ${errors.join("; ")}`);
  const manifest = JSON.parse(fs.readFileSync(input.manifestPath, "utf8")) as Manifest;
  const problems: string[] = [];
  const P = (m: string) => problems.push(m);
  const id = (ref: string) => manifest.items[ref]?.id;
  const count = { flows: 0, steps: 0, fields: 0, registers: 0, edges: 0, rules: 0, automations: 0, panels: 0, elements: 0 };

  for (const r of bp.registers) {
    const rid = id(registerRef(r.key));
    if (!rid) { P(`cadastro ${r.key}: não está no manifesto`); continue; }
    const raw = await client.get<Rec>("/register", { query: { id_register: String(rid) } }).catch(() => undefined);
    if (!raw || num(raw.id_register) !== rid) { P(`cadastro ${r.key} (${rid}): não encontrado`); continue; }
    if (num(raw.company_id) !== session.companyId) P(`cadastro ${r.key}: de outra empresa`);
    count.registers++;
    let live = list((raw.form as Rec)?.fields);
    if (!live.length) live = list(await client.get("/field/by-register", { query: { register_id: String(rid) } }).catch(() => []));
    for (const f of r.fields) {
      const fid = id(registerFieldRef(r.key, f.key));
      const got = live.find((x) => num(x.id_field) === fid);
      if (!got) { P(`cadastro ${r.key}.${f.key}: campo ausente`); continue; }
      count.fields++;
      if (got.type !== f.type) P(`cadastro ${r.key}.${f.key}: tipo ${String(got.type)}, esperado ${f.type}`);
      if (String(got.title) !== f.title) P(`cadastro ${r.key}.${f.key}: título "${String(got.title)}"`);
    }
  }

  for (const fl of bp.flows) {
    const fidFlow = id(flowRef(fl.key));
    if (!fidFlow) { P(`fluxo ${fl.key}: não está no manifesto`); continue; }
    const raw = await client.get<Rec>("/flow", { query: { id_flow: String(fidFlow), removeStepsCondicionals: "false" } }).catch(() => undefined);
    if (!raw || num(raw.id_flow) !== fidFlow) { P(`fluxo ${fl.key} (${fidFlow}): não encontrado`); continue; }
    if (num(raw.company_id) !== session.companyId) P(`fluxo ${fl.key}: de outra empresa`);
    count.flows++;
    const steps = list(raw.flow_steps);
    const formFields = (form: string): Rec[] =>
      form === "init"
        ? list((raw.form_init as Rec)?.fields)
        : list((steps.find((s) => num(s.id_step) === id(stepRef(fl.key, form)))?.form as Rec)?.fields);
    const checkFields = (form: string, fields: typeof fl.init_fields) => {
      const live = formFields(form);
      for (const f of fields) {
        const want = id(fieldRef(fl.key, form, f.key));
        const got = live.find((x) => num(x.id_field) === want);
        if (!got) { P(`fluxo ${fl.key}.${form}.${f.key}: campo ausente`); continue; }
        count.fields++;
        if (got.type !== f.type) P(`fluxo ${fl.key}.${form}.${f.key}: tipo ${String(got.type)}, esperado ${f.type}`);
        if (String(got.title) !== f.title) P(`fluxo ${fl.key}.${form}.${f.key}: título "${String(got.title)}"`);
        if (f.options && list(got.options).length !== f.options.length) P(`fluxo ${fl.key}.${form}.${f.key}: ${list(got.options).length} opções, esperado ${f.options.length}`);
        const rules = list(got.conditionals).filter((c) => c.type === "field" && c.deleted !== "S").length;
        count.rules += rules;
        if ((f.rules?.length ?? 0) > rules) P(`fluxo ${fl.key}.${form}.${f.key}: ${rules} regras, esperado ${f.rules!.length}`);
      }
    };
    checkFields("init", fl.init_fields);
    for (const s of fl.steps) {
      const got = steps.find((x) => num(x.id_step) === id(stepRef(fl.key, s.key)));
      if (!got) { P(`fluxo ${fl.key}.${s.key}: etapa ausente`); continue; }
      count.steps++;
      if (String(got.name) !== s.name) P(`fluxo ${fl.key}.${s.key}: nome "${String(got.name)}"`);
      if ((String(got.isEndStep) === "1") !== s.end) P(`fluxo ${fl.key}.${s.key}: final = ${String(got.isEndStep)}`);
      if (s.due && num(got.due_time) !== s.due.value) P(`fluxo ${fl.key}.${s.key}: prazo ${String(got.due_time)}, esperado ${s.due.value}`);
      checkFields(s.key, s.fields);
    }

    if (fl.transitions) {
      const rel = await client.get<unknown>(`/flow/v2/build/flows/${fidFlow}/step-relationships/by-flow`).catch(() => undefined);
      const relSteps = list((rel as Rec)?.steps ?? ((rel as Rec)?.data as Rec)?.steps ?? rel);
      const blocked = new Set<string>();
      for (const s of relSteps) for (const r of list(s.relationship_steps)) if (String(r.isActive) === "0") blocked.add(`${num(s.id_step)}>${num(r.step_available_id)}`);
      const allowed = new Set(fl.transitions.map(([a, b]) => `${a}>${b}`));
      for (const a of fl.steps) for (const b of fl.steps) {
        if (a === b) continue;
        const pair = `${id(stepRef(fl.key, a.key))}>${id(stepRef(fl.key, b.key))}`;
        const open = !blocked.has(pair);
        if (open) count.edges++;
        if (open !== allowed.has(`${a.key}>${b.key}`)) P(`fluxo ${fl.key}: transição ${a.key}→${b.key} ${open ? "aberta" : "fechada"}, esperado ${open ? "fechada" : "aberta"}`);
      }
    }

    const stepRules = steps.flatMap((s) => list(s.conditionals)).filter((c) => c.type === "step" && c.deleted !== "S").length;
    if (stepRules < fl.step_rules.length) P(`fluxo ${fl.key}: ${stepRules} regras de etapa, esperado ${fl.step_rules.length}`);

    if (fl.panels.length) {
      const panels = list(await client.get("/panel/by-flow", { query: { flow_id: String(fidFlow) } }).catch(() => []));
      for (const p of fl.panels) {
        const want = manifest.done[`panel:${fl.key}.${p.key}`];
        const got = typeof want === "number" ? panels.find((x) => num(x.id_panel) === want) : panels.find((x) => x.name === p.name);
        if (!got) { P(`painel ${fl.key}.${p.key}: não encontrado`); continue; }
        count.panels++;
        const expected = p.elements.filter((e) => !e.unresolved?.length).length;
        const live = list(got.elements).length;
        count.elements += live;
        if (live !== expected) P(`painel ${fl.key}.${p.key}: ${live} elementos, esperado ${expected}`);
      }
    }

    if (fl.automations.length) {
      const autos = list(await client.get("/automation/by-flow", { query: { flow_id: String(fidFlow) } }).catch(() => []));
      for (const a of fl.automations) {
        if (a.unresolved?.some((u) => u.startsWith("condição"))) continue; // pulada de propósito no plan
        const want = manifest.done[`automation:${fl.key}.${a.key}`];
        if (!want) { P(`automação ${fl.key}.${a.key}: não criada`); continue; }
        const got = typeof want === "number" ? autos.find((x) => num(x.id_automation) === want) : autos.find((x) => x.name === a.name);
        if (!got) P(`automação ${fl.key}.${a.key}: não encontrada no fluxo`);
        else count.automations++;
      }
    }
  }

  const text = [
    `cadastros ${count.registers} · fluxos ${count.flows} · etapas ${count.steps} · campos ${count.fields} · transições abertas ${count.edges} · regras de campo ${count.rules} · automações ${count.automations} · painéis ${count.panels} (${count.elements} elementos)`,
    problems.length ? `PROBLEMAS (${problems.length}):\n- ${problems.join("\n- ")}` : "OK: o ambiente bate com o blueprint"
  ].join("\n");
  return { problems, text };
}

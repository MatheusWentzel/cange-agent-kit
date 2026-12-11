import type { CangeClient } from "../client/http.js";
import { conditionInputFromItem, parseConditionItems } from "../utils/conditionalBuilder.js";

import {
  type Blueprint,
  type BlueprintAutomation,
  type BlueprintCondition,
  type BlueprintField,
  type BlueprintFlow,
  type BlueprintPanel,
  type BlueprintRegister,
  PANEL_PROPS
} from "./blueprint.js";
import {
  fieldRef,
  flowRef,
  formRef,
  keyAllocator,
  registerFieldRef,
  registerRef,
  stepRef,
  token
} from "./refs.js";

/**
 * Snapshot: lê fluxos (e os cadastros que eles usam) e devolve um blueprint sem ids.
 * Só leitura. Tudo que aponta para fora do conjunto copiado vira aviso em `notes`
 * (e, em automação, em `unresolved`: a automação nasce desligada).
 */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const txt = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const flag = (v: unknown): boolean => v === 1 || v === "1" || v === "S" || v === true;
const HASH_RE = /\b[0-9a-f]{40}\b/g;
const LINK_TYPES = new Set(["COMBO_BOX_REGISTER_FIELD", "COMBO_BOX_FLOW_FIELD"]);

export interface SnapshotOptions {
  flowIds: number[];
  registerIds?: number[];
  /** Traz a estrutura dos cadastros usados pelos campos de ligação (padrão: sim). */
  includeLinkedRegisters?: boolean;
  /** Traz as linhas dos cadastros (padrão: não). */
  includeRows?: boolean;
  includeAutomations?: boolean;
  includePanels?: boolean;
  name?: string;
}

interface Symbols {
  step: Map<number, string>;
  field: Map<number, string>;
  form: Map<number, string>;
  flow: Map<number, string>;
  register: Map<number, string>;
  /** hash (field.name) → ref do campo */
  hash: Map<string, string>;
}

interface RawFlow {
  raw: Rec;
  key: string;
  forms: Array<{ formKey: string; fields: Rec[]; stepId?: number }>;
}

export async function snapshot(client: CangeClient, options: SnapshotOptions): Promise<Blueprint> {
  const notes: string[] = [];
  const sym: Symbols = { step: new Map(), field: new Map(), form: new Map(), flow: new Map(), register: new Map(), hash: new Map() };
  const flowKey = keyAllocator();
  const registerKey = keyAllocator();
  let companyId: number | undefined;

  // ---------- leitura dos fluxos ----------
  const flows: RawFlow[] = [];
  for (const idFlow of options.flowIds) {
    const raw = await client.get<Rec>("/flow", { query: { id_flow: String(idFlow), removeStepsCondicionals: "false" } });
    if (!isRec(raw) || num(raw.id_flow) !== idFlow) throw new Error(`GET /flow ${idFlow}: resposta inesperada`);
    companyId = companyId ?? num(raw.company_id);
    const key = flowKey(String(raw.name ?? `fluxo_${idFlow}`));
    sym.flow.set(idFlow, flowRef(key));
    const stepKey = keyAllocator();
    stepKey("init");
    const forms: RawFlow["forms"] = [];
    const init = isRec(raw.form_init) ? raw.form_init : {};
    const initFormId = num(raw.form_init_id) ?? num(init.id_form);
    if (initFormId) sym.form.set(initFormId, formRef(key, "init"));
    forms.push({ formKey: "init", fields: arr(init.fields) });
    for (const step of arr(raw.flow_steps).sort((a, b) => (num(a.index) ?? 0) - (num(b.index) ?? 0))) {
      const sk = stepKey(String(step.name ?? "etapa"));
      const idStep = num(step.id_step)!;
      sym.step.set(idStep, stepRef(key, sk));
      (step as Rec).__key = sk;
      const form = isRec(step.form) ? step.form : {};
      const formId = num(step.form_id) ?? num(form.id_form);
      if (formId) sym.form.set(formId, formRef(key, sk));
      forms.push({ formKey: sk, fields: arr(form.fields), stepId: idStep });
    }
    for (const form of forms) {
      const fk = keyAllocator();
      for (const field of form.fields.sort((a, b) => (num(a.index) ?? 0) - (num(b.index) ?? 0))) {
        const k = fk(String(field.title ?? field.type ?? "campo"));
        (field as Rec).__key = k;
        const ref = fieldRef(key, form.formKey, k);
        sym.field.set(num(field.id_field)!, ref);
        if (txt(field.name)) sym.hash.set(String(field.name), ref);
      }
    }
    flows.push({ raw, key, forms });
  }

  // ---------- cadastros ----------
  const registerQueue = [...(options.registerIds ?? [])];
  if (options.includeLinkedRegisters !== false) {
    for (const f of flows) for (const form of f.forms) for (const field of form.fields) {
      const id = num(field.register_id);
      if (id && field.type === "COMBO_BOX_REGISTER_FIELD") registerQueue.push(id);
    }
  }
  const registersRaw: Array<{ raw: Rec; key: string; fields: Rec[] }> = [];
  const seenRegisters = new Set<number>();
  while (registerQueue.length > 0) {
    const id = registerQueue.shift()!;
    if (seenRegisters.has(id)) continue;
    seenRegisters.add(id);
    const raw = await client.get<Rec>("/register", { query: { id_register: String(id) } }).catch(() => undefined);
    if (!isRec(raw) || num(raw.id_register) !== id) {
      notes.push(`Cadastro ${id} não pôde ser lido (sem acesso?): campos que apontam para ele ficaram sem ligação.`);
      continue;
    }
    const key = registerKey(String(raw.name ?? `cadastro_${id}`));
    sym.register.set(id, registerRef(key));
    const form = isRec(raw.form) ? raw.form : {};
    let fields = arr(form.fields);
    if (fields.length === 0) fields = arr(await client.get("/field/by-register", { query: { register_id: String(id) } }).catch(() => []));
    const fk = keyAllocator();
    for (const field of fields.sort((a, b) => (num(a.index) ?? 0) - (num(b.index) ?? 0))) {
      const k = fk(String(field.title ?? "campo"));
      (field as Rec).__key = k;
      const ref = registerFieldRef(key, k);
      sym.field.set(num(field.id_field)!, ref);
      if (txt(field.name)) sym.hash.set(String(field.name), ref);
      const linked = num(field.register_id);
      if (linked && field.type === "COMBO_BOX_REGISTER_FIELD" && options.includeLinkedRegisters !== false) registerQueue.push(linked);
    }
    registersRaw.push({ raw, key, fields });
  }

  const typeById = new Map<number, string>();
  for (const f of flows) for (const form of f.forms) for (const field of form.fields) typeById.set(num(field.id_field)!, String(field.type));
  for (const r of registersRaw) for (const field of r.fields) typeById.set(num(field.id_field)!, String(field.type));
  const USER_TYPES = new Set(["COMBO_BOX_USER_FIELD", "REQUESTER_FIELD"]);

  // ---------- autocompletar entre fluxos (fica em field_map_ac, só vem com o fluxo-pai) ----------
  // Para cada fluxo do conjunto que liga para outro fluxo do conjunto, lê o filho no contexto do pai.
  const acMaps = new Map<number, Rec[]>(); // id_field (filho) -> map_ac
  const flowIdsInSet = new Set(flows.map((f) => num(f.raw.id_flow)!));
  for (const parent of flows) {
    const parentId = num(parent.raw.id_flow)!;
    const children = new Set<number>();
    for (const form of parent.forms) for (const field of form.fields) {
      const target = num(field.flow_id);
      if (field.type === "COMBO_BOX_FLOW_FIELD" && target && flowIdsInSet.has(target) && target !== parentId) children.add(target);
    }
    for (const childId of children) {
      const raw = await client
        .get<Rec>("/flow", { query: { id_flow: String(childId), withAutoComplete: "true", flow_parent_id: String(parentId) } })
        .catch(() => undefined);
      const fields = [
        ...arr((raw?.form_init as Rec)?.fields),
        ...arr(raw?.flow_steps).flatMap((st) => arr((st.form as Rec)?.fields))
      ];
      for (const field of fields) {
        const maps = arr(field.map_ac).filter((m) => num(m.flow_map_id) === parentId);
        if (maps.length) acMaps.set(num(field.id_field)!, [...(acMaps.get(num(field.id_field)!) ?? []), ...maps]);
      }
    }
  }

  // ---------- pré-passe: ligações para fora do conjunto saem das tabelas de símbolo ----------
  const dropOutside = (field: Rec) => {
    const type = String(field.type);
    if (!LINK_TYPES.has(type)) return;
    const target = type === "COMBO_BOX_REGISTER_FIELD" ? sym.register.get(num(field.register_id) ?? -1) : sym.flow.get(num(field.flow_id) ?? -1);
    if (!target) {
      sym.field.delete(num(field.id_field) ?? -1);
      if (txt(field.name)) sym.hash.delete(String(field.name));
    }
  };
  for (const f of flows) for (const form of f.forms) form.fields.forEach(dropOutside);
  for (const r of registersRaw) r.fields.forEach(dropOutside);

  // ---------- conversão ----------
  const convertField = (field: Rec, where: string): BlueprintField | undefined => {
    const rawType = String(field.type);
    // Padrão da Bia: Texto Formatado no lugar de Texto Longo (Matheus, 07/12/2026).
    const type = rawType === "TEXT_LONG_FIELD" ? "INPUT_RICH_TEXT_FIELD" : rawType;
    if (rawType === "TEXT_LONG_FIELD") notes.push(`${where}: Texto Longo virou Texto Formatado (padrão).`);
    const out: BlueprintField = {
      key: String(field.__key),
      type,
      title: String(field.title ?? type),
      required: flag(field.required)
    };
    if (txt(field.description)) out.description = String(field.description);
    if (txt(field.placeholder)) out.placeholder = String(field.placeholder);
    if (txt(field.help_text)) out.help_text = String(field.help_text);
    if (field.variation !== null && field.variation !== undefined) out.variation = String(field.variation);
    if (num(field.max_length) !== undefined) out.max_length = num(field.max_length)!;
    if (flag(field.unique)) out.unique = true;
    if (flag(field.is_just_view)) out.read_only = true;
    if (flag(field.card_title)) out.card_title = true;
    if (flag(field.card_highlight)) out.card_highlight = true;
    const options = arr(field.options);
    if (options.length > 0) {
      out.options = options
        .sort((a, b) => (num(a.order) ?? 0) - (num(b.order) ?? 0))
        .map((o) => ({ value: String(o.value), label: String(o.label ?? o.value), ...(flag(o.hide) ? { hidden: true } : {}) }));
    }
    if (txt(field.formula)) {
      out.formula = String(field.formula).replace(HASH_RE, (h) => (sym.hash.has(h) ? token(sym.hash.get(h)!, "name") : h));
      const left = [...out.formula.matchAll(HASH_RE)].map((m) => m[0]);
      if (left.length) notes.push(`${where}: fórmula usa campo de fora do conjunto (${left.join(", ")}).`);
    }
    if (LINK_TYPES.has(type)) {
      const target = type === "COMBO_BOX_REGISTER_FIELD" ? sym.register.get(num(field.register_id) ?? -1) : sym.flow.get(num(field.flow_id) ?? -1);
      if (!target) {
        notes.push(`${where}: ligação com ${type === "COMBO_BOX_REGISTER_FIELD" ? "cadastro" : "fluxo"} ${field.register_id ?? field.flow_id} fora do conjunto; campo não copiado.`);
        sym.field.delete(num(field.id_field) ?? -1);
        if (txt(field.name)) sym.hash.delete(String(field.name));
        return undefined;
      }
      out.link = {
        target,
        multiple: num(field.max_length) === 2,
        ...(["1", "2", "3"].includes(String(field.variation)) ? { variation: String(field.variation) as "1" | "2" | "3" } : {})
      };
    }
    const acType = num(field.ac_type);
    const acParent = num(field.ac_parent_field_id);
    if (acType !== undefined && acParent !== undefined) {
      const from = acParent <= 0 ? acParent : sym.field.get(acParent);
      const child = num(field.ac_child_field_id);
      if (from === undefined) {
        notes.push(`${where}: autocompletar lê campo ${acParent} fora do conjunto; regra não copiada.`);
      } else {
        out.autocomplete = { type: acType, from };
        if (child && sym.field.get(child)) out.autocomplete.child = sym.field.get(child)!;
        if (typeof from === "string" && from.startsWith("f:")) out.autocomplete.flow = `fl:${from.slice(2).split(".")[0]}`;
      }
    }
    const maps = acMaps.get(num(field.id_field) ?? -1) ?? [];
    if (!out.autocomplete && maps.length) {
      const m = maps[0]!;
      const parentField = num(m.ac_parent_field_id);
      const from = parentField !== undefined && parentField <= 0 ? parentField : sym.field.get(parentField ?? -1);
      const flowMap = sym.flow.get(num(m.flow_map_id) ?? -1);
      if (from === undefined || !flowMap) {
        notes.push(`${where}: autocompletar a partir de campo de fora do conjunto; regra não copiada.`);
      } else {
        out.autocomplete = { type: num(m.ac_type) ?? 0, from, flow: flowMap };
        const child = num(m.ac_child_field_id);
        if (child && sym.field.get(child)) out.autocomplete.child = sym.field.get(child)!;
      }
      if (maps.length > 1) notes.push(`${where}: ${maps.length} regras de autocompletar do mesmo pai; copiada só a primeira.`);
    }
    const rules = arr(field.conditionals)
      .filter((c) => c.type === "field" && c.deleted !== "S")
      .map((c) => convertRule(c, `${where} (regra ${c.id_conditional})`))
      .filter((r): r is NonNullable<typeof r> => r !== undefined);
    if (rules.length) out.rules = rules;
    return out;
  };

  const convertConditions = (rawItems: unknown, where: string): BlueprintCondition[] | undefined => {
    const items = parseConditionItems(rawItems) ?? [];
    const out: BlueprintCondition[] = [];
    for (const [i, item] of items.entries()) {
      const rawItem = (isRec(item) ? item : {}) as Rec;
      if (rawItem.value_source === "parent_field") {
        // Condição dinâmica: o valor vem de um campo do cartão-pai. Sem ela o filtro pega tudo.
        const own = num((rawItem.selectedField as Rec)?.id_field);
        const parent = sym.field.get(num(rawItem.parent_field_id) ?? -1);
        const ownRef = own !== undefined && own <= 0 ? own : sym.field.get(own ?? -1);
        if (ownRef === undefined || !parent) {
          notes.push(`${where}: condição dinâmica (valor do cartão-pai) usa campo de fora do conjunto; regra não copiada.`);
          return undefined;
        }
        out.push({ field: ownRef, comparator: String(rawItem.selectedComparator ?? "Igual a"), from_parent: parent } as BlueprintCondition);
        continue;
      }
      const input = conditionInputFromItem(item, i);
      const blank = input.comparator === "Está em branco" || input.comparator === "Não está em branco";
      // Condição sem valor a tela ignora (validExec = false): não vale copiar.
      if (!blank && input.value === undefined && !input.values?.length) continue;
      const idField = typeof input.field === "number" ? input.field : num(input.field);
      let field: string | number | undefined;
      if (idField !== undefined && idField <= 0) field = idField;
      else if (idField !== undefined) field = sym.field.get(idField);
      else field = sym.hash.get(String(input.field));
      if (field === undefined) {
        notes.push(`${where}: condição usa campo de fora do conjunto; regra não copiada.`);
        return undefined;
      }
      const isUserField = typeof idField === "number" && idField > 0 && USER_TYPES.has(typeById.get(idField) ?? "");
      if (isUserField && input.values?.some((v) => String(typeof v === "object" && v !== null && "code" in v ? v.code : v) !== "-1")) {
        notes.push(`${where}: condição por usuário específico (de outro ambiente); regra não copiada.`);
        return undefined;
      }
      if ((field === -3 || field === -6) && (input.values?.length || input.value !== undefined)) {
        // Review do Alex (PR 32): retirar só esta condição deixava a regra mais larga (rodaria para todos).
        notes.push(`${where}: condição por usuário de outro ambiente; regra não copiada.`);
        return undefined;
      }
      if ((field === -4 || field === -10) && input.values?.length) {
        // Etapa / etapa percorrida: o código da opção é o id da etapa.
        const steps = input.values.map((v) => sym.step.get(Number(typeof v === "object" && v !== null && "code" in v ? v.code : v)));
        if (steps.some((x) => !x)) {
          notes.push(`${where}: condição por etapa de fora do conjunto; regra não copiada.`);
          return undefined;
        }
        out.push({ ...input, field, values: steps.map((ref) => ({ code: token(ref!, "id") })) } as BlueprintCondition);
        continue;
      }
      out.push({ ...input, field } as BlueprintCondition);
    }
    return out; // [] = todas as condições vazias (a tela ignora): sem filtro/condição
  };

  const convertRule = (c: Rec, where: string) => {
    const conditions = convertConditions(c.conditions_items, where);
    if (!conditions?.length) return undefined;
    return { action: (String(c.action) === "2" ? "2" : "1") as "1" | "2", conditions };
  };

  const registers: BlueprintRegister[] = registersRaw.map(({ raw, key, fields }) => ({
    key,
    name: String(raw.name),
    ...(txt(raw.color) ? { color: String(raw.color) } : {}),
    ...(txt(raw.icon) ? { icon: String(raw.icon) } : {}),
    private: flag(raw.isPrivate),
    fields: fields.map((f) => convertField(f, `cadastro ${key}.${String(f.__key)}`)).filter((f): f is BlueprintField => !!f),
    rows: []
  }));

  const outFlows: BlueprintFlow[] = [];
  for (const f of flows) {
    const { raw, key } = f;
    const steps = arr(raw.flow_steps).sort((a, b) => (num(a.index) ?? 0) - (num(b.index) ?? 0));
    const formFields = (formKey: string) =>
      (f.forms.find((x) => x.formKey === formKey)?.fields ?? [])
        .map((field) => convertField(field, `fluxo ${key}.${formKey}.${String(field.__key)}`))
        .filter((x): x is BlueprintField => !!x);

    const flow: BlueprintFlow = {
      key,
      name: String(raw.name),
      ...(txt(raw.color) ? { color: String(raw.color) } : {}),
      ...(txt(raw.icon) ? { icon: String(raw.icon) } : {}),
      private: flag(raw.isPrivate),
      ...(txt(raw.button_add_name) ? { button_add_name: String(raw.button_add_name) } : {}),
      init_fields: formFields("init"),
      steps: steps.map((s) => ({
        key: String(s.__key),
        name: String(s.name),
        ...(txt(s.description) ? { description: String(s.description) } : {}),
        ...(txt(s.color) ? { color: String(s.color) } : {}),
        ...(txt(s.icon) ? { icon: String(s.icon) } : {}),
        end: flag(s.isEndStep),
        ...(flag(s.isRestrictMove) ? { restrict_move: true } : {}),
        ...(num(s.due_time) ? { due: { value: num(s.due_time)!, business_days: flag(s.due_time_bd) } } : {}),
        fields: formFields(String(s.__key))
      })),
      step_rules: [],
      automations: [],
      panels: []
    };

    // transições: o Cange deixa tudo aberto quando não há linha; só `isActive = '0'` bloqueia.
    const rel = await client.get<unknown>(`/flow/v2/build/flows/${num(raw.id_flow)}/step-relationships/by-flow`).catch(() => undefined);
    const relSteps = arr(isRec(rel) ? (rel.steps ?? (isRec(rel.data) ? rel.data.steps : undefined)) : rel);
    const blocked = new Set<string>();
    for (const s of relSteps) for (const r of arr(s.relationship_steps)) {
      if (String(r.isActive) === "0") blocked.add(`${num(s.id_step)}>${num(r.step_available_id)}`);
    }
    if (relSteps.length === 0) notes.push(`fluxo ${key}: não consegui ler as transições (sem admin?); ficou o padrão aberto.`);
    if (blocked.size > 0) {
      const pairs: Array<[string, string]> = [];
      for (const a of steps) for (const b of steps) {
        if (a === b || blocked.has(`${num(a.id_step)}>${num(b.id_step)}`)) continue;
        pairs.push([String(a.__key), String(b.__key)]);
      }
      flow.transitions = pairs;
    }

    for (const s of steps) for (const c of arr(s.conditionals)) {
      if (c.type !== "step" || c.deleted === "S") continue;
      const from = sym.step.get(num(c.flow_step_parent_id) ?? -1);
      const conditions = convertConditions(c.conditions_items, `fluxo ${key} regra de etapa ${c.id_conditional}`);
      if (!from || !conditions?.length) continue;
      flow.step_rules.push({
        from: from.split(".").pop()!,
        to: String(s.__key),
        action: String(c.action) === "2" ? "2" : "1",
        conditions
      });
    }

    if (options.includeAutomations !== false) {
      const autos = arr(await client.get("/automation/by-flow", { query: { flow_id: String(num(raw.id_flow)) } }).catch(() => []));
      const ak = keyAllocator();
      for (const a of autos) {
        if (a.deleted === "S") continue;
        flow.automations.push(convertAutomation(a, ak(String(a.name ?? "automacao")), sym, `fluxo ${key}`, convertConditions));
      }
    }
    if (options.includePanels !== false) {
      const panels = arr(await client.get("/panel/by-flow", { query: { flow_id: String(num(raw.id_flow)) } }).catch(() => []));
      const pk = keyAllocator();
      for (const panel of panels.filter((x) => arr(x.elements).length > 0)) flow.panels.push(convertPanel(panel, pk(String(panel.name ?? "painel")), sym, `fluxo ${key}`, convertConditions));
    }
    outFlows.push(flow);
  }

  if (!options.includeRows) {
    if (registers.length) notes.push("Linhas dos cadastros não foram copiadas (use --rows para trazer).");
  } else {
    for (const r of registersRaw) {
      notes.push(`cadastro ${r.key}: cópia de linhas ainda não implementada no snapshot.`);
    }
  }

  return {
    version: 1,
    name: options.name ?? outFlows.map((f) => f.name).join(" + "),
    source: {
      ...(companyId !== undefined ? { company_id: companyId } : {}),
      flows: options.flowIds,
      registers: [...seenRegisters],
      taken_at: new Date().toISOString()
    },
    registers,
    flows: outFlows,
    notes
  };
}

// ---------------------------------------------------------------------------
// Automações: troca ids e hashes por refs. O que não é do conjunto vira `unresolved`.
// ---------------------------------------------------------------------------

const ID_KEY_ORDER: Array<[RegExp, keyof Symbols]> = [
  [/step/i, "step"],
  [/field/i, "field"],
  [/register/i, "register"],
  [/form/i, "form"],
  [/flow/i, "flow"]
];
const FOREIGN_KEY = /(user|tag|agent|integration|connection|profile|channel|server|template|company|label|team|group)/i;
/** Chave que guarda segredo de integração: nunca é copiada entre empresas. */
const SECRET_KEY = /(token|secret|password|senha|authorization|api[_-]?key|bearer|credential|client_secret)/i;
/** Chave cujo valor é id (e não valor de campo, como `action_fill_field_value`). */
const ID_KEY = /(^|_)(id|ids|field|fields|step|steps|flow|flows|register|registers|form)$/i;

function convertAutomation(
  a: Rec,
  key: string,
  sym: Symbols,
  where: string,
  convertConditions: (raw: unknown, where: string) => BlueprintCondition[] | undefined
): BlueprintAutomation {
  const unresolved: string[] = [];
  const parse = (v: unknown): Rec => {
    if (isRec(v)) return v;
    if (typeof v === "string" && v.trim()) {
      try {
        const p = JSON.parse(v);
        return isRec(p) ? p : {};
      } catch {
        return {};
      }
    }
    return {};
  };

  const lookupId = (keyName: string, n: number): string | undefined => {
    // Ação 47: o alvo é o campo de ligação do cartão-pai (o formato antigo usava o id do fluxo).
    if (keyName === "action_flow_target_id") return sym.field.get(n) ?? sym.flow.get(n);
    for (const [re, cat] of ID_KEY_ORDER) {
      if (re.test(keyName)) {
        const hit = (sym[cat] as Map<number, string>).get(n);
        if (hit) return hit;
      }
    }
    return undefined;
  };

  const lookupAny = (n: number): string | undefined => {
    const hits = (["step", "field", "register", "form", "flow"] as const).map((c) => sym[c].get(n)).filter(Boolean);
    return hits.length === 1 ? hits[0] : undefined;
  };

  const convertValue = (keyName: string, value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map((v) => convertValue(keyName, v)).filter((v) => v !== DROP);
    }
    if (isRec(value)) {
      return Object.fromEntries(
        Object.entries(value)
          .map(([k, v]) => [k, convertValue(k, v)] as const)
          .filter(([, v]) => v !== DROP)
      );
    }
    if (/^action_web_(body|headers?|query|auth)/i.test(keyName) && value !== "" && value !== null && value !== undefined) {
      unresolved.push(`integração HTTP: ${keyName} copiado vazio (podia ter credencial); reconfigure antes de ligar`);
      return "";
    }
    if (SECRET_KEY.test(keyName) && !/(_date|_back|_field|_field_id)$/i.test(keyName) && value !== "" && value !== null && value !== undefined) {
      // Segredo de integração (token, senha, header de autorização) nunca vai de uma empresa para outra.
      unresolved.push(`segredo removido em ${keyName}: reconfigure a credencial`);
      return "";
    }
    const isIdKey = ID_KEY.test(keyName);
    if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) {
      const n = Number(value);
      if (n <= 0) return value;
      // Review do Alex (PR 32): a chave estrangeira (usuário, etiqueta, agente...) decide antes de
      // qualquer busca, para um id de usuário não virar por coincidência o id de uma etapa.
      if (FOREIGN_KEY.test(keyName)) {
        unresolved.push(`${keyName}=${value}`);
        return DROP;
      }
      if (isIdKey) {
        const ref = lookupId(keyName, n) ?? (n >= 1000 ? lookupAny(n) : undefined);
        if (ref) return token(ref, "id", typeof value === "number");
        unresolved.push(`${keyName}=${value}`);
        return DROP;
      }
      // Chave de valor (ex.: action_fill_field_value): fica literal; se parecer id do conjunto, pede conferência.
      if (n >= 1000 && (lookupId(keyName, n) ?? lookupAny(n))) {
        unresolved.push(`${keyName}=${value}: valor igual a um id do conjunto; confira se é id ou valor`);
      }
      return value;
    }
    if (typeof value === "string") {
      if (/^\d+(->\d+)+$/.test(value)) {
        const parts = value.split("->").map((p) => sym.field.get(Number(p)));
        if (parts.every(Boolean)) return parts.map((r) => token(r!, "id")).join("->");
        unresolved.push(`${keyName}=${value}`);
        return DROP;
      }
      let out = value.replace(HASH_RE, (h) => (sym.hash.has(h) ? token(sym.hash.get(h)!, "name") : h));
      out = out.replace(/((?:field-id|field-name|id_field|name)=\\?")(\d+)(\\?")/g, (all, pre: string, id: string, post: string) => {
        const ref = sym.field.get(Number(id));
        return ref ? `${pre}${token(ref, "id")}${post}` : all;
      });
      if (/field-dynamic-tag/.test(value) && [...out.matchAll(HASH_RE)].length > 0) {
        unresolved.push(`${keyName}: texto cita campo de fora do conjunto`);
      }
      return out;
    }
    return value;
  };

  const trigger = convertValue("trigger", parse(a.trigger_config_fields)) as Rec;
  const actions = arr(a.actions)
    .filter((x) => x.deleted !== "S")
    .sort((x, y) => (num(x.index) ?? 0) - (num(y.index) ?? 0))
    .map((x) => {
      const rawConfig = parse(x.action_config_fields);
      if (typeof rawConfig.rest_config === "string" && rawConfig.rest_config.trim().startsWith("{")) {
        // Review do Alex (PR 32, bloqueante): a chamada HTTP guarda URL, headers e corpo. Header e corpo
        // podem ter token do ERP do cliente: saem vazios e a automação vira pendência.
        try {
          const rc = JSON.parse(rawConfig.rest_config) as Rec;
          const clear = (list: unknown) => (Array.isArray(list) ? list.map((h) => (isRec(h) ? { ...h, value: "" } : h)) : list);
          // Re-review do Alex: em webhook a URL é a credencial, e API de ERP leva ?token= na URL.
          // Fica só a origem (esquema + host); o caminho é refeito por quem reconfigurar.
          for (const k of ["baseUrl", "url"]) {
            if (typeof rc[k] === "string" && rc[k]) {
              try {
                rc[k] = new URL(String(rc[k])).origin;
              } catch {
                rc[k] = "";
              }
            }
          }
          rc.headers = clear(rc.headers);
          rc.queryParams = clear(rc.queryParams);
          if ("body" in rc) rc.body = "";
          if ("auth" in rc) rc.auth = null;
          rawConfig.rest_config = JSON.stringify(rc);
          unresolved.push("integração HTTP: copiada só com a origem da URL, sem caminho, headers, parâmetros e corpo (podiam ter credencial); reconfigure antes de ligar");
        } catch {
          rawConfig.rest_config = "";
          unresolved.push("integração HTTP: configuração ilegível, copiada vazia; reconfigure antes de ligar");
        }
      }
      if (typeof rawConfig.action_filter_schema === "string" && rawConfig.action_filter_schema.trim().startsWith("[")) {
        const filter = convertConditions(rawConfig.action_filter_schema, `${where} automação "${String(a.name)}" (filtro)`);
        if (!filter) unresolved.push("condição: o filtro da ação usa campo de fora do conjunto");
        rawConfig.action_filter_schema = { $conditions: filter ?? [] } as unknown as string;
      }
      const condRaw = parseList(x.action_config_conditions).find((c) => c.name === "condition")?.value;
      let conditions: BlueprintCondition[] | undefined;
      if (condRaw !== undefined) {
        conditions = convertConditions(condRaw, `${where} automação "${String(a.name)}"`);
        if (!conditions) unresolved.push("condição: a condição da ação usa campo ou usuário de fora do conjunto");
        else if (!conditions.length) conditions = undefined;
      }
      return {
        action_id: num(x.action_id)!,
        config: convertValue("action", rawConfig) as Rec,
        ...(num(x.indexCondition) !== undefined ? { index_condition: num(x.indexCondition)! } : {}),
        ...(conditions ? { conditions } : {}),
        ...(txt(x.descriptionCondition) ? { condition_label: String(x.descriptionCondition) } : {}),
        ...(flag(x.is_contingency) ? { contingency: true } : {})
      };
    });
  const flowTargetId = num(a.flow_target_id);
  const flowTarget = flowTargetId ? sym.flow.get(flowTargetId) : undefined;
  if (flowTargetId && !flowTarget) unresolved.push(`flow_target_id=${flowTargetId}`);

  const out: BlueprintAutomation = {
    key,
    name: String(a.name ?? key),
    active: false,
    source_active: String(a.active) === "S",
    trigger_id: num(a.trigger_id)!,
    trigger_config: trigger,
    ...(flowTarget ? { flow_target: flowTarget } : {}),
    ...(txt(a.on_error) ? { on_error: String(a.on_error) } : {}),
    actions: actions.length ? actions : [{ action_id: 0, config: {} }]
  };
  if (unresolved.length) out.unresolved = [...new Set(unresolved)];
  if (!actions.length) out.unresolved = [...(out.unresolved ?? []), `${where}: automação sem ações`];
  return out;
}



function convertPanel(
  panel: Rec,
  key: string,
  sym: Symbols,
  where: string,
  convertConditions: (raw: unknown, where: string) => BlueprintCondition[] | undefined
): BlueprintPanel {
  const elements = arr(panel.elements).map((e) => {
    const unresolved: string[] = [];
    const props: Rec = {};
    for (const prop of PANEL_PROPS) {
      const value = e[prop];
      if (value === null || value === undefined) continue;
      if (/_field_id$/.test(prop)) {
        const n = num(value);
        if (n === undefined || n <= 0) props[prop] = value;
        else if (sym.field.get(n)) props[prop] = token(sym.field.get(n)!, "id", typeof value === "number");
        else unresolved.push(`${prop}=${String(value)} (campo de fora do conjunto)`);
        continue;
      }
      if (prop === "pivot_config") {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        props[prop] = text
          .replace(HASH_RE, (h) => (sym.hash.has(h) ? token(sym.hash.get(h)!, "name") : h))
          .replace(/("(?:id_field|field_id|fieldId|axis_[a-z]+_field_id)"\s*:\s*"?)(\d+)/g, (all, pre: string, id: string) => {
            const ref = sym.field.get(Number(id));
            return ref ? `${pre}${token(ref, "id")}` : all;
          });
        continue;
      }
      props[prop] = value;
    }
    const label = `${where} painel "${String(panel.name)}" elemento "${String(e.title)}"`;
    const converted = e.filter ? convertConditions(e.filter, label) : [];
    if (converted === undefined) unresolved.push("filtro usa campo de fora do conjunto");
    const filter = converted?.length ? converted : undefined;
    return {
      title: String(e.title ?? ""),
      type: String(e.type),
      layout: { x: num(e.pos_axis_x) ?? 0, y: num(e.pos_axis_y) ?? 0, w: num(e.width) ?? 6, h: num(e.height) ?? 2 },
      props,
      ...(filter ? { filter } : {}),
      ...(unresolved.length ? { unresolved } : {})
    };
  });
  return {
    key,
    name: String(panel.name ?? key),
    ...(txt(panel.description) ? { description: String(panel.description) } : {}),
    ...(txt(panel.icon) ? { icon: String(panel.icon) } : {}),
    ...(txt(panel.color) ? { color: String(panel.color) } : {}),
    elements
  };
}

const DROP = Symbol("drop");

function parseList(v: unknown): Rec[] {
  if (Array.isArray(v)) return v.filter(isRec);
  if (typeof v === "string" && v.trim()) {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p.filter(isRec) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function arr(v: unknown): Rec[] {
  if (Array.isArray(v)) return v.filter(isRec);
  if (isRec(v) && Array.isArray(v.data)) return v.data.filter(isRec);
  return [];
}

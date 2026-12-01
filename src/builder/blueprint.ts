import { z } from "zod";

/**
 * Blueprint v1: a estrutura de um ambiente (ou de parte dele), sem nenhum id de ambiente.
 * Tudo que aponta para outro recurso usa ref (ver refs.ts). É o contrato entre:
 *   snapshot (ambiente → blueprint), o modelo (escreve/ajusta blueprint) e apply (blueprint → ambiente).
 */

const key = z.string().regex(/^[a-z0-9_]{1,48}$/, "chave: minúsculas, números e _");
const yn = z.boolean();

export const optionSchema = z
  .object({
    value: z.string().min(1),
    label: z.string().min(1),
    hidden: yn.optional()
  })
  .strict();

/** Condição de regra (campo ou etapa). `field` é ref de campo ou um dos campos padrão da tela (-1..-4). */
export const conditionSchema = z
  .object({
    field: z.union([z.string().min(1), z.number().int().max(0)]),
    comparator: z.string().min(1),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    values: z
      .array(z.union([z.string(), z.number(), z.object({ code: z.union([z.string(), z.number()]) }).strict()]))
      .min(1)
      .optional()
  })
  .strict();

export const fieldRuleSchema = z
  .object({
    /** "1" mostra, "2" esconde (mesmo código da tela). */
    action: z.enum(["1", "2"]),
    conditions: z.array(conditionSchema).min(1)
  })
  .strict();

export const linkSchema = z
  .object({
    /** ref `r:<cadastro>` ou `fl:<fluxo>` do próprio blueprint. */
    target: z.string().regex(/^(r|fl):/),
    multiple: yn.default(false),
    /** variation da tela: 1 busca · 2 criar novo · 3 busca ou cria. */
    variation: z.enum(["1", "2", "3"]).optional()
  })
  .strict();

export const autocompleteSchema = z
  .object({
    /** ac_type da tela (0 = valor do cartão pai). */
    type: z.number().int().default(0),
    /** ref do campo de origem ou campo padrão da tela (-1, -2 solicitante...). */
    from: z.union([z.string().regex(/^(f|rf):/), z.number().int().max(0)]),
    /** ref do campo filho (quando a regra lê um subcampo, ex.: campo de cadastro). */
    child: z.string().regex(/^(f|rf):/).optional(),
    /** ref do fluxo de onde vem o valor (pai). Deduzido de `from` quando é campo de fluxo. */
    flow: z.string().regex(/^fl:/).optional()
  })
  .strict();

export const fieldSchema = z
  .object({
    key,
    type: z.string().regex(/^[A-Z_]+_FIELD$/),
    title: z.string().min(1),
    description: z.string().optional(),
    placeholder: z.string().optional(),
    help_text: z.string().optional(),
    required: yn.default(false),
    variation: z.string().optional(),
    max_length: z.number().int().optional(),
    options: z.array(optionSchema).optional(),
    /** Fórmula com tokens `@ref(f:...#name)` no lugar do hash dos campos. */
    formula: z.string().optional(),
    unique: yn.optional(),
    read_only: yn.optional(),
    link: linkSchema.optional(),
    card_title: yn.optional(),
    card_highlight: yn.optional(),
    rules: z.array(fieldRuleSchema).optional(),
    autocomplete: autocompleteSchema.optional()
  })
  .strict();

export const stepSchema = z
  .object({
    key,
    name: z.string().min(1),
    description: z.string().optional(),
    color: z.string().optional(),
    icon: z.string().optional(),
    end: yn.default(false),
    /** só o responsável do cartão move (não restringe destinos). */
    restrict_move: yn.optional(),
    due: z
      .object({
        value: z.number().int().positive(),
        business_days: yn.default(false)
      })
      .strict()
      .optional(),
    fields: z.array(fieldSchema).default([])
  })
  .strict();

/** Regra de etapa: só deixa entrar em `to` vindo de `from` quando as condições passam. */
export const stepRuleSchema = z
  .object({
    from: key,
    to: key,
    action: z.enum(["1", "2"]),
    conditions: z.array(conditionSchema).min(1)
  })
  .strict();

export const automationSchema = z
  .object({
    key,
    name: z.string().min(1),
    /** Nasce desligada se não for dito o contrário. */
    active: yn.default(false),
    trigger_id: z.number().int(),
    /** Config com tokens `@ref(...)`. */
    trigger_config: z.record(z.string(), z.unknown()).default({}),
    flow_target: z.string().regex(/^fl:/).optional(),
    on_error: z.string().optional(),
    actions: z
      .array(
        z
          .object({
            action_id: z.number().int(),
            config: z.record(z.string(), z.unknown()).default({}),
            index_condition: z.number().int().nullable().optional(),
            /** Condição da ação (grupo condicional da tela). Mesmo formato das regras de campo. */
            conditions: z.array(conditionSchema).min(1).optional(),
            condition_label: z.string().optional(),
            contingency: yn.optional()
          })
          .strict()
      )
      .min(1),
    /** Estado na origem (snapshot). A cópia nasce sempre desligada: e-mail/Discord da origem disparariam de verdade. */
    source_active: yn.optional(),
    /** O que o snapshot não conseguiu trazer (usuário, etiqueta, integração...). Exige ajuste humano. */
    unresolved: z.array(z.string()).optional()
  })
  .strict();

/** Elemento de painel (gráfico, número, tabela). Campos dos eixos são ref de campo ou campo padrão (<= 0). */
export const panelElementSchema = z
  .object({
    title: z.string(),
    type: z.string().min(1),
    layout: z
      .object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() })
      .strict(),
    /** axis_x_field_id, calc_function, group_date, sort_by, pivot_config... (com tokens nos ids). */
    props: z.record(z.string(), z.unknown()).default({}),
    filter: z.array(conditionSchema).optional(),
    unresolved: z.array(z.string()).optional()
  })
  .strict();

export const panelSchema = z
  .object({
    key,
    name: z.string().min(1),
    description: z.string().optional(),
    icon: z.string().optional(),
    color: z.string().optional(),
    elements: z.array(panelElementSchema).default([])
  })
  .strict();

export const flowSchema = z
  .object({
    key,
    name: z.string().min(1),
    color: z.string().optional(),
    icon: z.string().optional(),
    private: yn.default(true),
    button_add_name: z.string().optional(),
    /** Gerenciar um fluxo que já existe (id no destino). Sem isso, o fluxo é sempre criado. */
    adopt: z.number().int().positive().optional(),
    init_fields: z.array(fieldSchema).default([]),
    steps: z.array(stepSchema).default([]),
    /**
     * Transições permitidas [de, para]. A matriz inteira é gravada: o que não está aqui fica bloqueado.
     * `undefined` = não mexer nas transições (deixa o padrão do Cange, que é tudo aberto).
     */
    transitions: z.array(z.tuple([key, key])).optional(),
    step_rules: z.array(stepRuleSchema).default([]),
    automations: z.array(automationSchema).default([]),
    panels: z.array(panelSchema).default([])
  })
  .strict();

export const registerSchema = z
  .object({
    key,
    name: z.string().min(1),
    color: z.string().optional(),
    icon: z.string().optional(),
    private: yn.default(false),
    adopt: z.number().int().positive().optional(),
    fields: z.array(fieldSchema).default([]),
    /** Linhas iniciais: chave do campo → valor (combo = código; ligação = não suportado ainda). */
    rows: z.array(z.record(z.string(), z.unknown())).default([])
  })
  .strict();

export const blueprintSchema = z
  .object({
    version: z.literal(1),
    name: z.string().min(1),
    description: z.string().optional(),
    source: z
      .object({
        company_id: z.number().int().optional(),
        flows: z.array(z.number().int()).optional(),
        registers: z.array(z.number().int()).optional(),
        taken_at: z.string().optional()
      })
      .strict()
      .optional(),
    registers: z.array(registerSchema).default([]),
    flows: z.array(flowSchema).default([]),
    /** Avisos do snapshot (o que ficou de fora ou precisa de ajuste). Não é aplicado. */
    notes: z.array(z.string()).default([])
  })
  .strict();

export type Blueprint = z.infer<typeof blueprintSchema>;
export type BlueprintFlow = z.infer<typeof flowSchema>;
export type BlueprintStep = z.infer<typeof stepSchema>;
export type BlueprintField = z.infer<typeof fieldSchema>;
export type BlueprintRegister = z.infer<typeof registerSchema>;
export type BlueprintAutomation = z.infer<typeof automationSchema>;
export type BlueprintCondition = z.infer<typeof conditionSchema>;
export type BlueprintPanel = z.infer<typeof panelSchema>;

/** Validação semântica além do schema: chaves únicas e refs que existem no próprio blueprint. */
export function validateBlueprint(input: unknown): { blueprint: Blueprint; errors: string[] } {
  const parsed = blueprintSchema.safeParse(input);
  if (!parsed.success) {
    return {
      blueprint: undefined as unknown as Blueprint,
      errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    };
  }
  const bp = parsed.data;
  const errors: string[] = [];
  const known = new Set<string>();
  const dup = (scope: string, keys: string[]) => {
    const seen = new Set<string>();
    for (const k of keys) {
      if (seen.has(k)) errors.push(`${scope}: chave repetida "${k}"`);
      seen.add(k);
    }
  };

  dup("cadastros", bp.registers.map((r) => r.key));
  dup("fluxos", bp.flows.map((f) => f.key));
  for (const r of bp.registers) {
    known.add(`r:${r.key}`);
    dup(`cadastro ${r.key}`, r.fields.map((f) => f.key));
    for (const f of r.fields) known.add(`rf:${r.key}.${f.key}`);
  }
  for (const fl of bp.flows) {
    known.add(`fl:${fl.key}`);
    known.add(`fm:${fl.key}.init`);
    dup(`fluxo ${fl.key} (etapas)`, fl.steps.map((s) => s.key));
    if (fl.steps.some((s) => s.key === "init")) errors.push(`fluxo ${fl.key}: "init" é reservado`);
    dup(`fluxo ${fl.key} (formulário inicial)`, fl.init_fields.map((f) => f.key));
    for (const f of fl.init_fields) known.add(`f:${fl.key}.init.${f.key}`);
    for (const s of fl.steps) {
      known.add(`st:${fl.key}.${s.key}`);
      known.add(`fm:${fl.key}.${s.key}`);
      dup(`etapa ${fl.key}.${s.key}`, s.fields.map((f) => f.key));
      for (const f of s.fields) known.add(`f:${fl.key}.${s.key}.${f.key}`);
    }
    dup(`fluxo ${fl.key} (automações)`, fl.automations.map((a) => a.key));
  }

  const checkRef = (where: string, ref: unknown) => {
    if (typeof ref === "string" && !known.has(ref)) errors.push(`${where}: ref "${ref}" não existe no blueprint`);
  };
  const tokenRefs = (where: string, value: unknown) => {
    const text = JSON.stringify(value) ?? "";
    for (const match of text.matchAll(/@ref\(([a-z]{1,2}:[^#)]+)#/g)) checkRef(where, match[1]);
  };
  const checkFields = (where: string, fields: BlueprintField[]) => {
    for (const f of fields) {
      if (f.link) checkRef(`${where}.${f.key} (ligação)`, f.link.target);
      if (f.formula) tokenRefs(`${where}.${f.key} (fórmula)`, f.formula);
      if (f.autocomplete) {
        checkRef(`${where}.${f.key} (autocompletar)`, f.autocomplete.from);
        if (f.autocomplete.child) checkRef(`${where}.${f.key} (autocompletar)`, f.autocomplete.child);
        if (f.autocomplete.flow) checkRef(`${where}.${f.key} (autocompletar)`, f.autocomplete.flow);
      }
      for (const rule of f.rules ?? []) for (const c of rule.conditions) checkRef(`${where}.${f.key} (regra)`, c.field);
      if (["COMBO_BOX_FIELD", "RADIO_BOX_FIELD", "CHECK_BOX_FIELD"].includes(f.type) && !f.options?.length) {
        errors.push(`${where}.${f.key}: ${f.type} sem opções`);
      }
      if (["COMBO_BOX_REGISTER_FIELD", "COMBO_BOX_FLOW_FIELD"].includes(f.type) && !f.link) {
        errors.push(`${where}.${f.key}: ${f.type} sem link`);
      }
    }
  };
  for (const r of bp.registers) checkFields(`cadastro ${r.key}`, r.fields);
  for (const fl of bp.flows) {
    checkFields(`fluxo ${fl.key}.init`, fl.init_fields);
    const steps = new Set(fl.steps.map((s) => s.key));
    for (const s of fl.steps) checkFields(`fluxo ${fl.key}.${s.key}`, s.fields);
    for (const [a, b] of fl.transitions ?? []) {
      if (!steps.has(a) || !steps.has(b)) errors.push(`fluxo ${fl.key}: transição ${a}→${b} com etapa que não existe`);
    }
    for (const rule of fl.step_rules) {
      if (!steps.has(rule.from) || !steps.has(rule.to)) errors.push(`fluxo ${fl.key}: regra ${rule.from}→${rule.to} com etapa que não existe`);
      for (const c of rule.conditions) checkRef(`fluxo ${fl.key} regra ${rule.from}→${rule.to}`, c.field);
    }
    dup(`fluxo ${fl.key} (painéis)`, fl.panels.map((p) => p.key));
    for (const p of fl.panels) {
      for (const e of p.elements) {
        tokenRefs(`painel ${fl.key}.${p.key} "${e.title}"`, e.props);
        for (const c of e.filter ?? []) checkRef(`painel ${fl.key}.${p.key} "${e.title}" (filtro)`, c.field);
      }
    }
    for (const a of fl.automations) {
      tokenRefs(`automação ${fl.key}.${a.key}`, [a.trigger_config, a.actions.map((x) => x.config)]);
      for (const x of a.actions) for (const c of x.conditions ?? []) checkRef(`automação ${fl.key}.${a.key} (condição)`, c.field);
      if (a.flow_target) checkRef(`automação ${fl.key}.${a.key}`, a.flow_target);
    }
  }
  return { blueprint: bp, errors };
}

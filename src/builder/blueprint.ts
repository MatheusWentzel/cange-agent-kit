import { z } from "zod";

import { CONDITION_SOURCE_TYPES } from "../utils/conditionalBuilder.js";

import { ACTIONS, TRIGGERS } from "./catalog.js";
import { VALID_FA_ICONS } from "./icons.js";

/** Chaves de config reais em produção que o catálogo público não lista (achadas pela Bia, 07/12/2026). */
const ACTION_CONFIG_EXTRA: Record<number, string[]> = {
  46: ["action_fill_field_value_type"],
  53: ["action_fill_field_value_type"]
};
/** Limite do título de elemento de painel na tela (maxLength 45); acima disso a API devolve 500. */
export const PANEL_ELEMENT_TITLE_MAX = 45;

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
      .optional(),
    /** Valor dinâmico: compara com este campo do cartão-pai (filtro da ação 47: "Fornecedor = o do pedido"). */
    from_parent: z.string().regex(/^(f|rf):/).optional()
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
      // O Cange recusa campo de ligação que aponta para o próprio fluxo ("referência circular").
      const own = where.match(/^fluxo ([a-z0-9_]+)\./)?.[1];
      if (own && f.link?.target === `fl:${own}`) {
        errors.push(`${where}.${f.key}: ligação com o próprio fluxo (o Cange recusa referência circular); crie um fluxo-filho`);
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
  errors.push(...semanticChecks(bp));
  return { blueprint: bp, errors };
}

// ---------------------------------------------------------------------------
// Checagens de conteúdo: catálogo de automação, comparador × tipo, código de opção, painel.
// ---------------------------------------------------------------------------

/** Campos padrão da tela (id negativo) e o tipo que eles têm como origem de condição. */
const SPECIAL_FIELDS: Record<number, { type: string; title: string }> = {
  [-1]: { type: "DATE_PICKER_FIELD", title: "Data de vencimento" },
  [-2]: { type: "DATE_PICKER_FIELD", title: "Data de criação" },
  [-3]: { type: "COMBO_BOX_USER_FIELD", title: "Responsável" },
  [-4]: { type: "COMBO_BOX_FIELD", title: "Etapa" },
  [-5]: { type: "COMBO_BOX_FIELD", title: "Etiqueta" },
  [-6]: { type: "COMBO_BOX_USER_FIELD", title: "Criado por" },
  [-9]: { type: "DATE_PICKER_FIELD", title: "Data de conclusão" },
  [-10]: { type: "COMBO_BOX_FIELD", title: "Etapa percorrida" }
};
export const PANEL_ELEMENT_TYPES = ["NUMBER_CHART", "BAR_CHART", "COLUMN_CHART", "LINE_CHART", "LINE_CHART_STACKED", "PIE_CHART", "DONUT_CHART", "FUNNEL_CHART", "HEAT_MAP_CHART", "PIVOT_TABLE", "SIMPLE_TABLE"];
export const PANEL_PROPS = [
  "help_text", "axis_x_field_id", "axis_x_field_type", "axis_y_field_id", "axis_y_field_type", "axis_y_field_variation",
  "group_by_field_id", "group_by_field_type", "group_by_field_date", "calc_function", "accumulated", "show_time",
  "group_date", "color", "sort_by", "pivot_config", "top_limit"
];

function semanticChecks(bp: Blueprint): string[] {
  const errors: string[] = [];
  const fieldByRef = new Map<string, BlueprintField>();
  for (const r of bp.registers) for (const f of r.fields) fieldByRef.set(`rf:${r.key}.${f.key}`, f);
  for (const fl of bp.flows) {
    for (const f of fl.init_fields) fieldByRef.set(`f:${fl.key}.init.${f.key}`, f);
    for (const st of fl.steps) for (const f of st.fields) fieldByRef.set(`f:${fl.key}.${st.key}.${f.key}`, f);
  }

  const checkCondition = (where: string, c: BlueprintCondition, mode: "rule" | "panel" = "rule") => {
    if (mode === "rule" && typeof c.field === "number" && c.field < -4) {
      errors.push(`${where}: campo padrão ${c.field} só existe em filtro de painel; em regra e automação use -1 a -4`);
      return;
    }
    const source = typeof c.field === "number" ? SPECIAL_FIELDS[c.field] : fieldByRef.get(c.field);
    if (!source) {
      if (typeof c.field === "number") errors.push(`${where}: campo padrão ${c.field} desconhecido (use -1, -2, -3, -4, -5, -6, -9 ou -10)`);
      return;
    }
    const rule = CONDITION_SOURCE_TYPES[source.type];
    if (!rule) {
      errors.push(`${where}: campo "${source.title}" (${source.type}) não pode ser origem de condição`);
      return;
    }
    if (!rule.comparators.includes(c.comparator)) {
      errors.push(`${where}: comparador "${c.comparator}" não vale para ${source.type}. Use: ${rule.comparators.join(", ")}`);
    }
    const blank = c.comparator === "Está em branco" || c.comparator === "Não está em branco";
    if (c.from_parent) {
      if (mode !== "panel") errors.push(`${where}: valor vindo do cartão-pai só existe em filtro (ação 47)`);
      else if (!fieldByRef.has(c.from_parent)) errors.push(`${where}: from_parent "${c.from_parent}" não existe no blueprint`);
      return;
    }
    if (!blank && c.value === undefined && !c.values?.length) errors.push(`${where}: condição sem valor (use "value", "values" ou "from_parent")`);
    if (rule.component === "OPTION_FILTER" && typeof c.field === "string") {
      const options = (source as BlueprintField).options;
      if (options?.length) {
        const codes = new Set(options.map((o) => o.value));
        for (const v of c.values ?? []) {
          const code = typeof v === "object" && v !== null ? String(v.code) : String(v);
          if (!codes.has(code) && !options.some((o) => o.label === code)) {
            errors.push(`${where}: valor "${code}" não é opção de "${source.title}" (códigos: ${[...codes].join(", ")})`);
          }
        }
      }
    }
    if (rule.component === "TEXT_FILTER" && ["NUMBER_FIELD", "CURRENCY_FIELD"].includes(source.type) && c.value !== undefined && Number.isNaN(Number(String(c.value).replace(",", ".")))) {
      errors.push(`${where}: valor "${String(c.value)}" não é número`);
    }
  };

  const checkConfig = (where: string, config: Record<string, unknown>, allowed: string[]) => {
    for (const k of Object.keys(config)) {
      if (!allowed.includes(k)) errors.push(`${where}: chave "${k}" não existe (aceitas: ${allowed.join(", ") || "nenhuma"})`);
    }
  };

  // Padrões da Bia (Matheus, 07/12/2026): etapa com ícone E cor planejados; Texto Formatado no lugar de
  // Texto Longo; campo de ligação sempre com busca / criar novo / busca ou cria definido.
  for (const fl of bp.flows) {
    for (const st of fl.steps) {
      if (!st.icon || !st.color) errors.push(`fluxo ${fl.key} etapa ${st.key}: defina ícone e cor da etapa (padrão: escolher com atenção, combinando com o significado da etapa)`);
    }
  }
  const everyField: Array<[string, BlueprintField]> = [
    ...bp.registers.flatMap((r) => r.fields.map((f) => [`cadastro ${r.key}.${f.key}`, f] as [string, BlueprintField])),
    ...bp.flows.flatMap((fl) => [
      ...fl.init_fields.map((f) => [`fluxo ${fl.key}.init.${f.key}`, f] as [string, BlueprintField]),
      ...fl.steps.flatMap((st) => st.fields.map((f) => [`fluxo ${fl.key}.${st.key}.${f.key}`, f] as [string, BlueprintField]))
    ])
  ];
  for (const [where, f] of everyField) {
    if (f.type === "TEXT_LONG_FIELD") errors.push(`${where}: use INPUT_RICH_TEXT_FIELD (Texto Formatado) no lugar de TEXT_LONG_FIELD`);
    if (f.link && !f.link.variation) {
      errors.push(`${where}: defina link.variation do campo de ligação ("1" buscar existente, "2" criar novo, "3" buscar ou criar)`);
    }
  }

  const checkIcon = (where: string, icon: string | undefined) => {
    if (icon !== undefined && !VALID_FA_ICONS.has(icon)) {
      errors.push(`${where}: ícone "${icon}" não existe no front (FontAwesome 5); ícone inválido quebra a tela`);
    }
  };
  for (const r of bp.registers) checkIcon(`cadastro ${r.key}`, r.icon);
  for (const fl of bp.flows) {
    checkIcon(`fluxo ${fl.key}`, fl.icon);
    for (const st of fl.steps) checkIcon(`fluxo ${fl.key} etapa ${st.key}`, st.icon);
    for (const p of fl.panels) checkIcon(`fluxo ${fl.key} painel ${p.key}`, p.icon);
  }

  for (const fl of bp.flows) {
    const where = (x: string) => `fluxo ${fl.key} ${x}`;
    const allFields = [["init", fl.init_fields], ...fl.steps.map((s) => [s.key, s.fields])] as Array<[string, BlueprintField[]]>;
    for (const [form, fields] of allFields) for (const f of fields) {
      (f.rules ?? []).forEach((r, i) => r.conditions.forEach((c, j) => checkCondition(where(`${form}.${f.key} regra ${i + 1} condição ${j + 1}`), c)));
    }
    fl.step_rules.forEach((r) => r.conditions.forEach((c, j) => checkCondition(where(`regra de etapa ${r.from}→${r.to} condição ${j + 1}`), c)));
    for (const a of fl.automations) {
      const w = where(`automação ${a.key}`);
      // Veio de snapshot (`source_active` definido): a origem roda em produção, então id e chave
      // fora do catálogo público (ação de IA, chave antiga) são reais. Escrita à mão: catálogo manda.
      const strict = a.source_active === undefined;
      const trigger = TRIGGERS[a.trigger_id];
      if (!trigger) {
        if (strict) errors.push(`${w}: trigger_id ${a.trigger_id} não existe (ver catálogo)`);
      } else if (strict) {
        checkConfig(`${w} trigger_config`, a.trigger_config, trigger.config);
      }
      a.actions.forEach((x, i) => {
        const action = ACTIONS[x.action_id];
        if (!action) {
          if (strict) errors.push(`${w} ação ${i + 1}: action_id ${x.action_id} não existe (ver catálogo)`);
        } else if (strict) {
          checkConfig(`${w} ação ${i + 1} (${action.name})`, x.config, [...action.config, ...(ACTION_CONFIG_EXTRA[x.action_id] ?? [])]);
        }
        (x.conditions ?? []).forEach((c, j) => checkCondition(`${w} ação ${i + 1} condição ${j + 1}`, c));
        if (x.action_id === 47 && !(x.config as Record<string, unknown>).action_link_parent_flow_field_id) {
          const raw = [(x.config as Record<string, unknown>).action_flow_target_id].flat()[0];
          const m = typeof raw === "string" ? /^@ref\(((?:f|rf):[^#)]+)#id/.exec(raw) : null;
          const target = m ? fieldByRef.get(m[1]!) : undefined;
          if (strict && (!target || target.type !== "COMBO_BOX_FLOW_FIELD")) {
            errors.push(`${w} ação ${i + 1}: action_flow_target_id é o campo "Meus Fluxos" (COMBO_BOX_FLOW_FIELD) do cartão-pai que recebe os vínculos, ex. ["@ref(f:pedido.init.itens#id)"]`);
          }
        }
        const embedded = (x.config as Record<string, unknown>).action_filter_schema;
        if (embedded && typeof embedded === "object" && Array.isArray((embedded as { $conditions?: unknown }).$conditions)) {
          ((embedded as { $conditions: BlueprintCondition[] }).$conditions).forEach((c, j) => {
            if (typeof c.field === "string" && !fieldByRef.has(c.field)) {
              errors.push(`${w} ação ${i + 1} filtro ${j + 1}: ref "${c.field}" não existe no blueprint`);
              return;
            }
            checkCondition(`${w} ação ${i + 1} filtro ${j + 1}`, c, "panel");
          });
        }
      });
    }
    for (const p of fl.panels) for (const e of p.elements) {
      const w = where(`painel ${p.key} "${e.title}"`);
      if (!PANEL_ELEMENT_TYPES.includes(e.type)) errors.push(`${w}: tipo "${e.type}" desconhecido (use ${PANEL_ELEMENT_TYPES.join(", ")})`);
      if (e.title.length > PANEL_ELEMENT_TITLE_MAX) errors.push(`${w}: título com ${e.title.length} caracteres; a tela aceita até ${PANEL_ELEMENT_TITLE_MAX}`);
      for (const k of Object.keys(e.props)) if (!PANEL_PROPS.includes(k)) errors.push(`${w}: prop "${k}" não existe (aceitas: ${PANEL_PROPS.join(", ")})`);
      const calc = e.props.calc_function;
      if (calc !== undefined && !["sum", "avg"].includes(String(calc))) errors.push(`${w}: calc_function "${String(calc)}" (use "sum" ou "avg")`);
      (e.filter ?? []).forEach((c, j) => checkCondition(`${w} filtro ${j + 1}`, c, "panel"));
    }
  }
  return errors;
}

import { describe, expect, it } from "vitest";

import { validateBlueprint } from "../src/builder/blueprint.js";
import { pacedClient } from "../src/builder/engine.js";
import { collectRefs, keyAllocator, resolveTokens, slugify, token } from "../src/builder/refs.js";
import { assertWritable, INTERNAL_COMPANY_ID, type BuilderSession } from "../src/builder/session.js";

const minimal = () => ({
  version: 1,
  name: "teste",
  registers: [{ key: "clientes", name: "Clientes", fields: [{ key: "nome", type: "TEXT_SHORT_FIELD", title: "Nome" }] }],
  flows: [
    {
      key: "pedidos",
      name: "Pedidos",
      init_fields: [
        { key: "cliente", type: "COMBO_BOX_REGISTER_FIELD", title: "Cliente", link: { target: "r:clientes", variation: "1" } },
        { key: "qtd", type: "NUMBER_FIELD", title: "Quantidade" },
        { key: "total", type: "FORMULA_FIELD", title: "Total", formula: `{${token("f:pedidos.init.qtd", "name")}} * 2` }
      ],
      steps: [
        { key: "novo", name: "Novo", icon: "FaInbox", color: "#4680b8" },
        { key: "feito", name: "Feito", end: true, icon: "FaCheck", color: "#2e7d32" }
      ],
      transitions: [["novo", "feito"]],
      automations: [
        {
          key: "move",
          name: "Move",
          trigger_id: 3,
          actions: [{ action_id: 10, config: { action_flow_step_id: [token("st:pedidos.feito")] } }]
        }
      ]
    }
  ]
});

describe("refs", () => {
  it("troca token inteiro por número e token no meio do texto por texto", () => {
    const resolver = { id: (r: string) => (r === "st:a.b" ? 42 : undefined), name: (r: string) => (r === "f:a.init.x" ? "h".repeat(40) : undefined) };
    expect(resolveTokens({ a: token("st:a.b", "id", true), b: [token("st:a.b")] }, resolver)).toEqual({ a: 42, b: ["42"] });
    expect(resolveTokens(`{${token("f:a.init.x", "name")}} + 1`, resolver)).toBe(`{${"h".repeat(40)}} + 1`);
  });

  it("lança quando falta destino para uma ref", () => {
    const resolver = { id: () => undefined, name: () => undefined };
    expect(() => resolveTokens(token("st:x.y"), resolver)).toThrow(/st:x\.y/);
  });

  it("coleta refs e gera chaves únicas", () => {
    expect([...collectRefs({ a: [token("fl:x"), `x ${token("f:x.init.y", "name")}`] })]).toEqual(["fl:x", "f:x.init.y"]);
    const next = keyAllocator();
    expect([next("Aprovação"), next("Aprovação"), next("")]).toEqual(["aprovacao", "aprovacao_2", "item"]);
    expect(slugify("Ag. Funcional / Pré-merge")).toBe("ag_funcional_pre_merge");
  });
});

describe("blueprint", () => {
  it("aceita o mínimo válido", () => {
    expect(validateBlueprint(minimal()).errors).toEqual([]);
  });

  it("acusa ref inexistente, combo sem opções e transição para etapa que não existe", () => {
    const bp = minimal() as any;
    bp.flows[0].init_fields[0].link.target = "r:fornecedores";
    bp.flows[0].init_fields.push({ key: "tipo", type: "COMBO_BOX_FIELD", title: "Tipo" });
    bp.flows[0].transitions.push(["novo", "cancelado"]);
    bp.flows[0].automations[0].actions[0].config.action_flow_step_id = [token("st:pedidos.cancelado")];
    const { errors } = validateBlueprint(bp);
    expect(errors.join("\n")).toMatch(/r:fornecedores/);
    expect(errors.join("\n")).toMatch(/sem opções/);
    expect(errors.join("\n")).toMatch(/novo→cancelado/);
    expect(errors.join("\n")).toMatch(/st:pedidos\.cancelado/);
  });

  it("recusa chave repetida e chave reservada", () => {
    const bp = minimal() as any;
    bp.flows[0].steps.push({ key: "novo", name: "De novo", icon: "FaInbox", color: "#000000" }, { key: "init", name: "Init", icon: "FaInbox", color: "#000000" });
    const { errors } = validateBlueprint(bp);
    expect(errors.join("\n")).toMatch(/repetida "novo"/);
    expect(errors.join("\n")).toMatch(/"init" é reservado/);
  });
});

describe("trava de escrita", () => {
  const session = (companyId: number) => ({ companyId, userId: 1 }) as unknown as BuilderSession;
  it("exige --expect-company igual à credencial", () => {
    expect(() => assertWritable(session(500), undefined)).toThrow(/expect-company/);
    expect(() => assertWritable(session(500), 501)).toThrow(/500/);
    expect(() => assertWritable(session(500), 500)).not.toThrow();
  });
  it("nunca escreve na empresa interna", () => {
    expect(() => assertWritable(session(INTERNAL_COMPANY_ID), INTERNAL_COMPANY_ID)).toThrow(/interna/);
  });
});

describe("isolamento (decisão do Matheus, 01/12/2026)", () => {
  it("o builder não é exportado pelo kit, nem registrado no CLI principal, nem vira bin", async () => {
    const fs = await import("node:fs");
    const index = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    const cli = fs.readFileSync(new URL("../src/cli/index.ts", import.meta.url), "utf8");
    const contracts = fs.readFileSync(new URL("../src/contracts/index.ts", import.meta.url), "utf8");
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    for (const text of [index, cli, contracts]) expect(text).not.toMatch(/builder\//);
    expect(JSON.stringify(pkg.bin ?? {})).not.toMatch(/builder/);
    expect(JSON.stringify(pkg.exports ?? {})).not.toMatch(/builder/);
  });
});

describe("checagem de conteúdo (achados do teste da Bia, 01/12/2026)", () => {
  const withAutomation = (auto: Record<string, unknown>) => {
    const bp = minimal() as any;
    bp.flows[0].automations = [{ key: "a", name: "A", ...auto }];
    return validateBlueprint(bp).errors.join("\n");
  };
  it("recusa gatilho, ação e chave de config inventados", () => {
    expect(withAutomation({ trigger_id: 777, actions: [{ action_id: 10, config: {} }] })).toMatch(/trigger_id 777/);
    expect(withAutomation({ trigger_id: 3, actions: [{ action_id: 999, config: {} }] })).toMatch(/action_id 999/);
    expect(withAutomation({ trigger_id: 20, trigger_config: { trigger_field_id: ["1"] }, actions: [{ action_id: 10, config: {} }] })).toMatch(/trigger_button_field_id/);
  });
  it("tolera id fora do catálogo quando a automação veio de snapshot", () => {
    expect(withAutomation({ trigger_id: 3, source_active: true, actions: [{ action_id: 2, config: { x: 1 } }] })).toBe("");
  });
  it("recusa comparador que não vale para o tipo e código de opção inexistente", () => {
    const bp = minimal() as any;
    bp.flows[0].init_fields.push(
      { key: "tipo", type: "COMBO_BOX_FIELD", title: "Tipo", options: [{ value: "1", label: "A" }] },
      { key: "obs", type: "TEXT_SHORT_FIELD", title: "Obs", rules: [
        { action: "1", conditions: [{ field: "f:pedidos.init.tipo", comparator: "Igual a", values: [{ code: "9" }] }] },
        { action: "1", conditions: [{ field: "f:pedidos.init.qtd", comparator: "Contém", value: "5" }] },
        { action: "1", conditions: [{ field: "f:pedidos.init.qtd", comparator: "Maior que", value: "abc" }] }
      ] }
    );
    const errors = validateBlueprint(bp).errors.join("\n");
    expect(errors).toMatch(/"9" não é opção/);
    expect(errors).toMatch(/"Contém" não vale para NUMBER_FIELD/);
    expect(errors).toMatch(/"abc" não é número/);
  });
  it("recusa tipo e prop de painel inventados e calc_function fora de sum/avg", () => {
    const bp = minimal() as any;
    bp.flows[0].panels = [{ key: "p", name: "P", elements: [
      { title: "x", type: "DONUT", layout: { x: 0, y: 0, w: 6, h: 2 }, props: { value_field_id: 1, calc_function: "count" } }
    ] }];
    const errors = validateBlueprint(bp).errors.join("\n");
    expect(errors).toMatch(/"DONUT"/); // DONUT_CHART existe; "DONUT" não
    expect(errors).toMatch(/value_field_id/);
    expect(errors).toMatch(/count/);
  });
});

describe("ícone", () => {
  it("recusa ícone do FontAwesome 6 (quebra a tela) e aceita FA5", () => {
    const bp = minimal() as any;
    bp.flows[0].icon = "FaCircleXmark";
    bp.flows[0].steps[0].icon = "FaTools";
    const errors = validateBlueprint(bp).errors.join("\n");
    expect(errors).toMatch(/FaCircleXmark/);
    expect(errors).not.toMatch(/FaTools/);
  });
});

describe("referência circular", () => {
  it("recusa campo de ligação para o próprio fluxo", () => {
    const bp = minimal() as any;
    bp.flows[0].steps[1].fields = [{ key: "pai", type: "COMBO_BOX_FLOW_FIELD", title: "Pai", link: { target: "fl:pedidos", variation: "1" } }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/referência circular/);
  });
});


describe("padrões da Bia (Matheus, 07/12/2026)", () => {
  it("exige ícone e cor em toda etapa", () => {
    const bp = minimal() as any;
    delete bp.flows[0].steps[0].icon;
    delete bp.flows[0].steps[1].color;
    const errors = validateBlueprint(bp).errors.join("\n");
    expect(errors).toMatch(/etapa novo: defina ícone e cor/);
    expect(errors).toMatch(/etapa feito: defina ícone e cor/);
  });
  it("recusa Texto Longo e pede Texto Formatado", () => {
    const bp = minimal() as any;
    bp.flows[0].init_fields.push({ key: "obs", type: "TEXT_LONG_FIELD", title: "Observação" });
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/INPUT_RICH_TEXT_FIELD/);
  });
  it("exige busca / criar / busca ou cria no campo de ligação", () => {
    const bp = minimal() as any;
    delete bp.flows[0].init_fields[0].link.variation;
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/link.variation/);
  });
});

describe("achados da demo de Compras (Bia, 07/12/2026)", () => {
  it("aceita a chave action_fill_field_value_type nas ações 46 e 53", () => {
    const bp = minimal() as any;
    bp.flows[0].automations = [{ key: "a", name: "A", trigger_id: 3, actions: [{ action_id: 46, config: { action_fill_field_id: ["1"], action_fill_field_value: "x", action_fill_field_value_type: "fixed" } }] }];
    expect(validateBlueprint(bp).errors).toEqual([]);
  });
  it("recusa título de elemento de painel acima de 45 caracteres", () => {
    const bp = minimal() as any;
    bp.flows[0].panels = [{ key: "p", name: "P", elements: [{ title: "x".repeat(46), type: "BAR_CHART", layout: { x: 0, y: 0, w: 6, h: 2 }, props: {} }] }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/até 45/);
  });
  it("confere as refs do filtro da ação 47", () => {
    const bp = minimal() as any;
    bp.flows[0].init_fields.push({ key: "filhos", type: "COMBO_BOX_FLOW_FIELD", title: "Filhos", link: { target: "fl:pedidos", variation: "2" } });
    bp.flows[0].automations = [{ key: "a", name: "A", trigger_id: 1, trigger_config: { trigger_flow_step_id: ["@ref(st:pedidos.novo#id)"] }, actions: [
      { action_id: 47, config: { action_flow_target_id: ["@ref(f:pedidos.init.filhos#id)"], action_filter_schema: { $conditions: [{ field: "f:pedidos.init.nao_existe", comparator: "Igual a", value: "1" }] } } }
    ] }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/nao_existe/);
  });
});


describe("ritmo e nova tentativa (API instável na demo de Compras)", () => {
  const flaky = (failures: number) => {
    let calls = 0;
    const client = {
      post: async () => {
        calls++;
        if (calls <= failures) throw Object.assign(new Error("500"), { status: 500 });
        return { ok: true };
      }
    } as any;
    return { client, calls: () => calls };
  };
  it("repete gravação idempotente quando a API devolve 5xx", async () => {
    const f = flaky(2);
    const c = pacedClient(f.client, { gapMs: 0, backoffMs: [0, 0, 0] });
    await expect(c.post("/flow/v2/build/flows/1/step-relationships", {})).resolves.toEqual({ ok: true });
    expect(f.calls()).toBe(3);
  });
  it("não repete criação (poderia duplicar)", async () => {
    const f = flaky(1);
    const c = pacedClient(f.client, { gapMs: 0, backoffMs: [0] });
    await expect(c.post("/flow/v2/build/flows/1/steps", {})).rejects.toThrow("500");
    expect(f.calls()).toBe(1);
  });
});

describe("condição dinâmica do filtro (valor do cartão-pai)", () => {
  const withFilter = (cond: Record<string, unknown>) => {
    const bp = minimal() as any;
    bp.flows[0].init_fields.push({ key: "cod", type: "TEXT_SHORT_FIELD", title: "Código" });
    bp.registers.push({ key: "aux", name: "Aux", fields: [{ key: "n", type: "TEXT_SHORT_FIELD", title: "N" }] });
    bp.flows.push({ key: "filhos", name: "Filhos", steps: [{ key: "a", name: "A", icon: "FaInbox", color: "#111111" }] });
    bp.flows[0].init_fields.push({ key: "itens", type: "COMBO_BOX_FLOW_FIELD", title: "Itens", link: { target: "fl:filhos", variation: "2", multiple: true } });
    bp.flows[0].automations = [{ key: "a", name: "A", trigger_id: 1, trigger_config: { trigger_flow_step_id: ["@ref(st:pedidos.novo#id)"] }, actions: [
      { action_id: 47, config: { action_flow_target_id: ["@ref(f:pedidos.init.itens#id)"], action_filter_schema: { $conditions: [cond] } } }
    ] }];
    return validateBlueprint(bp).errors.join("\n");
  };
  it("aceita from_parent no filtro da ação 47", () => {
    expect(withFilter({ field: "f:pedidos.init.cod", comparator: "Igual a", from_parent: "f:pedidos.init.qtd" })).toBe("");
  });
  it("acusa from_parent que não existe", () => {
    expect(withFilter({ field: "f:pedidos.init.cod", comparator: "Igual a", from_parent: "f:pedidos.init.zzz" })).toMatch(/from_parent/);
  });
  it("recusa from_parent em regra de campo", () => {
    const bp = minimal() as any;
    bp.flows[0].init_fields[1].rules = [{ action: "1", conditions: [{ field: "f:pedidos.init.qtd", comparator: "Igual a", from_parent: "f:pedidos.init.qtd" }] }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/cartão-pai só existe em filtro/);
  });
});

describe("review do Alex (PR 32)", () => {
  // Fluxo mínimo da origem: 2 etapas, 1 campo, automações de teste.
  const STEP_A = 5001, STEP_B = 5002, FIELD = 7001;
  const flowRaw = {
    id_flow: 900, name: "Compras", company_id: 50, form_init_id: 1, isPrivate: "1", color: "#000", icon: "FaInbox",
    form_init: { id_form: 1, fields: [{ id_field: FIELD, name: "a".repeat(40), type: "TEXT_SHORT_FIELD", title: "Pedido", index: 0, required: 0 }] },
    flow_steps: [
      { id_step: STEP_A, name: "Novo", index: 0, form_id: 2, color: "#111", icon: "FaInbox", isEndStep: "0", form: { id_form: 2, fields: [] } },
      { id_step: STEP_B, name: "Feito", index: 1, form_id: 3, color: "#222", icon: "FaCheck", isEndStep: "1", form: { id_form: 3, fields: [] } }
    ]
  };
  const respCond = JSON.stringify([{ index: 0, selectedField: { id_field: -3, name: "-3", type: "COMBO_BOX_USER_FIELD" }, selectedComparator: "Igual a", value: "", valueOptions: ["76"], nameComponent: "OPTION_FILTER" }]);
  const automations = [
    { id_automation: 1, name: "HTTP", active: "S", trigger_id: 1, trigger_config_fields: JSON.stringify({ trigger_flow_step_id: [String(STEP_A)] }),
      actions: [{ action_id: 51, index: 1, action_config_fields: JSON.stringify({ rest_config: JSON.stringify({ method: "POST", baseUrl: "https://erp.exemplo/api/v1?token=segredo123segredo123", headers: [{ key: "Authorization", value: "Bearer segredo123segredo123" }], body: "{\"token\":\"x\"}" }) }) }] },
    { id_automation: 4, name: "Spedy", active: "S", trigger_id: 1, trigger_config_fields: JSON.stringify({ trigger_flow_step_id: [String(STEP_A)] }),
      actions: [{ action_id: 999, index: 1, action_config_fields: JSON.stringify({ action_spedy_invoice_authorization_date_back: "data_x", action_api_token: "abc123" }) }] },
    { id_automation: 2, name: "Usuário", active: "S", trigger_id: 1, trigger_config_fields: JSON.stringify({ trigger_flow_step_id: [String(STEP_A)] }),
      actions: [{ action_id: 7, index: 1, action_config_fields: JSON.stringify({ action_user_id: STEP_B }) }] },
    { id_automation: 3, name: "Responsável", active: "S", trigger_id: 1, trigger_config_fields: JSON.stringify({ trigger_flow_step_id: [String(STEP_A)] }),
      actions: [{ action_id: 10, index: 1, indexCondition: 1, action_config_conditions: JSON.stringify([{ name: "condition", value: respCond }]), action_config_fields: JSON.stringify({ action_flow_step_id: [String(STEP_B)] }) }] }
  ];
  const fake = {
    get: async (path: string) => {
      if (path === "/flow") return flowRaw;
      if (path.endsWith("/step-relationships/by-flow")) return { steps: [] };
      if (path === "/automation/by-flow") return automations;
      if (path === "/panel/by-flow") return [];
      return [];
    }
  } as any;

  it("tira headers e corpo da chamada HTTP e marca como pendência (nasce desligada)", async () => {
    const { snapshot } = await import("../src/builder/snapshot.js");
    const bp = await snapshot(fake, { flowIds: [900] });
    const http = bp.flows[0]!.automations.find((a) => a.name === "HTTP")!;
    const rc = JSON.parse(String(http.actions[0]!.config.rest_config));
    expect(JSON.stringify(bp)).not.toMatch(/segredo123/);
    expect(rc.headers[0].value).toBe("");
    expect(rc.body).toBe("");
    expect(rc.baseUrl).toBe("https://erp.exemplo");
    expect(http.active).toBe(false);
    expect(http.unresolved?.join(" ")).toMatch(/integração HTTP/);
  });

  it("campo de retorno com 'authorization' no nome não é tratado como segredo (Spedy); token é", async () => {
    const { snapshot } = await import("../src/builder/snapshot.js");
    const bp = await snapshot(fake, { flowIds: [900] });
    const cfg = bp.flows[0]!.automations.find((a) => a.name === "Spedy")!.actions[0]!.config;
    expect(cfg.action_spedy_invoice_authorization_date_back).toBe("data_x");
    expect(cfg.action_api_token).toBe("");
  });

  it("id de usuário não vira id de etapa por coincidência", async () => {
    const { snapshot } = await import("../src/builder/snapshot.js");
    const bp = await snapshot(fake, { flowIds: [900] });
    const a = bp.flows[0]!.automations.find((x) => x.name === "Usuário")!;
    expect(JSON.stringify(a.actions[0]!.config)).not.toMatch(/@ref/);
    expect(a.unresolved?.join(" ")).toMatch(/action_user_id/);
  });

  it("condição por Responsável não é copiada: a automação não é criada", async () => {
    const { snapshot } = await import("../src/builder/snapshot.js");
    const bp = await snapshot(fake, { flowIds: [900] });
    const a = bp.flows[0]!.automations.find((x) => x.name === "Responsável")!;
    expect(a.unresolved?.some((u) => u.startsWith("condição"))).toBe(true);
  });

  it("recusa rodar dentro do runner", async () => {
    const { openSession } = await import("../src/builder/session.js");
    const before = { ...process.env };
    process.env.CANGE_BUILDER_ENABLE = "1";
    process.env.RUNNER_CARD_ID = "123";
    try {
      await expect(openSession()).rejects.toThrow(/runner/);
    } finally {
      process.env = before;
    }
  });

  it("item que ficou pela metade vira passo de término no plano", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { plan } = await import("../src/builder/engine.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "builder-"));
    const bpPath = path.join(dir, "bp.json");
    const manPath = path.join(dir, "m.json");
    fs.writeFileSync(bpPath, JSON.stringify(minimal()));
    fs.writeFileSync(manPath, JSON.stringify({ version: 1, company_id: 500, items: { "fl:pedidos": { id: 77, pending: ["form_id"] } }, done: {}, journal: [] }));
    const client = { get: async (p: string) => (p === "/flow/my-flows" ? [{ id_flow: 77, name: "Pedidos" }] : p === "/flow" ? { flow_steps: [], form_init: { fields: [] } } : []) } as any;
    const out = await plan({ companyId: 500, userId: 1, kit: { client } } as any, { blueprintPath: bpPath, manifestPath: manPath, expectCompany: 500 });
    expect(out.ops.some((o) => o.kind === "item.finish" && o.id === "item.finish:fl:pedidos")).toBe(true);
    expect(out.ops.some((o) => o.kind === "flow.create")).toBe(false);
  });
});


describe("ação 47: alvo é o campo Meus Fluxos (achado da Bia, 08/12/2026)", () => {
  it("recusa id de fluxo no action_flow_target_id", () => {
    const bp = minimal() as any;
    bp.flows[0].automations = [{ key: "a", name: "A", trigger_id: 1, trigger_config: { trigger_flow_step_id: ["@ref(st:pedidos.novo#id)"] }, actions: [
      { action_id: 47, config: { action_flow_target_id: ["@ref(fl:pedidos#id)"], action_filter_schema: { $conditions: [{ field: -4, comparator: "Igual a", values: [{ code: "@ref(st:pedidos.novo#id)" }] }] } } }
    ] }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/campo "Meus Fluxos"/);
  });
});

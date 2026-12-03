import { describe, expect, it } from "vitest";

import { validateBlueprint } from "../src/builder/blueprint.js";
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
        { key: "cliente", type: "COMBO_BOX_REGISTER_FIELD", title: "Cliente", link: { target: "r:clientes" } },
        { key: "qtd", type: "NUMBER_FIELD", title: "Quantidade" },
        { key: "total", type: "FORMULA_FIELD", title: "Total", formula: `{${token("f:pedidos.init.qtd", "name")}} * 2` }
      ],
      steps: [
        { key: "novo", name: "Novo" },
        { key: "feito", name: "Feito", end: true }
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
    bp.flows[0].steps.push({ key: "novo", name: "De novo" }, { key: "init", name: "Init" });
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
    bp.flows[0].steps[1].fields = [{ key: "pai", type: "COMBO_BOX_FLOW_FIELD", title: "Pai", link: { target: "fl:pedidos" } }];
    expect(validateBlueprint(bp).errors.join("\n")).toMatch(/referência circular/);
  });
});

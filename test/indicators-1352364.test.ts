import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { INDICATOR_MAX_ROWS, NO_INDICATORS_MESSAGE, UNSUPPORTED_MESSAGE, parsePanelConditions } from "../src/contracts/indicators.js";
import { isWriteRequest } from "../src/utils/forceDryRun.js";

/** Card #1352364: o indicador lido pelo agente = o da aba Painel (mesmo filtro, mesmos arquivados). */
const envBackup = { ...process.env };
const FILTER = [{ index: 0, value: "", valueOptions: ["9224"], nameComponent: "OPTION_FILTER", selectedField: { id_field: -3 } }];

const element = (hash: string, over: Record<string, unknown> = {}) => ({
  id_panel_element: 7, hash, title: `Indicador ${hash}`, type: "NUMBER_CHART", axis_x_field_id: null, axis_y_field_id: -1,
  axis_y_field_type: null, axis_y_field_variation: null, calc_function: "count", accumulated: null, show_time: null,
  top_limit: null, filter: null, pivot_config: null, ...over
});
const panel = (id: number, name: string, elements: unknown[], over: Record<string, unknown> = {}) => ({
  id_panel: id, name, flow_id: 192, schema_view: null, isWithArchived: null, elements, ...over
});

describe("indicator (CLI)", () => {
  let panels: unknown = [];
  let panelStatus = 200;
  let calc: unknown = {};
  let bodies: Array<Record<string, unknown>> = [];
  let paths: string[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];

  beforeEach(() => {
    process.env.CANGE_ACCESS_TOKEN = "token";
    panelStatus = 200;
    calc = { data: [{ label: "Total", value: "12", id: "Total" }], panelDataEngine: "v2", unsupportedV2: false };
    bodies = [];
    paths = [];
    stdout.length = 0;
    stderr.length = 0;
    vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => (stdout.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c: string | Uint8Array) => (stderr.push(String(c)), true));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (url.pathname === "/panel/by-flow") return json(panelStatus === 200 ? panels : { message: "Sem acesso" }, panelStatus);
      if (url.pathname === "/panel/data-element/v2") {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json(calc);
      }
      return json({}, 404);
    });
  });
  afterEach(() => {
    process.env = { ...envBackup };
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  async function cli(...args: string[]): Promise<Record<string, unknown>> {
    stdout.length = 0;
    await createProgram().parseAsync(["node", "cange", "--output", "json", ...args]);
    const text = stdout.join("").trim();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }
  const read = (hash = "a") => cli("indicator", "get", "--flow-id", "192", "--hash", hash);

  it("list: painéis com filtro e arquivados, título repetido em painéis diferentes, sem EMBED", async () => {
    panels = [
      panel(1, "Página 1", [element("a", { title: "Abertos" }), element("x", { type: "EMBED" })]),
      panel(2, "Diretoria", [element("b", { title: "Abertos", type: "PIE_CHART" })], { schema_view: JSON.stringify(FILTER), isWithArchived: "S" })
    ];
    expect(await cli("indicator", "list", "--flow-id", "192")).toEqual({
      flowId: 192,
      total: 2,
      panels: [
        { id: 1, name: "Página 1", hasFilter: false, includesArchived: false, indicators: [{ hash: "a", title: "Abertos", type: "NUMBER_CHART" }] },
        { id: 2, name: "Diretoria", hasFilter: true, includesArchived: true, indicators: [{ hash: "b", title: "Abertos", type: "PIE_CHART" }] }
      ]
    });
  });

  it("fluxo sem painel: total 0 com a mensagem, e o get não calcula nada", async () => {
    panels = [];
    expect(await cli("indicator", "list", "--flow-id", "192")).toEqual({ flowId: 192, total: 0, panels: [], message: NO_INDICATORS_MESSAGE });
    await read();
    expect(process.exitCode).not.toBe(0);
    expect(stdout.join("") + stderr.join("")).toContain(NO_INDICATORS_MESSAGE);
    expect(paths).not.toContain("/panel/data-element/v2");
  });

  it("get: manda o elemento inteiro, sem filtro e sem arquivados quando o painel não tem", async () => {
    panels = [panel(1, "Página 1", [element("a")])];
    expect(await read()).toEqual({
      flowId: 192, panel: { id: 1, name: "Página 1" }, hash: "a", title: "Indicador a", type: "NUMBER_CHART",
      filterApplied: false, includesArchived: false, engine: "v2", unsupported: false, total: 1, rows: [{ label: "Total", value: 12 }]
    });
    expect(bodies).toEqual([{ flow_id: 192, element: element("a"), includeEngineMetadata: true }]);
  });

  it("get: aplica o filtro salvo e os arquivados do painel, como a tela", async () => {
    panels = [panel(1, "Outro", [element("z")]), panel(2, "Meu", [element("a")], { schema_view: JSON.stringify(FILTER), isWithArchived: "S" })];
    expect(await read()).toMatchObject({ panel: { id: 2, name: "Meu" }, filterApplied: true, includesArchived: true });
    expect(bodies[0]).toMatchObject({ conditions: FILTER, isIgnoringArchived: true });
  });

  it("filtro vazio ou inválido vale como sem filtro", async () => {
    for (const bad of [undefined, null, "", "{", "null", '{"a":1}']) expect(parsePanelConditions(bad)).toBeUndefined();
    panels = [panel(1, "P", [element("a")], { schema_view: "[]", isWithArchived: "N" })];
    expect(await read()).toMatchObject({ filterApplied: false, includesArchived: false });
    expect(bodies[0]).not.toHaveProperty("isIgnoringArchived");
  });

  it("sem suporte: diz que não dá para calcular, nunca zero", async () => {
    panels = [panel(1, "P", [element("a")])];
    calc = { data: [], panelDataEngine: "v2", unsupportedV2: true };
    const out = await read();
    expect(out).toMatchObject({ unsupported: true, message: UNSUPPORTED_MESSAGE, rows: [] });
  });

  it("hash inexistente: erro com a sugestão de listar", async () => {
    panels = [panel(1, "P", [element("a")])];
    await read("nao-existe");
    expect(process.exitCode).not.toBe(0);
    expect(stdout.join("") + stderr.join("")).toMatch(/Indicador não encontrado.*indicator list --flow-id 192/);
    expect(bodies).toEqual([]);
  });

  it("sem acesso ao fluxo: erro, sem calcular", async () => {
    panelStatus = 404;
    await read();
    expect(process.exitCode).not.toBe(0);
    expect(bodies).toEqual([]);
  });

  it("gráfico com série: rótulo, série e valor; unidade em R$", async () => {
    panels = [panel(1, "P", [element("a", { type: "COLUMN_GROUPED_CHART", axis_y_field_id: 9, axis_y_field_type: "CURRENCY_FIELD" })])];
    calc = { data: [{ label: "Compra", value: 10.5, id: "Compra", labelAux: "Ana", groupBy: "Ana", code: 1 }], panelDataEngine: "legacy", unsupportedV2: false };
    expect(await read()).toMatchObject({ engine: "legacy", unit: "R$", rows: [{ label: "Compra", series: "Ana", value: 10.5 }] });
  });

  it("N primeiros: corta por rótulo, com todas as séries; na barra, o topo da tela é o fim da lista", async () => {
    const data = ["A", "A", "B", "C"].map((label, i) => ({ label, labelAux: `s${i}`, value: i + 1 }));
    calc = { data, panelDataEngine: "v2", unsupportedV2: false };
    panels = [panel(1, "P", [
      element("a", { type: "COLUMN_GROUPED_CHART", top_limit: 2 }),
      element("b", { type: "BAR_CHART", top_limit: 2 }),
      element("c", { type: "LINE_CHART", top_limit: 2 })
    ])];
    const grouped = await read("a");
    expect((grouped.rows as Array<{ value: number }>).map((r) => r.value)).toEqual([1, 2, 3]);
    expect(grouped).toMatchObject({ total: 3, topLimit: { showing: 2, of: 3 } });
    const bar = await read("b");
    expect((bar.rows as Array<{ label: string }>).map((r) => r.label)).toEqual(["C", "B"]);
    const line = await read("c"); // tipo sem "N primeiros": o corte é ignorado, como na tela
    expect(line.total).toBe(4);
    expect(line).not.toHaveProperty("topLimit");
  });

  it("linha acumulada soma por série, como a tela", async () => {
    panels = [panel(1, "P", [element("a", { type: "LINE_CHART_STACKED", accumulated: "S" })])];
    calc = { data: [["jan", "x", 1], ["jan", "y", 5], ["fev", "x", 2], ["fev", "y", 5]].map(([label, labelAux, value]) => ({ label, labelAux, value })), unsupportedV2: false };
    expect(((await read()).rows as Array<{ value: number }>).map((r) => r.value)).toEqual([1, 5, 3, 10]);
  });

  it("tabela dinâmica: linhas, colunas e valores com rótulo, N primeiros por grupo", async () => {
    panels = [panel(1, "P", [element("a", { type: "PIVOT_TABLE", top_limit: 1 })])];
    calc = {
      unsupportedV2: false,
      data: {
        orderedRowKeys: [["Compras", "Ana"], ["Compras", "Bia"], ["TI", "Ana"]], orderedColKeys: [["Jan"], ["Fev"]],
        valueTitles: ["Cartões", "Total"], valueFieldTypes: ["", "CURRENCY_FIELD"], valueShowAs: ["default", "default"],
        rowDimensionLabels: ["Área", "Pessoa"], columnDimensionLabels: ["Mês"],
        cells: [[[1, 10], [2, 20]], [[3, 30], [0, 0]], [[9, 90], [9, 90]]]
      }
    };
    expect(await read()).toMatchObject({
      total: 2, rowsBy: ["Área", "Pessoa"], columnsBy: ["Mês"], columns: ["Jan", "Fev"], values: ["Cartões", "Total"],
      unit: ["número", "R$"], topLimit: { showing: 1, of: 2 },
      rows: [{ row: "Compras / Ana", values: [[1, 10], [2, 20]] }, { row: "Compras / Bia", values: [[3, 30], [0, 0]] }]
    });
  });

  it("tabela dinâmica sem colunas: valores direto na linha", async () => {
    panels = [panel(1, "P", [element("a", { type: "PIVOT_TABLE" })])];
    calc = { unsupportedV2: false, data: { orderedRowKeys: [["A"]], orderedColKeys: [[""]], valueTitles: ["Cartões", "% do total"], valueShowAs: ["default", "percent_total"], rowDimensionLabels: ["Etapa"], columnDimensionLabels: [], cells: [[[2, 100]]] } };
    const out = await read();
    expect(out).toMatchObject({ rows: [{ row: "A", values: [2, 100] }], unit: ["número", "%"] });
    expect(out).not.toHaveProperty("columns");
  });

  it("lista grande: corta só a saída e avisa com o total", async () => {
    panels = [panel(1, "P", [element("a", { type: "PIE_CHART" })])];
    calc = { data: Array.from({ length: 130 }, (_, i) => ({ label: `L${i}`, value: i })), unsupportedV2: false };
    const out = await read();
    expect(out.total).toBe(130);
    expect(out.rows).toHaveLength(INDICATOR_MAX_ROWS);
    expect(out.warning).toBe("mostro as primeiras 100 linhas de 130");
  });

  it("CANGE_FORCE_DRY_RUN: o cálculo é leitura; escrita no painel não", () => {
    expect(isWriteRequest("POST", "/panel/data-element/v2")).toBe(false);
    for (const path of ["/panel", "/panel/new", "/panel/data-element"]) expect(isWriteRequest("POST", path)).toBe(true);
  });
});

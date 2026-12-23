import { CangeValidationError } from "../client/errors.js";
import type { CangeClient } from "../client/http.js";
import { toNumber } from "../schemas/common.js";
import { getIndicatorParamsSchema, listIndicatorsParamsSchema } from "../schemas/indicators.js";

/**
 * Indicadores do painel de um flow (card #1352364). O valor sai do MESMO cálculo da aba Painel
 * (`POST /panel/data-element/v2`) e com o mesmo recorte: o filtro salvo no painel
 * (`schema_view`) e a opção de mostrar arquivados (`isWithArchived`).
 */

type Row = Record<string, unknown>;

export const NO_INDICATORS_MESSAGE = "Este fluxo não tem indicadores.";
export const UNSUPPORTED_MESSAGE =
  "Este indicador não pode ser calculado neste fluxo. Diga isso; não responda zero nem conte cartões no lugar.";

/** Tetos da SAÍDA (o cálculo é inteiro): a rota de um elemento não corta nem avisa corte. */
export const INDICATOR_MAX_ROWS = 100;
export const INDICATOR_MAX_COLUMNS = 24;

export interface IndicatorPanel {
  id: number;
  name: string;
  hasFilter: boolean;
  includesArchived: boolean;
  indicators: Array<{ hash: string; title: string; type: string }>;
}

export interface IndicatorValue {
  flowId: number;
  panel: { id: number; name: string };
  hash: string;
  title: string;
  type: string;
  filterApplied: boolean;
  includesArchived: boolean;
  engine: string | null;
  unsupported: boolean;
  /** Linhas do indicador na tela (depois do "N primeiros"), antes do corte da saída. */
  total: number;
  rows: Array<{ label?: string; series?: string; value: number | string | null }> | Array<{ row: string; values: unknown[] }>;
  /** Só na tabela dinâmica. */
  rowsBy?: string[];
  columnsBy?: string[];
  columns?: string[];
  values?: string[];
  /** Unidade do valor quando não é contagem simples (R$, percentual, dias, horas...). */
  unit?: string | string[];
  /** "N primeiros" configurado no indicador: a tela mostra só N de `of`. */
  topLimit?: { showing: number; of: number };
  message?: string;
  warning?: string;
  note?: string;
}

export interface IndicatorsContracts {
  listIndicators: (input: { flowId: number | string }) => Promise<{
    flowId: number;
    total: number;
    panels: IndicatorPanel[];
    message?: string;
  }>;
  getIndicator: (input: { flowId: number | string; hash: string }) => Promise<IndicatorValue>;
}

const isRow = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
/** EMBED é uma página incorporada: não tem valor para ler. */
const readable = (element: Row): boolean => text(element.hash) !== "" && element.type !== "EMBED";

/** Filtro salvo do painel. Vazio ou inválido = sem filtro (igual a `parsePanelSchemaConditions` do front). */
export function parsePanelConditions(schemaView: unknown): unknown[] | undefined {
  if (typeof schemaView !== "string" || schemaView === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(schemaView);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const hasFilter = (panel: Row): boolean => (parsePanelConditions(panel.schema_view)?.length ?? 0) > 0;
const withArchived = (panel: Row): boolean => panel.isWithArchived === "S";

/** Número que a API manda como texto ("12", "3.5") vira número; o resto fica como veio. */
function numeric(value: unknown): number | string | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = text(value).trim();
  if (raw === "") return null;
  return /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
}

// ---- "N primeiros" (`top_limit`): a mesma regra de src/components/Dashboard/applyTopLimit.ts do front.

const TOP_LIMIT_TYPES = new Set([
  "COLUMN_CHART",
  "BAR_CHART",
  "PIE_CHART",
  "DONUT_CHART",
  "QUARTER_CHART",
  "COLUMN_GROUPED_CHART",
  "PIVOT_TABLE"
]);

function topLimitOf(element: Row): number | null {
  if (!TOP_LIMIT_TYPES.has(text(element.type))) return null;
  if (element.top_limit === null || element.top_limit === undefined) return null;
  const n = Math.floor(Number(element.top_limit));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Os N primeiros grupos distintos (rótulo do gráfico ou 1º nível da linha da tabela), com todas as linhas deles. */
function keepTopGroups(groups: string[], n: number | null, fromEnd: boolean): { keep: Set<string>; of: number } {
  const distinct = [...new Set(fromEnd ? [...groups].reverse() : groups)];
  return { keep: new Set(n === null ? distinct : distinct.slice(0, n)), of: distinct.length };
}

// ---- unidade

const TIME_UNITS: Record<string, string> = { day: "dias", hour: "horas", min: "minutos", sec: "segundos" };

function fieldUnit(type: unknown, variation: unknown): string {
  if (type === "CURRENCY_FIELD") return "R$";
  if (type === "FORMULA_FIELD" && text(variation) === "2") return "R$";
  if (type === "FORMULA_FIELD" && text(variation) === "3") return "fração (0,1 = 10%)";
  return "";
}

function chartUnit(element: Row): string {
  const axis = Number(element.axis_y_field_id);
  if (axis === -2 || axis === -3) return TIME_UNITS[text(element.show_time)] ?? "";
  return fieldUnit(element.axis_y_field_type, element.axis_y_field_variation);
}

// ---- valor

type Shape = Pick<IndicatorValue, "total" | "rows"> & Partial<IndicatorValue>;

function chartShape(element: Row, data: unknown): Shape {
  const type = text(element.type);
  // Gráfico de número: a tela mostra o valor da primeira linha.
  const all = type === "NUMBER_CHART" ? rowsOf(data).slice(0, 1) : rowsOf(data);
  // A barra é desenhada de baixo para cima: o topo da tela é o FIM da lista.
  const fromEnd = type === "BAR_CHART";
  const limit = topLimitOf(element);
  const { keep, of } = keepTopGroups(all.map((row) => text(row.label)), limit, fromEnd);
  const kept = all.filter((row) => keep.has(text(row.label)));
  if (fromEnd) kept.reverse();

  // Linha acumulada: a tela soma ponto a ponto, por série.
  const cumulative = element.accumulated === "S" && (type === "LINE_CHART" || type === "LINE_CHART_STACKED");
  const running = new Map<string, number>();
  const rows = kept.map((row) => {
    const label = text(row.label);
    const series = text(row.labelAux ?? row.groupBy);
    let value = numeric(row.value);
    if (cumulative) {
      const sum = (running.get(series) ?? 0) + (Number(value) || 0);
      running.set(series, sum);
      value = sum;
    }
    return { ...(label !== "" ? { label } : {}), ...(series !== "" ? { series } : {}), value };
  });
  const unit = chartUnit(element);
  return {
    total: rows.length,
    rows: rows.slice(0, INDICATOR_MAX_ROWS),
    ...(unit !== "" ? { unit } : {}),
    ...(limit !== null && of > keep.size ? { topLimit: { showing: keep.size, of } } : {}),
    ...(rows.length > INDICATOR_MAX_ROWS
      ? { warning: `mostro as primeiras ${INDICATOR_MAX_ROWS} linhas de ${rows.length}` }
      : {}),
    ...(cumulative ? { note: "valores acumulados ponto a ponto, como na tela" } : {})
  };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : []);
const keys = (value: unknown): string[][] => (Array.isArray(value) ? value.map(strings) : []);
const joined = (parts: string[] | undefined): string => (parts ?? []).filter((part) => part !== "").join(" / ");

function pivotShape(element: Row, data: unknown): Shape {
  const pivot = isRow(data) ? data : {};
  const cells = Array.isArray(pivot.cells) ? (pivot.cells as unknown[]) : [];
  const rowKeys = keys(pivot.orderedRowKeys);
  const limit = topLimitOf(element);
  // Sem as chaves alinhadas às células, a tela corta as N primeiras linhas cruas.
  const groups = cells.map((_, i) => (rowKeys.length === cells.length ? text(rowKeys[i]?.[0]) : `#${i}`));
  const { keep, of } = keepTopGroups(groups, limit, false);
  const kept = cells.map((cell, i) => ({ cell, i })).filter(({ i }) => keep.has(groups[i]!));

  const titles = strings(pivot.valueTitles);
  const columnsBy = strings(pivot.columnDimensionLabels);
  const allColumns = columnsBy.length > 0 ? keys(pivot.orderedColKeys).map(joined) : [];
  const columns = allColumns.slice(0, INDICATOR_MAX_COLUMNS);
  const showAs = strings(pivot.valueShowAs);
  const types = strings(pivot.valueFieldTypes);
  const variations = strings(pivot.valueFieldVariations);
  const units = titles.map((_, i) => (showAs[i]?.startsWith("percent") ? "%" : fieldUnit(types[i], variations[i])));

  const rows = kept.slice(0, INDICATOR_MAX_ROWS).map(({ cell, i }) => {
    const perColumn = (Array.isArray(cell) ? cell : [])
      .slice(0, INDICATOR_MAX_COLUMNS)
      .map((values) => (Array.isArray(values) ? values.map(numeric) : [numeric(values)]))
      .map((values) => (titles.length <= 1 ? (values[0] ?? null) : values));
    // Sem campo em colunas há uma coluna só: os valores saem direto, na ordem de `values`.
    const flat = allColumns.length === 0 && Array.isArray(perColumn[0]) ? (perColumn[0] as unknown[]) : perColumn;
    return { row: joined(rowKeys[i]), values: flat };
  });

  const cut = [
    ...(kept.length > INDICATOR_MAX_ROWS ? [`as primeiras ${INDICATOR_MAX_ROWS} linhas de ${kept.length}`] : []),
    ...(allColumns.length > columns.length ? [`as primeiras ${columns.length} colunas de ${allColumns.length}`] : [])
  ];
  return {
    total: kept.length,
    rowsBy: strings(pivot.rowDimensionLabels),
    ...(allColumns.length > 0 ? { columnsBy, columns } : {}),
    values: titles,
    ...(units.some((unit) => unit !== "") ? { unit: units.map((unit) => unit || "número") } : {}),
    rows,
    ...(limit !== null && of > keep.size ? { topLimit: { showing: keep.size, of } } : {}),
    ...(cut.length > 0 ? { warning: `mostro ${cut.join(" e ")}` } : {}),
    note:
      allColumns.length > 0
        ? "em cada linha, `values` segue a ordem de `columns` (e, dentro da coluna, a de `values` do topo)"
        : "em cada linha, `values` segue a ordem de `values` do topo"
  };
}

export function createIndicatorsContracts(client: CangeClient): IndicatorsContracts {
  const fetchPanels = async (flowId: number): Promise<Row[]> =>
    rowsOf(await client.get<unknown>("/panel/by-flow", { query: { flow_id: flowId } }));

  return {
    async listIndicators(input) {
      const parsed = listIndicatorsParamsSchema.safeParse(input);
      if (!parsed.success) {
        throw new CangeValidationError("Parâmetros inválidos para listIndicators.", { details: parsed.error.format() });
      }
      const flowId = toNumber(parsed.data.flowId);
      const panels = (await fetchPanels(flowId)).map((panel) => ({
        id: Number(panel.id_panel),
        name: text(panel.name),
        hasFilter: hasFilter(panel),
        includesArchived: withArchived(panel),
        indicators: rowsOf(panel.elements)
          .filter(readable)
          .map((element) => ({ hash: text(element.hash), title: text(element.title), type: text(element.type) }))
      }));
      const total = panels.reduce((sum, panel) => sum + panel.indicators.length, 0);
      return { flowId, total, panels, ...(total === 0 ? { message: NO_INDICATORS_MESSAGE } : {}) };
    },

    async getIndicator(input) {
      const parsed = getIndicatorParamsSchema.safeParse(input);
      if (!parsed.success) {
        throw new CangeValidationError("Parâmetros inválidos para getIndicator.", { details: parsed.error.format() });
      }
      const flowId = toNumber(parsed.data.flowId);
      const { hash } = parsed.data;

      const panels = await fetchPanels(flowId);
      const panel = panels.find((item) => rowsOf(item.elements).some((element) => readable(element) && element.hash === hash));
      const element = rowsOf(panel?.elements).find((item) => item.hash === hash);
      if (!panel || !element) {
        const empty = !panels.some((item) => rowsOf(item.elements).some(readable));
        throw new CangeValidationError(
          empty
            ? NO_INDICATORS_MESSAGE
            : `Indicador não encontrado neste fluxo. Rode \`cange indicator list --flow-id ${flowId}\` e use o hash da lista.`
        );
      }

      const conditions = parsePanelConditions(panel.schema_view);
      const response = await client.post<unknown>("/panel/data-element/v2", {
        body: {
          flow_id: flowId,
          element,
          ...(conditions !== undefined ? { conditions } : {}),
          ...(withArchived(panel) ? { isIgnoringArchived: true } : {}),
          includeEngineMetadata: true
        }
      });
      const answer = isRow(response) ? response : {};

      const header = {
        flowId,
        panel: { id: Number(panel.id_panel), name: text(panel.name) },
        hash,
        title: text(element.title),
        type: text(element.type),
        filterApplied: hasFilter(panel),
        includesArchived: withArchived(panel),
        engine: answer.panelDataEngine === undefined ? null : text(answer.panelDataEngine)
      };
      if (answer.unsupportedV2 === true) {
        return { ...header, unsupported: true, total: 0, rows: [], message: UNSUPPORTED_MESSAGE };
      }
      const shape = element.type === "PIVOT_TABLE" ? pivotShape(element, answer.data) : chartShape(element, answer.data);
      return {
        ...header,
        unsupported: false,
        ...shape,
        ...(shape.total === 0 ? { message: "O indicador está sem dados no recorte do painel." } : {})
      };
    }
  };
}

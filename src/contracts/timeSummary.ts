import { asRecord } from "./raw-adapters.js";
import { brasiliaLabel } from "./movements.js";

/**
 * Horas lançadas no cartão (`time-tracking list`, card #1604641). Fonte: `GET /time-tracking/by-card`.
 * Mesma conta da tela e das IAs do back (`TimeTracking/cardTimeSummary.ts`): soma de `duration` em
 * segundos; lançamento em andamento fica à parte, fora dos totais. Só nomes de pessoas.
 */
export const TIME_ENTRIES_MAX = 60;
export const TIME_EMPTY_NOTE = "Este cartão não tem horas lançadas.";

export interface TimeAmount {
  seconds: number;
  time: string;
}

export interface TimeSummary {
  total: TimeAmount;
  entriesTotal: number;
  byPerson: Array<{ person: string } & TimeAmount>;
  byStep: Array<{ step: string } & TimeAmount>;
  running: Array<{ person: string; step: string; started: string | null; elapsed: string; title?: string }>;
  warning?: string;
  entries: Array<
    { person: string; step: string; started: string | null; ended: string | null; billable: boolean; title?: string; description?: string } & TimeAmount
  >;
  note?: string;
}

/** "3 h 20 min", "5 h", "20 min", "45 s", "0 min". */
export function secondsLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours === 0 && minutes === 0) return safe === 0 ? "0 min" : `${safe} s`;
  return [hours > 0 ? `${hours} h` : "", minutes > 0 ? `${minutes} min` : ""].filter(Boolean).join(" ");
}

const amount = (seconds: number): TimeAmount => ({ seconds, time: secondsLabel(seconds) });

function instant(value: unknown): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function short(value: unknown, max: number): string | undefined {
  const text = String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (text === "") return undefined;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const nameOf = (value: unknown, fallback: string): string => short(asRecord(value)?.name, 200) ?? fallback;

interface Row {
  id: number;
  personId: string;
  person: string;
  stepId: string;
  step: string;
  running: boolean;
  start: number | null;
  end: number | null;
  seconds: number;
  billable: boolean;
  title: string | undefined;
  description: string | undefined;
}

function rowOf(item: unknown): Row | undefined {
  const record = asRecord(item);
  if (!record) return undefined;
  return {
    id: Number(record.id_time_tracking) || 0,
    personId: String(record.user_id ?? ""),
    person: nameOf(record.user, "Pessoa removida"),
    stepId: String(record.flow_step_id ?? ""),
    step: nameOf(record.flow_step, "Sem etapa"),
    running: record.isRunning === "S",
    start: instant(record.dt_start),
    end: instant(record.dt_end),
    seconds: Number(record.duration) || 0,
    billable: record.billable === "S",
    title: short(record.title, 120),
    description: short(record.description, 200)
  };
}

/** Soma por id (duas pessoas com o mesmo nome não se misturam), da maior para a menor. */
function sumBy(rows: Row[], key: (row: Row) => string, name: (row: Row) => string): Array<{ name: string; total: number }> {
  const groups = new Map<string, { name: string; total: number }>();
  for (const row of rows) {
    const group = groups.get(key(row)) ?? { name: name(row), total: 0 };
    group.total += row.seconds;
    groups.set(key(row), group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

export function summarizeTimeTracking(raw: unknown, now: number = Date.now()): TimeSummary {
  const rows = (Array.isArray(raw) ? raw : [])
    .map(rowOf)
    .filter((row): row is Row => row !== undefined)
    .sort((a, b) => (b.start ?? 0) - (a.start ?? 0) || b.id - a.id);
  const done = rows.filter((row) => !row.running);
  const shown = done.slice(0, TIME_ENTRIES_MAX);
  const label = (time: number | null): string | null => (time === null ? null : brasiliaLabel(time));
  return {
    total: amount(done.reduce((sum, row) => sum + row.seconds, 0)),
    entriesTotal: done.length,
    byPerson: sumBy(done, (row) => row.personId, (row) => row.person).map((g) => ({ person: g.name, ...amount(g.total) })),
    byStep: sumBy(done, (row) => row.stepId, (row) => row.step).map((g) => ({ step: g.name, ...amount(g.total) })),
    running: rows
      .filter((row) => row.running)
      .map((row) => ({
        person: row.person,
        step: row.step,
        started: label(row.start),
        elapsed: secondsLabel(row.start === null ? 0 : (now - row.start) / 1000),
        ...(row.title ? { title: row.title } : {})
      })),
    ...(done.length > shown.length
      ? { warning: `mostro os ${shown.length} lançamentos mais recentes de ${done.length}; os totais contam todos` }
      : {}),
    entries: shown.map((row) => ({
      person: row.person,
      step: row.step,
      started: label(row.start),
      ended: label(row.end),
      ...amount(row.seconds),
      billable: row.billable,
      ...(row.title ? { title: row.title } : {}),
      ...(row.description ? { description: row.description } : {})
    })),
    ...(rows.length === 0 ? { note: TIME_EMPTY_NOTE } : {})
  };
}

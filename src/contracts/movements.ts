import { dueLabel, wallClockOf } from "../utils/cardState.js";
import { asRecord } from "./raw-adapters.js";

/**
 * Histórico de movimentação do cartão (`card history`, card #1612243, pedido do Matheus em
 * 09/12/2026): por quais etapas o cartão passou, em ordem, quem colocou e quem tirou, e o tempo
 * em cada uma. Fonte: `GET /card/moviment` (uma linha de `card_movement` por passagem; a etapa
 * atual tem `dt_exit` nulo). A rota não ordena, então a ordem sai daqui.
 *
 * Só nomes de pessoas: a rota traz e-mail, avatar, cor e id do usuário, e nada disso sai.
 */

/** Passagens mostradas (as mais recentes; a mesma régua da Cange IA). */
export const CARD_HISTORY_MAX_PASSAGES = 60;

export const CARD_HISTORY_EMPTY_NOTE = "sem histórico de movimentação registrado para este cartão";
export const CARD_HISTORY_NOTE = "uma linha por passagem, idas e voltas inclusive";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface CardPassage {
  order: number;
  step: string | null;
  entered: string | null;
  enteredBy: string | null;
  exited?: string | null;
  exitedBy?: string | null;
  /** Texto curto: "3 dias e 4 h", "5 h", "menos de 1 h". */
  time: string | null;
  /** Dias inteiros (menos de 1 dia = 0), para conta. */
  days: number | null;
  current?: true;
  since?: string;
}

export interface CardHistorySummary {
  total: number;
  warning?: string;
  sequence?: string;
  passages: CardPassage[];
  note: string;
}

interface MovementRow {
  id: number;
  step: string | null;
  entry: number | null;
  exit: number | null;
  enteredBy: string | null;
  exitedBy: string | null;
}

function instantOf(value: unknown): number | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const text = value instanceof Date ? value.toISOString() : value.trim();
  if (text === "") return null;
  const time = new Date(text).getTime();
  return Number.isNaN(time) ? null : time;
}

function nameOf(value: unknown): string | null {
  const name = asRecord(value)?.name;
  return typeof name === "string" && name.trim() !== "" ? name.trim() : null;
}

function rowOf(item: unknown): MovementRow | undefined {
  const record = asRecord(item);
  if (!record) return undefined;
  const id = Number(record.id_card_movement);
  return {
    id: Number.isFinite(id) ? id : 0,
    step: nameOf(record.flow_step),
    entry: instantOf(record.dt_entry),
    exit: instantOf(record.dt_exit),
    enteredBy: nameOf(record.user_entry),
    exitedBy: nameOf(record.user_exit)
  };
}

/** "dd/mm/aaaa HH:MM" no horário de Brasília. */
export function brasiliaLabel(instant: number): string {
  return dueLabel(wallClockOf(new Date(instant)));
}

/** Duração em texto curto: "3 dias e 4 h", "1 dia", "5 h", "menos de 1 h". */
export function durationLabel(ms: number): string {
  const safe = Math.max(0, ms);
  const days = Math.floor(safe / DAY_MS);
  const hours = Math.floor((safe % DAY_MS) / HOUR_MS);
  const dayText = days === 1 ? "1 dia" : `${days} dias`;
  if (days === 0) return hours === 0 ? "menos de 1 h" : `${hours} h`;
  return hours === 0 ? dayText : `${dayText} e ${hours} h`;
}

/**
 * Resposta crua do `GET /card/moviment` → passagens em ordem (entrada crescente; no empate, o id
 * da linha). `now` é o instante de referência da etapa atual (padrão: agora).
 */
export function summarizeCardMovements(raw: unknown, now: number = Date.now()): CardHistorySummary {
  const rows = (Array.isArray(raw) ? raw : [])
    .map(rowOf)
    .filter((row): row is MovementRow => row !== undefined)
    .sort((a, b) => (a.entry ?? 0) - (b.entry ?? 0) || a.id - b.id);

  if (rows.length === 0) return { total: 0, passages: [], note: CARD_HISTORY_EMPTY_NOTE };

  const shown = rows.slice(-CARD_HISTORY_MAX_PASSAGES);
  const offset = rows.length - shown.length;
  const passages = shown.map((row, index): CardPassage => {
    const end = row.exit ?? now;
    const elapsed = row.entry === null ? null : Math.max(0, end - row.entry);
    const time = elapsed === null ? null : durationLabel(elapsed);
    const base: CardPassage = {
      order: offset + index + 1,
      step: row.step,
      entered: row.entry === null ? null : brasiliaLabel(row.entry),
      enteredBy: row.enteredBy,
      time,
      days: elapsed === null ? null : Math.floor(elapsed / DAY_MS)
    };
    if (row.exit !== null) return { ...base, exited: brasiliaLabel(row.exit), exitedBy: row.exitedBy };
    return {
      ...base,
      current: true,
      ...(base.entered !== null ? { since: `desde ${base.entered}${time ? `, há ${time}` : ""}` } : {})
    };
  });

  return {
    total: rows.length,
    ...(offset > 0 ? { warning: `mostro as ${shown.length} passagens mais recentes de ${rows.length}` } : {}),
    sequence: shown.map((row) => row.step ?? "etapa").join(" > "),
    passages,
    note: CARD_HISTORY_NOTE
  };
}

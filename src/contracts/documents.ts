import { CangeValidationError } from "../client/errors.js";
import type { CangeClient } from "../client/http.js";
import {
  createDocumentFromArtifactInputSchema,
  createDocumentInputSchema,
  documentIdParamsSchema,
  saveDocumentDraftInputSchema
} from "../schemas/documents.js";
import { toNumber } from "../schemas/common.js";
import type { z } from "zod";

export interface CentralDocumentSummary {
  id: number | null;
  title: string | null;
  link: string | null;
  status: string | null;
}

/** Documento da Central com o texto atual: o rascunho, quando há um, senão a versão publicada. */
export interface CentralDocument extends CentralDocumentSummary {
  content: string;
  /** Revisão do rascunho; null = só leitura. */
  baseRevision: number | null;
  publishedVersion: number | null;
}

export interface DocumentsContracts {
  listDocuments: () => Promise<{ raw: unknown; documents: CentralDocumentSummary[]; total: number }>;
  getDocument: (input: { documentId: number }) => Promise<CentralDocument & { raw: unknown }>;
  createDocument: (input: { title: string; content: string }) => Promise<CentralDocument & { raw: unknown }>;
  createDocumentFromArtifact: (input: { artifactId: number; version?: number; title?: string }) => Promise<CentralDocument & { raw: unknown }>;
  saveDocumentDraft: (input: { documentId: number; content: string; title?: string; baseRevision: number }) => Promise<{ raw: unknown; title: string | null }>;
}

type Row = Record<string, unknown>;
const asRow = (value: unknown): Row => (value && typeof value === "object" ? (value as Row) : {});
const asText = (value: unknown): string | null => (typeof value === "string" ? value : null);

export function documentLink(id: number, title: string): string {
  return `[${title.replace(/[[\]\\]/g, "").replace(/\s+/g, " ").trim() || "Documento"}](cange://document/${id})`;
}

function summaryOf(raw: unknown): CentralDocumentSummary {
  const row = asRow(raw);
  const id = toNumber(row.id as string | number) ?? null;
  const title = asText(row.title);
  return { id, title, link: id ? documentLink(id, title ?? "") : null, status: asText(row.status) };
}

function documentOf(raw: unknown): CentralDocument {
  const row = asRow(raw);
  const draft = asRow(row.draft);
  const published = asRow(row.published);
  const summary = summaryOf({ ...row, title: draft.title ?? published.title ?? row.title });
  return {
    ...summary,
    content: asText(draft.content) ?? asText(published.content) ?? "",
    baseRevision: toNumber(row.draft_revision as string | number) ?? null,
    publishedVersion: toNumber(published.version as string | number) ?? null
  };
}

function parseOrThrow<S extends z.ZodTypeAny>(schema: S, input: unknown, name: string): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new CangeValidationError(`Payload inválido para ${name}.`, { details: parsed.error.format() });
  }
  return parsed.data as z.infer<S>;
}

export function createDocumentsContracts(client: CangeClient): DocumentsContracts {
  return {
    async listDocuments() {
      const raw = await client.get<unknown>("/central/document");
      const items = asRow(raw).items;
      const documents = (Array.isArray(items) ? items : []).map(summaryOf);
      return { raw, documents, total: documents.length };
    },

    async getDocument(input) {
      const { documentId } = parseOrThrow(documentIdParamsSchema, input, "getDocument");
      const raw = await client.get<unknown>(`/central/document/${documentId}`);
      return { raw, ...documentOf(raw) };
    },

    // O texto vai como veio: a aprovação, quando existe, vale para este conteúdo exato.
    async createDocument(input) {
      const { title, content } = parseOrThrow(createDocumentInputSchema, input, "createDocument");
      const raw = await client.post<unknown>("/central/document", { body: { title, content }, retry: false });
      return { raw, ...documentOf(raw) };
    },

    async createDocumentFromArtifact(input) {
      const { artifactId, version, title } = parseOrThrow(createDocumentFromArtifactInputSchema, input, "createDocumentFromArtifact");
      const raw = await client.post<unknown>("/central/document/from-artifact", {
        body: { artifact_id: artifactId, ...(version ? { version } : {}), ...(title ? { title } : {}) },
        retry: false
      });
      return { raw, ...documentOf(raw) };
    },

    async saveDocumentDraft(input) {
      const { documentId, content, title, baseRevision } = parseOrThrow(saveDocumentDraftInputSchema, input, "saveDocumentDraft");
      const raw = await client.put<unknown>(`/central/document/${documentId}/draft`, {
        body: { content, base_revision: baseRevision, ...(title ? { title } : {}) },
        retry: false
      });
      return { raw, title: asText(asRow(raw).title) ?? title ?? null };
    }
  };
}

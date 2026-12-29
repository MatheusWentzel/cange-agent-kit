import { z } from "zod";

const id = z.number().int().positive();
/** Mesmo teto do Cange. */
const title = z.string().max(160).refine((value) => value.trim().length > 0, "título vazio");
const content = z.string().refine((value) => value.trim().length > 0, "texto vazio");

export const documentIdParamsSchema = z.object({ documentId: id });
export const createDocumentInputSchema = z.object({ title, content });
export const createDocumentFromArtifactInputSchema = z.object({ artifactId: id, version: id.optional(), title: title.optional() });
export const saveDocumentDraftInputSchema = z.object({ documentId: id, content, title: title.optional(), baseRevision: id });

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createProgram } from "../src/cli/index.js";
import { documentLink } from "../src/contracts/documents.js";

const DETAIL = {
  id: 31,
  title: "Política de trocas",
  status: "published",
  draft_revision: 4,
  published: { version: 1, title: "Política de trocas", content: "## Prazo\n\n7 dias\n" },
  draft: { title: "Política de trocas", content: "## Prazo\n\n10 dias\n" }
};

describe("cange document", () => {
  const envBackup = { ...process.env };
  let dir: string;
  let file: string;
  let stdout: string[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "kit-doc-"));
    file = join(dir, "texto.md");
    await writeFile(file, "\n## Prazo\n\n7 dias  \n", "utf8");
    stdout = [];
    process.env.CANGE_ACCESS_TOKEN = "token-de-teste";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (stdout.push(String(chunk)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.env = { ...envBackup };
    process.exitCode = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  const mockFetch = (body: unknown) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
    );
  const run = (...args: string[]) => createProgram().parseAsync(["node", "cange", "--output", "json", "document", ...args]);
  const sent = (mock: ReturnType<typeof mockFetch>) => {
    const [url, init] = mock.mock.calls[0]!;
    return { path: new URL(String(url)).pathname, method: (init as RequestInit).method, body: JSON.parse(String((init as RequestInit).body ?? "null")) as unknown };
  };
  const out = () => JSON.parse(stdout.join("")) as Record<string, unknown>;

  it("create manda o arquivo como está e devolve o link", async () => {
    const mock = mockFetch(DETAIL);
    await run("create", "--title", "Política de trocas", "--file", file);
    expect(sent(mock)).toMatchObject({ method: "POST", body: { title: "Política de trocas", content: "\n## Prazo\n\n7 dias  \n" } });
    expect(sent(mock).path).toMatch(/\/central\/document$/);
    expect(out()).toMatchObject({ documentId: 31, version: 1, link: "[Política de trocas](cange://document/31)" });
  });

  it("from-artifact manda só o número da página", async () => {
    const mock = mockFetch(DETAIL);
    await run("from-artifact", "--artifact-id", "12");
    expect(sent(mock)).toMatchObject({ method: "POST", body: { artifact_id: 12 } });
    expect(sent(mock).path).toMatch(/\/central\/document\/from-artifact$/);
  });

  it("get grava o rascunho no arquivo e sugere o update com a revisão lida", async () => {
    mockFetch(DETAIL);
    const target = join(dir, "sub", "atual.md");
    await run("get", "--id", "31", "--out", target);
    expect(await readFile(target, "utf8")).toBe(DETAIL.draft.content);
    expect(out()).toMatchObject({ baseRevision: 4, update: `cange document update --id 31 --base-revision 4 --file '${target}'` });
  });

  it("update grava rascunho com a revisão, e a saída diz que falta publicar", async () => {
    const mock = mockFetch({ draft_revision: 5, title: "Política de trocas" });
    await run("update", "--id", "31", "--base-revision", "4", "--file", file);
    expect(sent(mock)).toMatchObject({ method: "PUT", body: { base_revision: 4 } });
    expect(sent(mock).path).toMatch(/\/central\/document\/31\/draft$/);
    expect(out()).toMatchObject({ documentId: 31, draft: true });
    expect(String(out().note)).toContain("falta publicar");
  });

  it("list devolve id, título e link", async () => {
    mockFetch({ items: [{ id: 31, title: "Política de trocas", status: "published" }] });
    await run("list");
    expect(out()).toEqual({ total: 1, documents: [{ id: 31, title: "Política de trocas", status: "published", link: "[Política de trocas](cange://document/31)" }] });
  });

  it("arquivo vazio e id inválido são recusados sem chamar o Cange", async () => {
    const mock = mockFetch(DETAIL);
    await writeFile(file, "  \n", "utf8");
    await run("create", "--title", "X", "--file", file);
    await run("from-artifact", "--artifact-id", "abc");
    expect(mock).not.toHaveBeenCalled();
    expect(process.exitCode).toBeTruthy();
  });

  it("colchete no título não quebra o link", () => {
    expect(documentLink(3, "[A] b")).toBe("[A b](cange://document/3)");
  });
});

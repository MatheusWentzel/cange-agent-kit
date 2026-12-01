/**
 * Referências simbólicas do blueprint.
 *
 * O blueprint nunca guarda id de ambiente: tudo que aponta para outro recurso usa uma ref.
 *   r:<cadastro>              cadastro
 *   rf:<cadastro>.<campo>     campo de cadastro
 *   fl:<fluxo>                fluxo
 *   st:<fluxo>.<etapa>        etapa
 *   fm:<fluxo>.<form>         formulário (form = "init" ou a chave da etapa)
 *   f:<fluxo>.<form>.<campo>  campo de fluxo
 *
 * Dentro de texto livre (fórmula, HTML de e-mail, config de automação) a ref vira um token
 * `@ref(<ref>#<prop>)`, com prop `id` (número) ou `name` (hash sha1 do campo). Quando o valor
 * inteiro era um número, o token termina em `!n` para voltar como número.
 */

export type RefKind = "r" | "rf" | "fl" | "st" | "fm" | "f";
export type RefProp = "id" | "name";

const TOKEN_RE = /@ref\(([a-z]{1,2}:[^#)]+)#(id|name)(!n)?\)/g;

export function token(ref: string, prop: RefProp = "id", asNumber = false): string {
  return `@ref(${ref}#${prop}${asNumber ? "!n" : ""})`;
}

export function hasTokens(value: string): boolean {
  TOKEN_RE.lastIndex = 0;
  return TOKEN_RE.test(value);
}

/** Lista as refs usadas num valor qualquer (deep). */
export function collectRefs(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    for (const match of value.matchAll(TOKEN_RE)) out.add(match[1]!);
  } else if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectRefs(item, out);
  }
  return out;
}

export interface RefResolver {
  id(ref: string): number | undefined;
  name(ref: string): string | undefined;
}

/** Troca todos os tokens por valores do ambiente de destino. Lança se faltar alguma ref. */
export function resolveTokens<T>(value: T, resolver: RefResolver): T {
  const missing = new Set<string>();
  const resolveString = (text: string): unknown => {
    const whole = /^@ref\(([a-z]{1,2}:[^#)]+)#(id|name)(!n)?\)$/.exec(text);
    if (whole) {
      const [, ref, prop, num] = whole;
      const resolved = prop === "name" ? resolver.name(ref!) : resolver.id(ref!);
      if (resolved === undefined) {
        missing.add(ref!);
        return text;
      }
      return num && prop === "id" ? Number(resolved) : prop === "id" ? String(resolved) : resolved;
    }
    return text.replace(TOKEN_RE, (all, ref: string, prop: string) => {
      const resolved = prop === "name" ? resolver.name(ref) : resolver.id(ref);
      if (resolved === undefined) {
        missing.add(ref);
        return all;
      }
      return String(resolved);
    });
  };
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return resolveString(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]));
    }
    return node;
  };
  const out = walk(value) as T;
  if (missing.size > 0) {
    throw new Error(`Refs sem destino no ambiente: ${[...missing].join(", ")}`);
  }
  return out;
}

export function slugify(text: string): string {
  const slug = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return slug || "item";
}

/** Gera chaves únicas dentro de um escopo (nome igual vira `_2`, `_3`). */
export function keyAllocator(): (text: string) => string {
  const used = new Set<string>();
  return (text: string) => {
    const base = slugify(text);
    let key = base;
    let n = 2;
    while (used.has(key)) key = `${base}_${n++}`;
    used.add(key);
    return key;
  };
}

export const flowRef = (flow: string) => `fl:${flow}`;
export const stepRef = (flow: string, step: string) => `st:${flow}.${step}`;
export const formRef = (flow: string, form: string) => `fm:${flow}.${form}`;
export const fieldRef = (flow: string, form: string, field: string) => `f:${flow}.${form}.${field}`;
export const registerRef = (register: string) => `r:${register}`;
export const registerFieldRef = (register: string, field: string) => `rf:${register}.${field}`;

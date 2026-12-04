// Regera src/builder/catalog.ts a partir de triggers.json e actions.json
// (respostas salvas de GET /automation/triggers e GET /automation/actions).
// Uso: node scripts/gen-builder-catalog.mjs <pasta>
import fs from "node:fs";
const dir = process.argv[2];
if (!dir) { console.error("uso: node scripts/gen-builder-catalog.mjs <pasta com triggers.json e actions.json>"); process.exit(2); }
const t = JSON.parse(fs.readFileSync(`${dir}/triggers.json`)), a = JSON.parse(fs.readFileSync(`${dir}/actions.json`));
const cf = (x) => { try { const c = typeof x === "string" ? JSON.parse(x) : x; return (c?.fields ?? []).map((f) => (typeof f === "string" ? f : f?.name)).filter(Boolean); } catch { return []; } };
const ids = (x) => { try { return typeof x === "string" ? JSON.parse(x) : (x ?? []); } catch { return []; } };
const triggers = Object.fromEntries(t.map((x) => [x.id_trigger, { name: x.name, group: x.group ?? "", config: cf(x.config_fields), actions: ids(x.actions) }]));
const actions = Object.fromEntries(a.map((x) => [x.id_action, { name: x.name, group: x.group ?? "", config: cf(x.config_fields), external: x.isExternal === "S" || x.isExternal === 1 }]));
fs.writeFileSync("src/builder/catalog.ts", `// Gerado de GET /automation/triggers e /automation/actions (produção, ${new Date().toISOString().slice(0, 10)}).
// Regerar: node scripts/gen-builder-catalog.mjs <pasta com triggers.json e actions.json>
export interface CatalogItem { name: string; group: string; config: string[]; actions?: number[]; external?: boolean }
export const TRIGGERS: Record<number, CatalogItem> = ${JSON.stringify(triggers, null, 1)};
export const ACTIONS: Record<number, CatalogItem> = ${JSON.stringify(actions, null, 1)};
`);
console.log("triggers", Object.keys(triggers).length, "actions", Object.keys(actions).length);

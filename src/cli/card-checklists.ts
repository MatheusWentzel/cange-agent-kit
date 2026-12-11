import type { CangeAgentKit } from "../index.js";
import { checkedByIds, checklistViews, readCardChecklists, type ChecklistView } from "../utils/cardChecklists.js";

/** Nomes de quem marcou itens (seletor de usuários do fluxo); sem acesso, só os ids. */
export async function checklistUserNames(
  kit: CangeAgentKit,
  flowId: number | string,
  ids: number[]
): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (ids.length === 0) return names;
  try {
    const { users } = await kit.contracts.listUsersByFlow({ flowId });
    for (const user of users) {
      if (user.name) names.set(Number(user.id), user.name);
    }
  } catch {
    // Nome é conforto: sem a lista, `checkedBy` sai só com o id.
  }
  return names;
}

/** Checklists de um cartão já lido, no formato único do `card read` e do `card get`. */
export async function cardChecklistViews(
  kit: CangeAgentKit,
  flowId: number | string,
  raw: unknown
): Promise<ChecklistView[]> {
  const checklists = readCardChecklists(raw);
  return checklistViews(checklists, await checklistUserNames(kit, flowId, checkedByIds(checklists)));
}

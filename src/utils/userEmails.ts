import type { CompanyUserSummary } from "../contracts/users.js";

/**
 * Card 1634130: e-mail dos usuários que o agente já vê (responsável e campos de usuário).
 *
 * Fonte única: `GET /user/by-company` (`kit.contracts.listCompanyUsers`), que já filtra pela
 * empresa do token e tira o bloqueado. Bot de agente (`type = "AG"`) fica sem e-mail: é endereço
 * técnico, não entrega. Uma chamada por comando (o lote também), e só quando a saída tem usuário.
 */
export type UserEmailDirectory = ReadonlyMap<number, string>;

export interface UserRef {
  id: number;
  name?: string;
  email?: string;
}

/** Monta o mapa id → e-mail a partir da lista da empresa. */
export function userEmailDirectoryOf(users: readonly CompanyUserSummary[]): UserEmailDirectory {
  const directory = new Map<number, string>();
  for (const user of users) {
    if (user.userType?.toUpperCase() === "AG") continue;
    if (typeof user.email !== "string" || user.email.trim() === "") continue;
    directory.set(user.id, user.email.trim());
  }
  return directory;
}

/**
 * Lê a lista da empresa uma vez. Falha (rede, 403, 429) não derruba a leitura do cartão: volta
 * `undefined` e a saída segue sem e-mail, como antes.
 */
export async function loadUserEmailDirectory(
  listCompanyUsers: () => Promise<{ users: CompanyUserSummary[] }>
): Promise<UserEmailDirectory | undefined> {
  try {
    const { users } = await listCompanyUsers();
    return userEmailDirectoryOf(users);
  } catch {
    return undefined;
  }
}

/** `{id, name?, email?}`: o e-mail só entra quando o diretório o conhece. */
export function withEmail<T extends { id: number }>(user: T, directory: UserEmailDirectory | undefined): T & { email?: string } {
  const email = directory?.get(user.id);
  return email === undefined ? user : { ...user, email };
}

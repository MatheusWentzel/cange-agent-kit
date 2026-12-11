import { authenticateKit, createCangeAgentKit, type CangeAgentKit } from "../index.js";
import { underRunner } from "../utils/runFile.js";

/** Ambiente interno do Cange: o builder lê, mas nunca escreve aqui. */
export const INTERNAL_COMPANY_ID = 67;

export interface BuilderSession {
  kit: CangeAgentKit;
  userId: number;
  companyId: number;
  email?: string;
}

/**
 * Abre a sessão do builder. A credencial vem só do ambiente do processo (CANGE_EMAIL + CANGE_APIKEY
 * ou CANGE_ACCESS_TOKEN). `envPath` existe só para leitura com a identidade de um agente interno.
 *
 * O builder é ferramenta interna (Bia/time): recusa rodar sem CANGE_BUILDER_ENABLE=1 e recusa
 * token de agente do Hub. Não é exportado pelo index do kit nem registrado no CLI principal,
 * então o MCP e o runner não o enxergam.
 */
export async function openSession(options: { envPath?: string } = {}): Promise<BuilderSession> {
  if (process.env.CANGE_BUILDER_ENABLE !== "1") {
    throw new Error("O builder é ferramenta interna: defina CANGE_BUILDER_ENABLE=1 para usar.");
  }
  // Review do Alex (PR 32): as variáveis antigas não existem no runner. `underRunner()` é o detector
  // que o próprio kit usa (RUNNER_CARD_ID, RUNNER_CHAT_SESSION_ID...); o token de run também é recusado.
  if (underRunner()) {
    throw new Error("O builder não roda dentro do runner de agentes.");
  }
  const kit = options.envPath
    ? createCangeAgentKit({ envPath: options.envPath })
    : createCangeAgentKit({ skipEnvLoad: true });
  const auth = await authenticateKit(kit);
  const identity = decodeIdentity(auth.token);
  if (!identity) {
    throw new Error("Não consegui ler usuário e empresa do token da sessão.");
  }
  if (identity.tokenType === "agent_run") {
    throw new Error("O builder não aceita token de execução de agente.");
  }
  const { tokenType: _tokenType, ...who } = identity;
  return { kit, ...who, ...(kit.config.email ? { email: kit.config.email } : {}) };
}

function decodeIdentity(token: string): { userId: number; companyId: number; tokenType?: string } | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    const sub = typeof payload.sub === "string" ? JSON.parse(payload.sub) : payload.sub;
    const userId = Number(sub?.id_user);
    const companyId = Number(sub?.company_id);
    if (!Number.isInteger(userId) || !Number.isInteger(companyId)) return undefined;
    const tokenType = sub?.token_type ?? payload.token_type;
    return { userId, companyId, ...(typeof tokenType === "string" ? { tokenType } : {}) };
  } catch {
    return undefined;
  }
}

/** Trava de escrita: empresa esperada informada, igual à da credencial e diferente da interna. */
export function assertWritable(session: BuilderSession, expectCompany: number | undefined): void {
  if (expectCompany === undefined || !Number.isInteger(expectCompany)) {
    throw new Error("Escrita exige --expect-company <id> (a empresa do ambiente de destino).");
  }
  if (expectCompany === INTERNAL_COMPANY_ID || session.companyId === INTERNAL_COMPANY_ID) {
    throw new Error(`Recusado: o builder não escreve na empresa interna ${INTERNAL_COMPANY_ID}.`);
  }
  if (session.companyId !== expectCompany) {
    throw new Error(
      `Recusado: a credencial é da empresa ${session.companyId}, mas --expect-company é ${expectCompany}.`
    );
  }
}

import type { AuthedUser } from "./auth";
import { randomToken, sha256Hex } from "./util";

const TOKEN_PATTERN = /^Bearer (filo_[A-Za-z0-9_-]{32})$/;

export async function newApiToken(): Promise<{ token: string; hash: string }> {
  const token = randomToken("filo");
  return { token, hash: await sha256Hex(token) };
}

// Resolves an Authorization header to its user. Anything that does not look
// like an API token, a Better Auth bearer token included, costs no query. The
// tombstone counts as soon as an account deletion is requested.
export async function userForApiToken(db: D1Database, authorization: string | undefined): Promise<AuthedUser | null> {
  const token = TOKEN_PATTERN.exec(authorization ?? "")?.[1];
  if (!token) return null;
  const row = await db.prepare(
    `SELECT u.id, u.auth_user_id
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ?
       AND NOT EXISTS (SELECT 1 FROM deleted_user_tombstones d WHERE d.auth_user_id = u.auth_user_id)`,
  ).bind(await sha256Hex(token)).first<{ id: number; auth_user_id: string }>();
  return row && { id: row.id, authUserId: row.auth_user_id, isAdmin: false };
}

export interface SetupExample {
  name: string;
  // Where the snippet goes; null for a terminal command.
  location: string | null;
  snippet: string;
}

// The apps render these as they are, so a new AI tool only needs a change here.
export function mcpSetupExamples(endpoint: string, token: string): SetupExample[] {
  const authorization = `Bearer ${token}`;
  const json = (root: string, server: Record<string, string>) =>
    JSON.stringify({ [root]: { filo: { ...server, headers: { Authorization: authorization } } } }, null, 2);
  return [
    {
      name: "Claude Code",
      location: null,
      snippet: `claude mcp add --transport http filo ${endpoint} --header "Authorization: ${authorization}"`,
    },
    {
      name: "Codex",
      location: "~/.codex/config.toml",
      snippet: `[mcp_servers.filo]\nurl = "${endpoint}"\nhttp_headers = { "Authorization" = "${authorization}" }`,
    },
    { name: "Cursor", location: "~/.cursor/mcp.json", snippet: json("mcpServers", { url: endpoint }) },
    { name: "VS Code", location: "MCP: Open User Configuration", snippet: json("servers", { type: "http", url: endpoint }) },
    {
      name: "Gemini CLI",
      location: null,
      snippet: `gemini mcp add --scope user --transport http --header "Authorization: ${authorization}" filo ${endpoint}`,
    },
  ];
}

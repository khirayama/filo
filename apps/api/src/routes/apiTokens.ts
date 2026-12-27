import { Hono } from "hono";
import { mcpSetupExamples, newApiToken } from "../lib/apiTokens";
import type { AppContext } from "../lib/auth";
import { errors } from "../lib/errors";
import { nowIso, parseId } from "../lib/util";

const MAX_NAME_LENGTH = 50;

interface ApiTokenRow {
  id: number;
  name: string;
  created_at: string;
}

const serializeApiToken = (row: ApiTokenRow) => ({ id: row.id, name: row.name, createdAt: row.created_at });

export const apiTokenRoutes = new Hono<AppContext>()
  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, created_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC",
    ).bind(c.get("user").id).all<ApiTokenRow>();
    return c.json({ data: results.map(serializeApiToken) });
  })
  .post("/", async (c) => {
    const body = await c.req.json<{ name?: unknown }>().catch(() => null);
    const name = body?.name === undefined ? "" : body.name;
    if (typeof name !== "string" || name.trim().length > MAX_NAME_LENGTH) throw errors.validation("invalid name");

    const { token, hash } = await newApiToken();
    const row = await c.env.DB.prepare(
      "INSERT INTO api_tokens (user_id, token_hash, name, created_at) VALUES (?, ?, ?, ?) RETURNING id, name, created_at",
    ).bind(c.get("user").id, hash, name.trim(), nowIso()).first<ApiTokenRow>();
    if (!row) throw errors.internal();

    const endpoint = new URL("/mcp", c.env.APP_PUBLIC_URL ?? c.req.url).href;
    return c.json({
      data: { ...serializeApiToken(row), token, endpoint, setupExamples: mcpSetupExamples(endpoint, token) },
    }, 201);
  })
  .delete("/:tokenId", async (c) => {
    const result = await c.env.DB.prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ? RETURNING id")
      .bind(parseId(c.req.param("tokenId")), c.get("user").id)
      .first();
    if (!result) throw errors.notFound();
    return c.json({ data: { deleted: true } });
  });

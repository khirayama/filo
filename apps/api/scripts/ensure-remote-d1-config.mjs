import { readFileSync } from "node:fs";

const configPath = new URL("../cloudflare.config.ts", import.meta.url);
const config = readFileSync(configPath, "utf8");

const placeholderId = "00000000-0000-4000-8000-000000000000";
const databaseIdMatches = [...config.matchAll(/bindings\.d1\(\{[^}]*\bid:\s*"([^"]+)"/g)];
const databaseIdMatch = databaseIdMatches.at(-1);

if (!databaseIdMatch) {
  console.error("cloudflare.config.ts is missing the production D1 database id");
  process.exit(1);
}

const [, databaseId] = databaseIdMatch;

if (databaseId === placeholderId) {
  console.error(
    [
      "Remote D1 migration is not configured.",
      `the production environment still uses the placeholder database ID: ${placeholderId}`,
      "",
      "Fix:",
      "1. Run `npx cf d1 create --name filo-db` or `npx cf d1 list`.",
      "2. Copy the real database ID into `production` in cloudflare.config.ts and into `db:migrate:remote` in package.json.",
      "3. Re-run `npm run db:migrate:remote`.",
    ].join("\n"),
  );
  process.exit(1);
}

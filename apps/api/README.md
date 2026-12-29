# filo API

Cloudflare Workers + D1 + Queues implementation of `SPEC/API.md`. Translation is not part of the API: clients translate titles on-device.

## Setup

```bash
npm ci
cp .dev.vars.example .dev.vars   # Better Auth / Resend を設定
npm run db:migrate:local
npm run dev                      # http://localhost:8787
```

Expected local web origins:

- `http://localhost:5173`
- `http://127.0.0.1:5173`

## Deploy

```bash
npx cf d1 create --name filo-db   # copy the returned ID into cloudflare.config.ts (production) and db:migrate:remote
# or: npx cf d1 list               # if the DB already exists
npx cf queues create --queue-name filo-jobs   # initial feed fetches, refreshes, imports
npm run db:migrate:remote
npm run deploy:production
```

`npm run dev` は常に `development` 環境で起動し、`.dev.vars` のBetter Auth / Resend
設定を使う。本番はproduction用Secretを登録してからdeployする。メールアドレスの
確認は行わず、Resendはパスワードリセットメールにのみ使用する。

本番SecretはGitへ書かない。ローカルの `.dev.vars` もGit管理対象外である。
Better Auth の `BETTER_AUTH_SECRET`、メール配送の `RESEND_API_KEY` などの
本番固有の値はダッシュボードで Secret として管理する。
`npm run deploy:production`（`cf deploy`）は Secret を保持するが、ダッシュボードだけにある
平文の変数は消す。平文の変数は `cloudflare.config.ts` に書く。

## Verify

```bash
npm run typecheck
npm test
curl -i -X OPTIONS 'http://localhost:8787/api/v1/status' \
  -H 'Origin: http://localhost:5173' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: authorization,content-type'
```

Restart `npm run dev` after changing CORS behavior so the local worker reloads with the new policy.

## Translation

The server neither generates nor stores translations. Clients translate listing
titles on-device (iOS: Translation framework, Android: ML Kit, Web: the
browser's built-in Translator API or a browser-local WASM model), so there is no translation queue, drain,
model configuration, or coverage to operate.

The only language signal the server keeps is `feeds.language`, taken from the
feed's declared `<language>` / `xml:lang` at fetch time. New articles inherit it
as `source_language`, which read-aloud uses to pick a voice.

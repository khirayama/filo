# filo Web

React + Vite の Web クライアント。購読管理、記事一覧、既読／ブックマーク、一覧タイトルの端末内翻訳を提供する。リーディング（閲覧・読み上げ）は Browser Extension に引き継ぐ。

## Setup

Node.js 24 / npm 11 を使う（リポジトリ直下の `.nvmrc` と `README.md` を参照）。

```bash
npm ci
cp .env.development.example .env.development.local
npm run dev          # http://localhost:5173
```

API（`apps/api`）を `http://localhost:8787` で起動しておく。CORS の許可 origin は `http://localhost:5173` と `http://127.0.0.1:5173`。

## Scripts

- `npm run dev` — Vite 開発サーバー
- `npm run build:development` / `npm run build:production` — 型検査なしのビルド
- `npm run check` — 型検査、ESLint、テスト
- `npm run deploy:production` — 本番ビルドと Cloudflare Workers（静的アセットだけの Worker `filo-web`）へのデプロイ（ユーザーが明示的に依頼したときだけ実行する）

## Notes

- セッションは Better Auth の Cookie を使う。全 API 呼び出しに `credentials: "include"` が付く（`src/api/client.ts`）。
- 翻訳は端末内で行う。Transformers.js は Safari 互換性のため `3.8.1` に固定し、Node.js 用の `sharp`、および監査対応の `tar` / `minimatch` を `overrides` で解決している。
- 本番の CSP などのヘッダーは `public/_headers` にある。
- Browser Extension との連携は `window.postMessage`（同一 origin）で行う（`src/lib/extensionBridge.ts`）。拡張機能が無い場合、リーディング開始操作は無効になる。

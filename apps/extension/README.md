# filo Browser Extension

Chrome / Firefox / Safari 向けの Browser Extension。リーディングブラウザ（読み上げ・前後移動・リスト選択）と、Web 本体からのリーディング開始要求を担当する。

## Setup

Node.js 24 / npm 11 を使う（リポジトリ直下の `.nvmrc` と `README.md` を参照）。

```bash
npm ci
cp .env.development.example .env.development.local
npm run build:development      # dist/
```

`.env.development.local` の `VITE_API_BASE_URL` と `VITE_WEB_APP_URL` は、起動中の API / Web を指す。Web の origin は content script（Web 本体とのブリッジ）の match に使われる。

## Load

- Chrome: `chrome://extensions` → デベロッパーモード → 「パッケージ化されていない拡張機能を読み込む」→ `dist/`
- Firefox: `about:debugging#/runtime/this-firefox` → 「一時的なアドオンを読み込む」→ `dist-firefox/manifest.json`（`npm run build:firefox`）
- Safari: `npm run build:safari` の出力を Xcode の Safari Web Extension プロジェクトで読み込む

`npm run dev` は `vite build --watch` で再ビルドする。拡張機能側は自動リロードされないため、変更後に拡張機能を再読み込みする。

## Scripts

- `npm run build:development` — Chrome 向け開発ビルド
- `npm run build:production` — Chrome 向け本番ビルド
- `npm run build:firefox[:production]` — Firefox 向け
- `npm run build:safari[:production]` — Safari 向け
- `npm run check` — 型検査とテスト

本番ビルドは `VITE_API_BASE_URL` / `VITE_WEB_APP_URL` が `https://` であることを要求する。

## Notes

- 公開時は、配布した Extension の origin（`chrome-extension://<id>` など）を API の `CORS_ALLOWED_ORIGINS` と `BETTER_AUTH_TRUSTED_ORIGINS` に追加する。未追加だと Extension からのサインインが 403 になる。
- Manifest V3。`background.ts` が読み上げセッションと再生を所有し、`content.ts` がページ本文の取得・翻訳・Web ブリッジを担う。
- コマンドは拡張機能自身のページか、Web origin の content script からだけ受け付ける（`isAllowedCommand`）。
- トークンは拡張機能 origin の IndexedDB に保存する。`chrome.storage.local` にはサインイン状態のフラグだけを置く。
- 読み上げは Chrome / Firefox / Safari の `chrome.tts` / `speechSynthesis` を使う。ページ内翻訳は Translator API を優先し、利用できなければ原文で読み上げる。

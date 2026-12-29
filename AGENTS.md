# Agent Instructions

このリポジトリ全体に適用する。プロダクト方針と仕様は [README.md](./README.md) の Documents 節の順に読む（`CONCEPT.md -> SPEC/APP.md -> API.md / DATABASE.md / SCREENS.md -> OPERATIONS.md`）。仕様と実装が食い違う場合は、どちらを正とするかを先に確認する。

## Repository Map

- `apps/api`: Cloudflare Workers + D1 + Queues + Durable Objects の API。DDL の正は `apps/api/migrations`。
- `apps/web`: React + Vite の Web クライアント。
- `apps/extension`: ブラウザ拡張（リーディングリスト閲覧・読み上げ）。Chrome / Firefox / Safari 向けにビルドする。
- `apps/ios`: SwiftUI。`apps/android`: Jetpack Compose。
- `shared/licenses/manual-licenses.json`: 同梱アセットのライセンス（全アプリ共通）。
- `SPEC/`: 仕様。`docs/`: 図解など。ルートの `Justfile` が起動・検証コマンドの入口で、`apps/*/Justfile` を module として読み込む（`just web check` など）。

## Verification

- 依存関係は `just setup`（各 lockfile に従う `npm ci`）。Node.js は `.nvmrc`（24）に合わせる。
- 変更後は `just check`（全 module の検証）か、変更した module の `just <module> check` を実行する。ランタイム挙動に関わる変更は、可能な範囲で該当アプリを起動して確認する。
- ネイティブ（iOS / Android）の起動確認は `just ios` / `just android` などで確認できる場合のみ実行する。実機確認が必要な項目は、確認できていないと明記する。
- `audit` は依存関係の脆弱性検査。依存の更新時に実行する。

## Platform Parity

- 機能は iOS / Android / Web + Extension で揃える。どれか一つでも未実装の機能は、その機能全体を未完了として扱う。
- 体験・情報設計も 3 プラットフォームで揃える。見た目や手触りだけ各 OS に寄せてよい。
- API 契約を変える場合は、全クライアントを同時に更新する前提で設計する。

## Data and Operations

- D1 の変更は migration で行う。ローカルは `db:migrate:local`、本番は `db:migrate:remote`（本番 D1 は Workers Free でリモート操作の日次 row 上限を共有するため、row の read / write は最小化する）。
- 本番 deploy と配布（`just release`、`just api deploy` / `just web deploy` / `just deploy` / `just ios release` / `just android release`）は、ユーザーが明示的に依頼したときだけ実行する。
- 秘密情報（`.env.*.local`、`LocalSecrets*.plist` など）はコミットしない。値を読み出して出力・外部送信しない。

## Codex CLI

- このワークスペースでシェルコマンドを実行するときは、特別な理由がない限り `rtk` を前置する。

## Work Style

- 編集前に関連ファイルを読む。既存の仕様・命名・構造に合わせ、素直で冗長性のない変更にする。
- ユーザーの変更を保持する。無関係な作業を巻き戻さない。
- 小さく的を絞った編集を優先する。ビルド・テストで検証できる変更は、完了前に実行する。
- 大きな見直しはゼロベースで行ってよく、後方互換は必須ではない（ただしプラットフォーム間のパリティは必須）。
- 機械的な作業（build / test / lint / format / ログ確認 / 差分確認）は、最も安いモデルや経路で実行する。曖昧な要件、設計判断、デバッグ、根本原因分析、最終判断に最も強いモデルを使う。

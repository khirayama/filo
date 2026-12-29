# filo Production Operations

filo は Cloudflare Workers、Cloudflare D1、Cloudflare Queues、Workers Cron、Better Auth、Resend を前提に運用する。翻訳はクライアントが端末内で行うため、運用対象に含まれない。

本書は実装済みの運用挙動を正とし、未実装の運用要件は `Not yet implemented` として明示する。仕様として掲げてはいるが動いていないものを、動いているかのように書かない。

## Table of Contents

- [Environments](#environments)
- [Required Configuration](#required-configuration)
- [Operational Defaults](#operational-defaults)
- [Deployment](#deployment)
- [Background Jobs](#background-jobs)
- [Observability](#observability)
- [Security](#security)
- [Data Retention](#data-retention)
- [Incident Runbooks](#incident-runbooks)
- [Release Checklist](#release-checklist)
- [Not yet implemented](#not-yet-implemented)

## Environments

- `local` / `development`: ローカル開発。D1 local database（`cf dev`）とローカル Better Auth を使う
- `production`: 実ユーザー環境。Cloudflare Workers と production Better Auth を使う

開発用と本番用の Better Auth secret、Resend設定、データベースを環境ごとに分ける。本番ビルドへ localhost のURLを渡すと、Web / Extension のVite設定がエラーで停止する。

現時点で staging 環境は存在しない。production data を local にコピーしない。

## Required Configuration

`apps/api/src/env.ts` の `Env` が唯一の正となる。

Bindings（`cloudflare.config.ts`）:

- `DB`: D1 database `filo-db`
- `JOBS`: Queue `filo-jobs`（feed fetch、本文抽出、OPML import、account deletion）
- `API_RATE_LIMITER`: API route ごとに IP と authenticated user を組み合わせて 120 requests / 60 seconds。`/mcp` は IP ごと
- `AUTH_RATE_LIMITER`: Better Auth route ごとに IP を使って 30 requests / 60 seconds

Vars（`cloudflare.config.ts`）:

- `ADMIN_BETTER_AUTH_USER_IDS`: `/api/v1/admin/*` を呼べる Better Auth user id のカンマ区切り。admin 判定はこれ一本で行う
- `APP_ENV`: `development` または `production`。health endpoint の環境確認にも使う
- `CORS_ALLOWED_ORIGINS`: 環境ごとの Web と Browser Extension の origin をカンマ区切りで指定する。local の 2 Web origin に加え、development では unpacked / 一時読み込みの Extension origin（`chrome-extension://` `moz-extension://` `safari-web-extension://`）を許可する。production は Web の origin のみで、Extension を公開した時点でその公開 origin を追加する
- `BETTER_AUTH_TRUSTED_ORIGINS`: Web の許可 origin。モバイルの custom scheme は許可しない。Extension を公開した時点で、`CORS_ALLOWED_ORIGINS` と同じ Extension origin を追加する
- `MAIL_FROM`: 認証メール（パスワードリセット、メールアドレス変更）の送信元

Secrets（`npx cf workers secrets update <NAME> --worker filo-api`）:

- `BETTER_AUTH_SECRET`: Better Auth の署名・暗号化用 secret
- `RESEND_API_KEY`: 認証メール配送用の Resend API key

secret は Git にコミットしない。ローカルは `.dev.vars`（`.dev.vars.example` を複製）を使う。

Browser Extension（build-time env）:

- `VITE_API_BASE_URL`: API origin
- `VITE_WEB_APP_URL`: Webアプリ origin
- Extension は Better Auth bearer token を拡張機能 origin の IndexedDB に保存する。`chrome.storage.local` は読み上げのために任意ページへ注入する content script からも読めるため、そこには秘密でないサインイン済みフラグ（`filo:signedIn`）だけを置く
- Extension の background は、popup 以外からのコマンドを受け付けない。例外は Web origin の content script が中継する読み上げ開始（`startFromWeb`）だけ
- Chrome が 1st party。`npm run build[:production]` は `dist/`、`build:firefox[:production]` は `dist-firefox/`、`build:safari[:production]` は `dist-safari/` へ出力する（Edge は Chrome 用 `dist/` をそのまま使う）
- ブラウザ差分は manifest（`vite.target.ts`）と音声エンジン（`src/speech.ts`）に閉じる。`chrome.tts` があれば使い、無い Firefox / Safari は background page の Web Speech API で読み上げる。Translator API が無いブラウザは原文で読み上げる
- Safari は `xcrun safari-web-extension-converter dist-safari` で Xcode プロジェクト化して読み込む
- iOS は Keychain、Android は Android Keystore で bearer token を保存する
- Web の CSP（`apps/web/public/_headers`）はインラインスクリプトを許可しない。外部 origin は API、Google Analytics、端末内翻訳の WASM フォールバック（`cdn.jsdelivr.net` の ONNX Runtime、Hugging Face のモデル）に限る。依存先を増やすときは CSP も更新する
- iOS / Android のアプリ内ブラウザは、ページ内のスクリプトから呼べる経路にアプリが従う情報を載せない。iOS は読み上げ用スクリプトを隔離した content world で動かし、URL の変化は WebView 自身（iOS: `url` の KVO、Android: `doUpdateVisitedHistory`）から取る
- Android は端末のバックアップ・機種変更転送から認証トークン（`auth.xml`）を除外する

## Operational Defaults

HTTP / API:

- List API `limit`: default `20`, max `100`
- feed discovery / feed fetch timeout: `10s`（HTML からの feed 候補探索のみ `5s`）
- redirect: 最大 `5` hop。各 hop に SSRF 検査を再適用する
- レスポンス読み込みの上限: `5MB`（超過分は捨てる）
- 転送障害のみ `2` 回まで再試行する。validation / redirect policy エラーは再試行しない
- OPML import file size: max `1MB`、outline 件数: max `2000`、失敗要約の保存件数: max `50`
- response header は `Cache-Control: no-store` を既定とする
- client へ返す記事 URL、サイト URL、favicon URL は http(s) のみとし、Web / Extension / iOS / Android でも開く直前に同じ検証を行う
- CORS の development 環境は `http://localhost:5173` と `http://127.0.0.1:5173`、production 環境は `https://filoreader.app` と `https://filo-web.pages.dev` を許可する。Extension を公開した時点で production にもその origin を追加する

feed fetch:

- 1 回の fetch で取り込む記事は先頭 `200` 件まで
- `success` / `not_modified` の `next_fetch_after` は feed 自身の投稿ペースから算出し、`60m`〜`1440m` にクランプする
  - 直近 `20` 件の `published_at` の連続間隔の中央値を基準とする
  - 最新記事からの経過時間の半分を下限として併用する（更新が途絶えた feed を旧ペースで叩き続けない。朝にまとめて投稿する feed が終日 `60m` で叩かれるのも同時に防ぐ）
  - `published_at` を持つ記事が `4` 件未満でペースを判定できない場合のみ、`success` は `now+60m`、`not_modified` は `now+120m` にフォールバックする
- `error` の `next_fetch_after` backoff は `60m -> 360m -> 1440m`
- `3` 回連続 `error` で `feeds.status=paused` に遷移し、利用者の単体更新（`POST /status/refresh/{feedId}`）、購読の初回取得（リトライを含む）の成功、または admin が戻すまで一括 refresh の対象から外れる
- `feedHealthStatus`: `paused` は `feeds.status=paused`、`stale` は `last_success_fetched_at` が `72h` を超過した active feed、`healthy` はそれ以外
- `feed_fetch_states` 未作成または `last_success_fetched_at IS NULL` の新規購読は、`initial_fetch_status=fetching` の間 `healthy` として扱う
- `stale` は更新異常の断定ではなく「しばらく更新がない」通知として扱い、user-facing copy もそれに合わせる

## Deployment

初回セットアップ（リモート D1 は未作成なので必須）:

```bash
cd apps/api
npx cf d1 create --name filo-db      # 返ってきた ID を cloudflare.config.ts の production と package.json の db:migrate:remote に書く
npx cf queues create --queue-name filo-jobs
npm run db:migrate:remote           # placeholder のままなら script が止める
npm run deploy:production
```

`BETTER_AUTH_SECRET`、`RESEND_API_KEY` などCloudflare
ダッシュボードで管理するproduction固有の値は Secret として登録する。`npm run deploy:production`
（`cf deploy`）は Secret を保持し、上の2つが Secret として無ければ失敗する。ダッシュボードだけにある
平文の変数はデプロイで消えるので、`cloudflare.config.ts` に書く。

Web本番は静的アセットだけの Worker `filo-web`（`apps/web/cloudflare.config.ts`）で配信する。
`apps/web/.env.production.example` を参照し、本番ビルドに `VITE_API_BASE_URL=https://api.filoreader.app`
を渡す。development用の値で作ったビルドをデプロイしない。

2026-12-28 に Cloudflare Pages から Worker Route（`filoreader.app/*`）で切り替えた。DNS は
Pages プロジェクト `filo-web` を指したままで、Route が先に受ける。Pages へ戻すときは、ダッシュボードの
zone `filoreader.app` → Workers Routes でこの Route を消す。DNS が指しているので、Pages プロジェクトは消さない。

Pages をやめるときは、Route を Custom Domain に替える。既存の CNAME があると `cf deploy` は失敗するため、
Pages の custom domain と CNAME `filoreader.app` → `filo-web.pages.dev` を先に消す（その間は止まる）。
`cloudflare.config.ts` の `triggers` を `domains: ["filoreader.app"]` に替えてデプロイし、確認できたら Route と
Pages プロジェクトを消し、API の許可 origin から `https://filo-web.pages.dev` も外す。

パスワードを再設定すると、その user の既存 session をすべて失効させる。設定画面での変更では、変更に使った session だけを残す。

メールアドレス変更の確認リンクは、開いた後 `CORS_ALLOWED_ORIGINS` の先頭の origin の `/email-changed` へ移る。先頭には Web の origin を置く。

パスワードリセットメールの `redirectTo` は iOS / Android とも Web の
`/reset-password` を指す。`filo://auth/reset` のような custom scheme は
他アプリが横取りできるため、認証リンクには使わない。

ローカルWebは `apps/web/.env.development.local` の localhost APIを使い、
`npm run dev` または `npm run build` で起動・確認する。本番ビルドは明示的に
`npm run build:production`、本番デプロイは `npm run deploy:production` を使う。
本番ビルドへ開発設定が混ざった場合はViteの検査で停止する。

モバイルは `just ios release` が TestFlight、`just android release` が Google Play
のクローズドテスト（既定は `alpha` トラック）へアップロードする。どちらも
build number / versionCode に commit 数を使うため、同じ commit を二度は配布できない。
認証情報（App Store Connect API key、Play の service account key）は Git に置かず、
手順は `apps/ios/README.md` と `apps/android/README.md` に従う。本番公開（App Store
審査提出、Play の製品版トラック）は各ストアのコンソールから手動で行う。

`just release` は main ブランチの未コミット変更が無い状態でだけ動き、API → Web →
iOS → Android の順に配布する。途中で失敗した場合は、失敗したもの以降を個別の
`just api deploy` / `just web deploy` / `just ios release` / `just android release` で再実行する。API を先に出すため、API の変更は旧クライアントと
互換に保つ。

- スキーマ変更は新しい migration ファイルを追加して行う
- D1 の破壊的 migration と対応 Worker は一括適用し、旧 Worker への rollback は行わず forward-fix を優先する
- migration 0019（導出カウンターの trigger）は、アプリ側でカウンターを加算しなくなった Worker を deploy した後に適用する。適用時の全件再構築が、deploy から適用までの間の差分も吸収する
- migration 0022（API トークン）は Worker の deploy より先に適用する。パスワード再設定も `api_tokens` を参照するため、先に Worker を出すと再設定が失敗する
- DB schema を変更しない deploy に失敗した場合は直前の Worker version へ rollback する
- deploy 後に `/api/v1/health`、`/api/v1/settings`、`/api/v1/subscriptions`、`/api/v1/articles`、`/api/v1/status` の疎通を確認する

## Background Jobs

すべてのジョブは少なくとも1回実行される前提で冪等にする。キューの `max_retries` は `5`、リトライは `60` 秒遅延で再投入する。

cron（毎時）は due な active feed の refresh、失敗または 10 分以上停滞した account deletion job の再投入、10 分以上停滞した本文抽出 job の再投入（要求から 3 時間を過ぎても終わらなければ `error` にする）、1 時間以上進まない OPML import job の `failed` への確定、operational log と本文抽出 cache の retention を行う。新しい feed fetch の初回取得はユーザーの購読操作から始まる。

### feed fetch

ユーザー起点の fetch は enqueue 前に `feed_jobs`（`user_id + feed_id`）へ `pending` 行を記録し、worker が `running -> completed | failed` へ確定する。status 画面はこのジョブ状態を購読行ごとに可視化する。

- 起動経路は 4 つ: 新規購読（`initial`）、手動更新（`refresh`）、初回失敗リトライ（`retry_initial`）、停止中 feed の単体更新（`manual_recovery`）。これに加えて毎時 cron が due な active feed を reason=`refresh` で投入する（`feed_jobs` は作らない）
- `feedId` 単位で実行する。1 メッセージがその feed を待つ全ユーザーの行を確定させる
- `http_etag` / `http_last_modified` による条件付き fetch を行う
- 新着記事は `feed_id + dedupe_key` で upsert する
- 応答の文字コードは BOM、`Content-Type`、XML 宣言または HTML の meta の順に判定し、判定できなければ UTF-8 とする
- favicon の確認は、未取得のとき、サイト URL が変わったとき、その UTC 日で最初の fetch のときだけ行う
- 成功・not_modified・失敗を `feed_fetch_logs` と `feed_fetch_states` に記録する
- `error` 時のみ `consecutive_failures += 1`。`success` と `not_modified` は成功扱いで `0` に reset する
- `POST /status/refresh` の `force=true` は `next_fetch_after` を無視するが、`paused` feed は対象にしない
- `failed` 、および `10m` 以上更新の無い `pending/running`（中断）は行の取得操作で再実行できる。中断はアクティブ扱いせず操作を塞がない
- queue message が失われてもジョブ行が中断として残るため、ユーザーが再実行で回復できる

### 本文抽出

リーディングパートと MCP の `get_article_content` のための on-demand 処理で、RSS リーダーの管理 UI からは起動しない。読み上げの第一経路はクライアント側の可視 DOM 抽出であり、このサーバー抽出は fallback として使う（`SPEC/APP.md` の読み上げ規則）。

- `POST /api/v1/articles/{articleId}/content` で起動する
- `article_contents` の行の存在自体が「抽出を要求済み」を意味する。`pending` 行があれば重複 job を作らない
- 記事 import でも同じ冪等な enqueue 処理を使う。Queue 送信失敗時は `error` に戻し、停滞した `pending` は毎時最大 100 件再投入する
- RSS 本文からの抽出を先に試し、取れなければ canonical URL を fetch して Readability で抽出する
- 抽出できなければ `status='error'` を確定する。指数バックオフによる自動再試行は行わず、`force=true` の再要求で回復する

publisher 尊重ルール:

- fetch 時の User-Agent に filo であることと連絡先 URL を含める
- `noarchive` / `noindex` を指定するページはサーバー抽出の対象外とし、`status='error'` として扱う。可視 DOM 経由でのみ読み上げられる
- paywall / 認証壁を検出した場合（抽出テキストが極端に短い、既知のパターン）も同様に抽出しない
- feed が full content を配信している記事は canonical URL を fetch しない
- publisher からの停止要請を受け付ける窓口を用意し、feed 単位で抽出を無効化できるようにする

### OPML import

- 非同期 job とし、partial success を許容する
- XML external entity は無効化し、outline 件数と file size に上限を設ける
- Workers Free は 1 回の実行につき D1 query と外部 fetch が各 `50` 件までなので、1 メッセージで outline を `3` 件ずつ処理し、続きを同じ job の次のメッセージへ渡す。位置は記録済みの件数から求め、キューの再配送でも処理済みの outline を数え直さない
- 再配送も尽きた job は再開せず、新規 import の再実行で回復する

### account deletion

- 受付時に tombstone と `account_deletion_jobs` を先に記録し、常に `202 Accepted` と短期 `deletionToken` を返す
- tombstone 作成後は Better Auth identity deletion の成否にかかわらず、通常サインイン時の upsert 対象から除外する
- Better Auth identity deletion 成功後に user-owned data を削除する。shared data は削除しない
- 失敗時は `failed` として記録し、cron が `attempt_count < 5` の job を毎時再投入する。`10m` 以上更新の無い `pending/running` も、メッセージが失われたものとして同じ条件で再投入する

## Observability

`observability.enabled` を有効にした Workers logs を使う。現状のログは構造化 JSON ではなく、`[fetch]` などのプレフィックス付きテキストである。

- 全 API response に `X-Request-Id` を返す。client が送ってこなければ server が生成する
- ログに本文、Better Auth secret、Resend API key、Authorization header を出力しない

運用状況の第一の窓口は dashboard ではなく `GET /api/v1/status` である。購読行ごとの fetch job 状態を実データの集計として返す。

## Security

- 認証はメールアドレスとパスワードのみとし、OAuth は対象外とする。サインアップ時のメールアドレス確認は行わず、Resend はパスワードリセットとメールアドレス変更のメール配送にだけ使う
- Web は Better Auth の Cookie session、iOS / Android / Browser Extension は bearer token を使う。どちらも有効期限は `90` 日で、前回の更新から `24` 時間以上たった利用時に延長する
- メールアドレス変更、パスワード変更、アカウント削除は現在のパスワードを確認する
- 全 user endpoint は Better Auth session または bearer token を必須とする
- `/mcp` は設定画面で発行した API トークンだけを受け付ける。server は SHA-256 だけを保存し、削除、パスワード再設定、アカウント削除の受付で失効させる。漏えい時は該当トークンを削除すればよく、`/api/v1` へは影響しない
- production の API は、Python 標準の `urllib` の既定 User-Agent（`Python-urllib/*`）に Cloudflare が `403` を返す。このクライアントから `/mcp` を呼ぶ場合は User-Agent を指定する
- admin endpoint は `ADMIN_BETTER_AUTH_USER_IDS` に含まれる Better Auth user id のみ許可する
- `/api/v1/status` も他の user endpoint と同じく user auth を必須とする（定期更新は Worker の cron trigger が DB を直接参照する）
- `/api/v1/account/deletion-status` のみ、有効な `deletionToken` で Better Auth session なしに参照できる
- すべての path id は current user の所有・参照権限を検証する
- retained article は `article_user_collections` に `reading_list` または `bookmark` membership がある場合のみ、未購読でも参照可能とする
- feed discovery / feed fetch は SSRF 対策として private IP、localhost、link-local、`.internal` / `.local`、IPv6 loopback / link-local / unique-local を拒否する。redirect 後の URL にも同じ検査を行う
- HTML 本文抽出結果と RSS HTML は表示時に sanitize する
- pagination cursor は署名しない。次のページの開始位置だけを持ち、query は常にログイン中の user で絞るため、書き換えても他人のデータは読めない

## Data Retention

- user-owned data: `users` `user_settings` `subscriptions` `tags` `subscription_tags` `article_read_states` `article_user_collections` `feed_read_cursors` `subscription_unread_counts` `user_unread_counts` `feed_jobs` `opml_import_jobs` `api_tokens`
- shared data: `feeds` `articles` `article_contents` `feed_fetch_states` `feed_fetch_logs`

アカウント削除は user-owned data のみを削除する。shared data は削除しない。

shared data の自動 retention 削除は `article_contents` を除いて導入していない。D1 は 1 database あたりの容量に上限があり（Workers Free `500MB` / Workers Paid `10GB`）、超えると書き込みが失敗する。database size が上限の `60%`（Free `300MB` / Paid `6GB`）、または月次インフラコストが予算比 `120%` を 2 週連続で超えた場合は、記事の retention（collection に入っていない古い記事の削除と導出カウンターの減算）を次リリース優先事項として扱う。

database size は Cloudflare ダッシュボードの D1 Metrics、または `npx cf d1 get aaaafd9b-e476-4162-9ffe-e9e4f0aa6ab7` で確認する。

Workers Free では row read / row write の日次上限（`500万` / `10万`）がアカウント内の全 D1 database の合計に掛かり、超えると UTC 0 時まで全クエリが失敗する。production の `filo-db` は同じアカウントの他 database（`remo-db`）と枠を共有しているため、他 database の書き込み量で filo の書き込みも止まる。

`article_contents` は fallback 専用の短期キャッシュとし、最終利用から 7 日を過ぎた行を削除する。Hourly cron が `updated_at` を最終利用時刻として扱い、1 回あたり最大 500 行を削除する。

## Incident Runbooks

### Feed refresh failures

1. admin feed list で `lastError` `consecutiveFailures` `nextFetchAfter` を確認する。
2. `GET /api/v1/admin/feeds/{feedId}/logs` で fetch log を確認する。
3. feed URL の到達性、HTTP status、redirect、SSRF 拒否、parser error を切り分ける。
4. 一時障害なら `next_fetch_after` を調整して再試行する。
5. `3` 回連続失敗で `paused` になった feed は、原因解消後に利用者の「更新を再開」か `PATCH /api/v1/admin/feeds/{feedId}` で `active` に戻す。
6. failed subscription の user retry で復旧した場合は、`feeds.status` と `consecutive_failures` の回復も確認する。

### OPML import failures

1. `opml_import_jobs` の `status` `failed_count` `failure_summary_json` を確認する。
2. XML parse error、size limit、outline limit、feed discovery failure を切り分ける。
3. partial success の場合は失敗要約をユーザーへ返し、成功分は巻き戻さない。
4. worker 障害なら同一 job を再開せず、新規 import の再実行で回復する。

### 導出カウンターの不一致

未読数や status の記事数が実際の記事と合わない場合は、導出カウンター（`subscription_unread_counts` `user_unread_counts` `feeds.article_count`）を source of truth から再構築する。migration 0019 は trigger を `IF NOT EXISTS` で作成し、全カウンターを数え直すだけなので、再実行しても安全。

```bash
cd apps/api
npx cf d1 query aaaafd9b-e476-4162-9ffe-e9e4f0aa6ab7 --sql="$(cat migrations/0019_derived_counter_triggers.sql)"
```

### 本文抽出 failures

1. `article_contents.status='error'` と `error_message` を確認する。
2. canonical URL の到達性、SSRF 拒否、Readability の抽出失敗を切り分ける。
3. `POST /api/v1/articles/{articleId}/content` に `force=true` を付けて再抽出する。

## Release Checklist

- 対象機能ごとに `iOS` `Android` `Web + Extension` の実装と検証がそろうまで完了扱いにしていない
- `npm run typecheck` と `npm test` が通っている
- migration を適用し、`GET /api/v1/health` が応答する
- Queue（`filo-jobs`）の疎通を確認している
- Cron が account deletion retry を実行できることを確認している
- admin API が非 admin から拒否されることを確認している
- retained article と unsubscribe の挙動を確認している
- account deletion の `202 Accepted`、`deletionToken` 発行、`GET /api/v1/account/deletion-status` の状態遷移を確認している
- 再ログインで削除済みユーザーが復活しないことを確認している
- OPML import / export の主要ケースと partial success を確認している
- 購読一覧で `feedHealthStatus` の異常表示が反映されることを確認している
- `success/not_modified/error` ごとの `next_fetch_after` 更新を確認している
- `paused` feed 上の failed subscription を user retry で復帰できることを確認している
- Error Codes と主要画面文言の対応を確認している
- Extension は Better Auth bearer token でログインし、popup と background のAPI呼び出しに利用する

## Not yet implemented

以下は運用目標として合意されているが、コード上には存在しない。実装するまで「守られている」前提を置かない。

- staging 環境、および staging smoke test を挟む二段階 deploy
- CI は API / Web / Extension を常に、iOS / Android は該当アプリの変更時に検証する。iOS / Android はダミーの設定（`.github/ci`）で debug build と unit test まで行う。migration dry-run はローカル実行
- 構造化ログ（`jobId` / `userId` / `route` / `durationMs` / `errorCode` などの共通フィールド）
- メトリクスとアラート（5xx rate、queue backlog、paused feed の増加など）
- D1 の定期 backup と復旧手順の検証
- Better Auth user の作成は API 呼び出し時の upsert のみ
- 本文抽出の publisher 尊重ルールのうち、paywall 判定と feed 単位の抽出無効化

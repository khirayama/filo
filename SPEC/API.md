# filo API Design

Cloudflare Workers を利用する。翻訳は API の責務ではない（クライアントが端末内で行う）。

Version: `v1`  
Base URL: `/api/v1`  
Auth: Better Auth session or bearer token is required for all user endpoints. Admin endpoints require authenticated admin authorization in addition to Better Auth.
Content-Type: `application/json`

## Table of Contents

- [Common Rules](#common-rules)
- [Health](#health)
- [Bootstrap](#bootstrap)
- [Settings](#settings)
- [Subscriptions](#subscriptions)
- [Tags](#tags)
- [Articles](#articles)
- [Article Contents (リーディングパート内部用)](#article-contents-リーディングパート内部用)
- [Article User State](#article-user-state)
- [OPML](#opml)
- [API Tokens](#api-tokens)
- [MCP](#mcp)
- [Account](#account)
- [Status & Manual Operations](#status--manual-operations)
- [Admin Feeds](#admin-feeds)
- [Error Codes](#error-codes)

## Common Rules

- API で返す `id` は当面 integer をそのまま利用する
- UI 上の主語は `subscription` としつつ、記事実体は `article` として返す
- 記事単位の API は current user が対象 article の `feed` に対する `subscription` を1件以上持つ場合、または retained article の場合に利用可能とする
- `PUT` は全置換、`PATCH` は部分更新として扱う
- client は `X-Request-Id` を任意で送信してよく、server は request ごとに `requestId` を確定し response header `X-Request-Id` で返す
- response header は `Cache-Control: no-store` を基本とする
- request body、query、path parameter は schema validation を行い、失敗時は `validation_error` を返す
- user endpoint は Better Auth session 必須、admin endpoint は Better Auth session と admin 判定を必須とする。API トークンは [`/mcp`](#mcp) だけで使え、`/api/v1` では使えない
- path id は current user の所有または参照権限を必ず検証する
- rate limit は IP、認証 user、route を組み合わせて適用し、超過時は `rate_limited` を返す
- 非同期 job を投入する `POST` は重複送信に耐える冪等実装とする

### Default limits

- List API `limit`: default `20`, max `100`
- feed discovery redirect: max `5`
- feed discovery / feed fetch timeout: `10s`
- feed refresh interval: feed の投稿ペースから算出（`60m`〜`1440m`）。ペース不明時は success `60m`、not_modified `120m`
- OPML import file size: max `1MB`
- OPML import outline count: max `2000`
- レスポンス読み込みの上限: `5MB`
- queue job retry: max `5`

### Success response

```json
{
  "data": {}
}
```

### List response

```json
{
  "data": [],
  "meta": {
    "nextCursor": null
  }
}
```

### Error response

```json
{
  "error": {
    "code": "resource_not_found",
    "message": "Resource not found"
  }
}
```

### HTTP status mapping

- `200`: successful read/update/delete or idempotent reuse
- `201`: newly created resource
- `202`: asynchronous job accepted
- `400`: validation or malformed request
- `401`: unauthenticated
- `403`: authenticated but not authorized for endpoint class or admin operation
- `404`: resource does not exist or is not visible to the current user
- `409`: duplicate or conflicting state
- `413`: request body or OPML file too large
- `429`: rate limit exceeded
- `500`: unexpected server error

### Cursor pagination

- List API は cursor-based pagination を利用する
- first request: `GET /api/v1/articles?limit=20`
- next page: `GET /api/v1/articles?limit=20&cursor=...`
- `limit` 未指定時は `20`、最大値は `100` とし、超過時は `validation_error` を返す
- `sort=published_at_desc` の cursor は `(readOrder, publishedAt, id)` を基準にする
- `sort=fetched_at_desc` の cursor は `(readOrder, fetchedAt, id)` を基準にする
- 同一 timestamp 内では `id DESC` を tie-breaker とする
- `publishedAt = null` は最も古い値として扱い、`published_at_desc` では non-null の後ろに並べる
- cursor は opaque string として扱い、不正な場合は `invalid_cursor` を返す

### Timestamp format

- API ではすべて ISO 8601 UTC string を返す

### Boolean fields

- request / response では JSON boolean を利用する
- DB では integer flag で保存してよい

## Health

### GET /api/v1/health

- 唯一の認証不要 endpoint。deploy 後の疎通確認に使う
- response: `{ status: "ok", environment, time }`。`environment` は `development | production`

## Bootstrap

### GET /api/v1/bootstrap

認証後の画面が最初に必要とする一覧を 1 request で返す。各要素の形と並びは、それぞれの endpoint と同じ。

```json
{
  "data": {
    "tags": [],
    "subscriptions": [],
    "settings": {},
    "unreadCounts": { "allArticles": 12, "readingList": 3 }
  }
}
```

## Settings

### GET /api/v1/settings

Returns current user's settings.

```json
{
  "data": {
    "theme": "system",
    "language": "ja",
    "readableLanguages": ["ja"],
    "articleSortOrder": "published_at_desc",
    "openInBrowserByDefault": false,
    "markReadOnOpen": true,
    "createdAt": "2026-05-11T10:00:00Z",
    "updatedAt": "2026-05-11T10:00:00Z"
  }
}
```

### PATCH /api/v1/settings

```json
{
  "theme": "dark",
  "language": "en",
  "articleSortOrder": "fetched_at_desc",
  "openInBrowserByDefault": true,
  "markReadOnOpen": false
}
```

- `theme`: optional, `light | dark | system`
- `language`: optional, `ja | en | zh | ko | es`
- `subscription.feed.language`: サーバーが決めた feed の言語（`null` になりうる）。クライアントは購読全体の distinct な言語を翻訳の準備画面の候補に使う
- `readableLanguages`: optional, 表示言語としてサポートする `ja | en | zh | ko | es` の配列。ユーザーが原文のまま読みたい言語。クライアントは端末内翻訳の対象をこの配列で絞り込む（判定した原文言語が含まれる記事は翻訳しない）。`sourceLanguage` 自体は他の言語コードも返りうる
- `articleSortOrder`: optional, `published_at_desc | fetched_at_desc`
- `openInBrowserByDefault`: optional boolean。アプリ内ブラウザを持つ iOS / Android だけが使う。Web は常に新しいタブで開くため、この設定を表示しない
- `markReadOnOpen`: optional boolean（default `true`）。記事一覧・購読詳細から記事を開いたときに、その記事を既読にするか。全クライアントが使う

## Subscriptions

### GET /api/v1/subscriptions

- query: `tagId`, `cursor`, `limit`
- returns subscription summaries with feed metadata
- `unreadCount` は feed 配下の実効未読 article 数（`GET /articles` の `read=false` と同一条件）を返す

```json
{
  "data": [
    {
      "id": 14,
      "customTitle": "My Tech Sources",
      "unreadCount": 12,
      "sortOrder": 10,
      "initialFetchStatus": "ready",
      "initialFetchErrorCode": null,
      "feedHealthStatus": "healthy",
      "feed": {
        "id": 8,
        "title": "Example Tech Blog",
        "siteUrl": "https://example.com",
        "feedUrl": "https://example.com/feed.xml",
        "faviconUrl": "https://example.com/favicon.ico",
        "language": "en",
        "latestPublishedAt": "2026-05-10T22:00:00Z"
      },
      "tagIds": [3, 5],
      "createdAt": "2026-05-11T10:00:00Z",
      "updatedAt": "2026-05-11T10:00:00Z"
    }
  ],
  "meta": {
    "nextCursor": null
  }
}
```

### POST /api/v1/subscriptions

- request: `feedUrl`, `customTitle`, `tagIds`, `tagNames`
- `feedUrl` は RSS/Atom URL またはサイト URL を受け付ける。スキームがない入力（`example.com`）は `https://` を補う
- サイト URL の場合は feed discovery を先に実行し、確定した feed URL を canonical lookup key とする
- successful response は subscription 作成完了のみを保証し、初回 article fetch 完了は保証しない
- 初回 article fetch は非同期 job で後続実行してよく、作成直後の一覧が空でも整合とみなす
- response には `initialFetchStatus` を含め、`fetching | ready | failed` を返す
- response には `initialFetchErrorCode` と導出値 `feedHealthStatus: healthy | stale | paused` を含めてよい
- 既存 feed があれば再利用し、既存 subscription があれば `subscription_already_exists` を返す
- `tagIds` は既存 tag を紐付け、`tagNames` は同一 user 内で normalized name により既存 tag を再利用し、なければ新規作成する
- `tagIds` と `tagNames` の重複指定は server 側で排除し、最終的な付与 tag 集合を subscription に反映する
- 候補が複数ある場合、MVP では最初の有効候補を採用し選択 UI は持たない
- canonicalization では HTTPS 優先、host lowercase、default port 除去、末尾 slash 正規化、`utm_*` `fbclid` `gclid` などの tracking query parameter 除去を行う
- timeout は `10s`、候補確定不能は `feed_discovery_failed`、到達不能は `feed_unreachable` を返す
- discovery / fetch は SSRF 対策として private IP、localhost、link-local、metadata endpoint を拒否する
- `initialFetchStatus` は subscription 単位の初回記事取得状態とする
- `initialFetchStatus` は「その subscription 作成時点で必要だった初回記事取得が、当該 subscription から見て完了したか」を表す表示状態とする
- 既存 feed の再利用時に、対象 feed で `lastSuccessFetchedAt` が存在する、または article が1件以上存在する場合は、作成直後に `initialFetchStatus=ready` を返してよい
- 上記条件を満たさない場合のみ、作成直後は `fetching` を返して初回 article fetch job を投入する
- discover 完了後に同期的に初回 fetch 失敗が確定した場合のみ、作成直後 response で `initialFetchStatus=failed` と `initialFetchErrorCode` を返してよい
- 初回記事取得 job が対象 feed の fetch と article upsert を正常完了した時点で、記事件数が `0` 件でも `initialFetchStatus=ready` とする
- `initialFetchStatus=failed` は、初回記事取得 job が attempt 上限に達した場合、または再試行しても回復不能な fetch/parser/discovery failure が確定した場合に限る
- 初回記事取得が一度 `ready` または `failed` に確定した後、定常 feed refresh の成否では `initialFetchStatus` を変更しない
- 同一 feed の初回 fetch 完了結果は、その feed を待機中の current user の subscription 群にまとめて反映してよい
- `feedHealthStatus` は `feeds.status` と `feed_fetch_states` から導出し、`paused` は feed 自動更新停止、`stale` は `lastSuccessFetchedAt` が `72h` を超えて古い active feed、`healthy` はそれ以外とする
- `feed_fetch_states` が未作成、または `lastSuccessFetchedAt` が `null` の間は `initialFetchStatus=fetching` なら `healthy` として扱い、異常表示はしない
- `initialFetchStatus=failed` の subscription では `feedHealthStatus` が `healthy` でも、client は初回取得失敗表示を優先する

### GET /api/v1/subscriptions/{subscriptionId}

Returns a single subscription owned by the current user.

- response は list summary と同じく `initialFetchStatus` `initialFetchErrorCode` `feedHealthStatus` を含む

### PATCH /api/v1/subscriptions/{subscriptionId}

- request: `customTitle`

### DELETE /api/v1/subscriptions/{subscriptionId}

- `article_read_states` と `article_user_collections` は削除しない
- unsubscribe 後も `inReadingList=true` または `isBookmarked=true` の記事は保持される
- 保持条件を満たさない記事は、以後そのユーザーから参照できない

### POST /api/v1/subscriptions/{subscriptionId}/mark-all-read

フィード単位の全既読。user × feed の既読カーソル（`feed_read_cursors`）を前進させる。

- request: `{ upToArticleId?: number }`（body は省略可）
- `upToArticleId` 省略時は対象 feed の最大 article id までを既読化する
- `upToArticleId` 指定時は対象 feed のその id 以下の最大 article id までを既読化する。client は表示中の一覧の `meta.latestArticleId` を渡し、表示後に取得された記事を未読のまま残す
- `upToArticleId` は 0 以上の整数（それ以外は `validation_error`）。範囲内に article がない場合は何も変更しない
- カーソルは前進のみとし、現在値より小さい値の要求は no-op（応答は現在のカーソルを返す）
- カーソル前進に加え、対象範囲内の既存 `article_read_states` の未読 row も既読化する
- 記事単位の既読・未読操作は従来どおり `PATCH /articles/{articleId}/state` で行い、カーソル既読の記事も未読へ戻せる
- 対象 feed に article が1件もなくカーソル未作成の場合は `lastReadArticleId: null` を返す

```json
{
  "data": {
    "lastReadArticleId": 5501,
    "unreadCount": 0,
    "updatedAt": "2026-07-09T12:00:00Z"
  }
}
```

### POST /api/v1/subscriptions/{subscriptionId}/retry-initial-fetch

- current user's failed subscription only
- `initialFetchStatus=failed` の subscription に対してのみ受け付ける
- `initialFetchStatus` を `fetching` に戻し、`initialFetchErrorCode` を clear して非同期 initial fetch job を再投入する
- 実際の再試行処理は feed 単位の fetch を再投入し、その feed を待機中の current user の failed subscription 群に結果を反映してよい
- 対象 feed が `paused` の場合でも、この endpoint による user 主導の one-shot recovery は受け付けてよい
- one-shot recovery が成功した場合は `feeds.status=active`、`consecutive_failures=0` に戻し、`nextFetchAfter` は通常の success と同じく投稿ペースから算出してよい
- one-shot recovery が失敗した場合は subscription を再度 `failed` に戻し、feed は `paused` のまま維持してよい
- `ready` または `fetching` の subscription に対する再試行は `initial_fetch_retry_not_allowed` を返す
- response は更新後の subscription summary を返す

### PUT /api/v1/subscriptions/{subscriptionId}/tags

- request: `tagIds`
- replaces all tags attached to the subscription

### PUT /api/v1/subscriptions/order

- request: `subscriptionIds`
- replaces the current user's full subscription order
- all ids must belong to the current user or return `validation_error`

## Tags

### GET /api/v1/tags

Returns tags owned by the current user.

```json
{
  "data": [
    {
      "id": 3,
      "name": "AI",
      "color": "#3B82F6",
      "sortOrder": 10,
      "subscriptionCount": 4,
      "createdAt": "2026-05-11T10:00:00Z",
      "updatedAt": "2026-05-11T10:00:00Z"
    }
  ]
}
```

### POST /api/v1/tags

- request: `name`, `color`
- duplicate normalized name returns `tag_already_exists`

### GET /api/v1/tags/{tagId}

Returns a single tag owned by the current user.

### PATCH /api/v1/tags/{tagId}

- request: `name`, `color`

### DELETE /api/v1/tags/{tagId}

Deletes a tag owned by the current user.

### PUT /api/v1/tags/order

- request: `tagIds`
- replaces the current user's full tag order
- all ids must belong to the current user or return `validation_error`

## Articles

### POST /api/v1/articles/import

ブラウザまたは共有シートから任意の http(s) URL をリーディングリストへ追加する。

- request: `{ url, title?, summary? }`
- URL は tracking parameter と hash を除いた canonical URL として保存する
- 同じ URL の再追加は冪等で、既存の reading-list membership を維持する
- 保存した URL は購読なしの paused source として扱い、既存の本文抽出・読み上げ機能を利用する
- response: `{ articleId, title, url, created }`

### GET /api/v1/articles

- filters: `subscriptionId`, `tagId`, `read`, `readingList`, `bookmarked`, `cursor`, `limit`, `sort`
- 初回ページは `meta.latestArticleId` に対象スコープの最新追加ID（記事なしは `0`）を返す。公開日時・並び順・既読フィルタに依存しない。次ページでは返さない。
- `checkNew=true&afterId=<latestArticleId>` は一覧を取得せず `data: []` を返す。`meta.latestArticleId` は `afterId` より大きく、現在の既読フィルタを含む条件に一致する最新の記事ID（該当なしは `0`）。`afterId` は非負の整数。通常の一覧取得時の基準IDより大きい場合に新着を通知する。
- 一覧取得時の基準IDは既読フィルタで除外された記事も含むため、既存記事の既読変更だけでは新着扱いにならない。
- `sort`: `published_at_desc | fetched_at_desc`
- `readOrder`: `unread_first | read_first | none`。未指定時は `unread_first`（既読を下）
- `sort` 未指定時は current user の `settings.articleSortOrder` を適用する
- `readingList`, `bookmarked` は `true` のみ受け付け、`article_user_collections` の対応 membership を持つ記事に限定する
- `read` は実効既読状態で評価する。`article_read_states` row があればその `is_read` を正とし、なければ `feed_read_cursors.last_read_article_id >= article.id` で既読とみなす
- `userState.isRead` も同じ実効既読状態を返す（カーソル既読の記事は row がなくても `true`）
- 複数 filter 指定時は strict AND で評価する
- `read=true` は実効既読の記事を返す
- `read=false` は実効未読の記事を返す
- default article list only includes articles from current subscriptions
- `subscriptionId` 指定時は対象 subscription 配下の記事だけを返し、retained article は含めない
- `read=false` filter does not include retained article
- `readingList=true` または `bookmarked=true` の場合は、`subscriptionId` 未指定の一覧で retained article を返してよい
- retained article は default list には含めず、リーディングリスト／ブックマーク一覧でのみ返してよい
- `readingList=true&bookmarked=true` は両方を満たす記事だけを返す
- `title` は常に原文タイトルを返す。翻訳タイトルは返さない（クライアントが端末内で翻訳する）。`sourceLanguage` はサーバーが fetch 時に決めた原文言語で、クライアントは翻訳元としてこの値を使う。判定できない記事は `null` を返し、その記事は翻訳しない
- `previewText` は `rss_summary` を優先し、無ければ sanitize 済み `rss_content_html` の text 化結果に fallback する
- retained article は `subscriptionContext` を持たないため、`readingList/bookmarked` と `tagId` を併用した場合は返さない
- retained article では `subscriptionContext.subscriptionIds` と `subscriptionContext.tagIds` は空配列を返す

```json
{
  "data": [
    {
      "id": 5501,
      "title": "Post title",
      "sourceLanguage": "en",
      "canonicalUrl": "https://example.com/posts/123",
      "previewText": "Preview text from RSS summary or RSS content fallback",
      "publishedAt": "2026-05-10T22:00:00Z",
      "fetchedAt": "2026-05-11T11:00:00Z",
      "feed": {
        "id": 8,
        "title": "Example Tech Blog",
        "faviconUrl": "https://example.com/favicon.ico"
      },
      "subscriptionContext": {
        "subscriptionIds": [14],
        "tagIds": [3, 5]
      },
      "userState": {
        "isRead": true,
        "inReadingList": false,
        "isBookmarked": true
      }
    }
  ],
  "meta": {
    "nextCursor": null
  }
}
```

### DELETE /api/v1/articles/reading-list/read

current user のリーディングリストから、実効既読状態のすべての記事を削除する。

- `article_read_states` の明示状態と `feed_read_cursors` のカーソル状態を含めて既読判定する
- response: `{ removedCount }`

### POST /api/v1/articles/mark-all-read

購読フィード全体（またはタグ配下のフィード群）の一括全既読。対象となる各 feed の既読カーソル（`feed_read_cursors`）をその feed の最大 article id（`upToArticleId` 指定時はその id 以下の最大）まで前進させる。

- request: `{ tagId?: number, upToArticleId?: number }`（body は省略可）
- `tagId` 省略時は current user の全購読 feed を対象とする
- `tagId` 指定時はその tag が付いた subscription の feed のみを対象とする
- `tagId` が current user から不可視の場合は `tag_not_found`
- feed ごとの挙動は `POST /subscriptions/{id}/mark-all-read` と同じ: `upToArticleId` の扱いも同じで、カーソルは前進のみ、対象範囲内の既存 `article_read_states` の未読 row も既読化する
- 範囲内に article が1件もない feed はカーソルを作成しない

```json
{
  "data": {
    "updatedFeeds": 12
  }
}
```

### GET /api/v1/articles/unread-counts

Returns unread counts for the top-level article navigation. Both values use
the same effective read-state rules as `GET /api/v1/articles?read=false`.

- optional query `scope`: `both` (default), `all`, or `reading_list`
- a scoped response returns `0` for the value outside the requested scope;
  clients can use `scope=reading_list` when `allArticles` is already available
  from the subscription summaries

- `allArticles`: unread articles in the current user's subscriptions
- `readingList`: unread articles in the current user's reading list, including retained articles

```json
{
  "data": {
    "allArticles": 12,
    "readingList": 3
  }
}
```

## Article Contents (リーディングパート内部用)

本文抽出はリーディングパートと、MCP の `get_article_content` のためだけに行う。RSSリーダーパートの一覧・詳細では本文を扱わず、翻訳のエンドポイントは持たない(翻訳は各プラットフォーム / ブラウザの翻訳機能に委ねる)。

### POST /api/v1/articles/{articleId}/content

- 本文抽出をリクエストする。読み上げ時にクライアントが必要な範囲で呼ぶ
- request: `{ force?: boolean }`。`force=true` は既存コンテンツを破棄して再抽出する
- 抽出済みなら `{ status: "ready" }`、抽出中または新規投入時は `{ status: "pending" }` (202) を返す

### GET /api/v1/articles/{articleId}/content

- 抽出済み本文を取得する。クライアントの読み上げテキストとして使う
- `status` は `not_requested | pending | ready | error` を返す。`not_requested` は content row 未作成の導出状態
- response (`ready` 時): `{ status, sourceLanguage, text, html }`

## Article User State

### PATCH /api/v1/articles/{articleId}/state

```json
{
  "isRead": true
}
```

- request は `isRead` のみ必須とする
- read row がなければ作成する
- read state changes の single source of truth とする
- mutation は server が受信した順序で適用し、offline retry / multi-device 競合時は last-write-wins とする
- この方針では、遅延した古い retry が新しい操作結果を上書きしうる。MVP では version token や client operation id による厳密な競合制御は導入しない
- client は mutation を即時送信し、失敗時は画面上の再操作で回復する。retry queue やオフライン mutation は持たない
- 前後移動時は移動元、読み上げ完了時は完了記事をこの endpoint で既読にする
- opening the reading screen alone does not change read state
- audio playback start / pause alone does not change read state
- collection membership の canonical mutation は下記専用 endpoint を使う

### PUT /api/v1/articles/{articleId}/reading-list

記事をリーディングリストへ追加する。冪等で、既存 membership の追加日時は維持する。完全な Article User State を返す。

### DELETE /api/v1/articles/{articleId}/reading-list

記事をリーディングリストから削除する。アクセス可能な間の状態遷移は冪等。未購読記事の最後の membership を削除した場合、成功応答後は不可視になり、応答消失後の同一 retry は `article_not_found` になりうる。

### PUT /api/v1/articles/{articleId}/bookmark

記事をブックマークする。冪等で、完全な Article User State を返す。

### DELETE /api/v1/articles/{articleId}/bookmark

記事のブックマークを解除する。アクセス可能な間の状態遷移は冪等。未購読記事の最後の membership を削除した場合、成功応答後は不可視になり、応答消失後の同一 retry は `article_not_found` になりうる。

## OPML

### POST /api/v1/opml/import

- accepts a single OPML file upload via `multipart/form-data`
- creates an asynchronous import job for the current user
- import worker が missing feeds / subscriptions を作成する
- import worker は既存 subscriptions を重複作成しない
- OPML folder / category information は user tags に変換する
- same normalized tag name は同じ tag に集約する
- invalid feed URLs は skip し、job result summary に記録する
- partial success を許容する
- file size は最大 `1MB`、outline 件数は最大 `2000`
- XML external entity は無効化し、XML depth と処理時間にも上限を設ける
- job 状態は `opml_import_jobs` に保存し、response / read API の `jobId` は `opml_{id}` 形式で返す
- response は `202 Accepted` とし、job metadata を返す

```json
{
  "data": {
    "jobId": "opml_42",
    "status": "pending",
    "queuedAt": "2026-05-11T12:00:00Z"
  }
}
```

### GET /api/v1/opml/imports/{jobId}

- returns current user's OPML import job status
- response includes `status: pending | running | completed | failed`
- completed response includes counts for `created` `skipped` `failed` and optional `failures[]`
- `failures[]` は `failure_summary_json` から返す要約であり、全失敗件数の完全列挙は必須としない

### GET /api/v1/opml/export

- returns current user's subscriptions as OPML
- exports feed title and feed URL
- subscription に `customTitle` がある場合はそれを outline title に優先して使う
- subscription tags は OPML category / folder metadata として出力する

## API Tokens

AI ツールなどの外部プログラムが [MCP](#mcp) を呼ぶためのトークン。ユーザーが設定画面で発行・削除する。有効期限と権限範囲は持たず、削除、パスワードの再設定、アカウント削除の受付で使えなくなる。

### GET /api/v1/api-tokens

- 発行済みのトークンを新しい順に返す: `[{ id, name, createdAt }]`。トークンの値は返さない

### POST /api/v1/api-tokens

- request: `{ name?: string }`。前後の空白を除いて最大 50 文字。省略時は空文字
- トークンは `filo_` に 32 文字の乱数を付けた文字列。server は SHA-256 だけを保存するため、値を返すのはこの response の 1 回だけ
- `setupExamples` は AI ツールごとの設定例で、トークンを埋め込んで返す。client はそのまま表示し、`location` が `null` のものは端末で実行するコマンドとして示す

```json
{
  "data": {
    "id": 1,
    "name": "Claude Code",
    "createdAt": "2026-12-27T00:00:00.000Z",
    "token": "filo_...",
    "endpoint": "https://api.filoreader.app/mcp",
    "setupExamples": [
      { "name": "Codex", "location": "~/.codex/config.toml", "snippet": "..." }
    ]
  }
}
```

### DELETE /api/v1/api-tokens/{tokenId}

- トークンを削除する。以後そのトークンの要求は `401` になる

## MCP

### POST /mcp

- Model Context Protocol の Streamable HTTP。セッションは持たず、要求ごとに完結する
- `Authorization: Bearer <API トークン>` を必須とする。トークンが無い、または無効なら `401` と `WWW-Authenticate: Bearer` を返す。Better Auth の session では使えない
- rate limit は IP ごとに適用し、トークンの照合より先に判定する。request body は最大 `1MB`
- ツールは `/api/v1` と同じ route を server 内で呼ぶため、検証・権限・未読数の扱いは各 endpoint に従う。失敗はツールの結果（`isError: true` と説明文）で返す

| ツール | 内容 |
| --- | --- |
| `list_subscriptions` | 購読とタグ、未読数 |
| `list_articles` | 記事一覧。購読・タグ・リーディングリスト・ブックマーク・既読状態で絞り込む。最初のページに `latestArticleId` を含む |
| `get_article_content` | 記事の本文。未抽出なら抽出を要求して `pending` を返す。最大 10 万文字で、超えた分は切り `truncated: true` とする |
| `update_article` | 既読、リーディングリスト、ブックマークの変更 |
| `mark_all_read` | `upToArticleId` までの一括既読（全体、購読、タグ） |
| `save_article` | URL をリーディングリストへ保存 |
| `add_subscription` | フィードの購読 |

- 購読解除、タグや設定の変更、OPML、アカウントの操作はツールとして提供しない
- 記事の閲覧や一覧取得では既読にしない

## Account

メールアドレス変更、パスワード変更、削除はどれも現在のパスワードを要求する。違う場合は `400 invalid_password` を返す（client は `401` でサインアウトするため `401` にしない）。Better Auth の `/api/auth/change-email`、`/change-password`、`/delete-user`、`/send-verification-email` は、この確認を通らないため `404` にする。

### GET /api/v1/account

- response は `{ "data": { "email": "user@example.com" } }`

### POST /api/v1/account/email

- body は `{ "newEmail": "...", "password": "..." }`
- 新しいアドレスへ確認メール、今のアドレスへ通知メールを送る。言語は user の `language` 設定に合わせる
- 確認メールのリンク（1 時間有効）を開くまでアドレスは変わらない。開くと Web の `/email-changed` へ移り、結果を表示する
- 今と同じアドレスは `400 same_email`。既に使われているアドレスでも、登録の有無が分からないよう成功と同じ応答を返す

### POST /api/v1/account/password

- body は `{ "currentPassword": "...", "newPassword": "..." }`
- 成功すると、この要求に使った session 以外をすべて失効させる
- 長さが範囲外の場合は `400 password_too_short` / `400 password_too_long`

### POST /api/v1/account/delete

- body は `{ "password": "..." }`
- deletes current user's Better Auth identity and user-owned data
- shared feed and article data are not deleted
- server は削除要求の開始時に tombstone と account deletion cleanup job を先に記録する
- server は削除受付時に、削除進行表示専用の短期 `deletionToken` を発行して response に含める
- tombstone は削除開始時点から通常サインイン時の upsert 抑止に利用し、最終的な削除完了まで保持する
- tombstone / cleanup job 記録成功後に Better Auth の user、account、session を削除する
- Better Auth identity の失効後に user-owned data を削除する
- 受付成功時の response は常に `202 Accepted` とし、以後の identity deletion / app data cleanup の成否は server-side deletion job に集約する
- Better Auth identity または app data cleanup に失敗した場合は deletion job を `failed` とし、再試行可能な server-side failure として扱う
- app data cleanup が失敗した場合は同 job を再試行し、ユーザーは再ログインで復活しない
- cleanup job の status は `pending | running | completed | failed` とし、削除受付後の tombstone と active deletion job が再作成防止の source of truth となる
- deletion 受付済み `auth_user_id` は tombstone または同等の server-side state として保持し、通常サインイン時の upsert で再生成しない
- response は `202 Accepted` を返し、client は削除受付画面へ遷移する
- Better Auth identity deletion と app data cleanup が完了した時点で、client は強制 logout と削除完了画面遷移を行う

```json
{
  "data": {
    "status": "pending",
    "deletionToken": "del_opaque_token",
    "queuedAt": "2026-05-11T12:00:00Z"
  }
}
```

### GET /api/v1/account/deletion-status

- returns current deletion job status for the authenticated user or a caller presenting a valid `deletionToken`
- authenticated user は current user の active deletion job を参照し、identity deletion 後は `deletionToken` により同一 deletion job を追跡する
- response includes `status: none | pending | running | failed | completed`
- `failed` の場合は user-facing な `retryable` boolean と簡潔な `errorCode` を返してよい
- `completed` の場合は client が強制 logout と削除完了画面遷移を行う
- active deletion job が存在しない通常ユーザーは `status=none` を返す

## Status & Manual Operations

フィード取得はユーザーの明示操作に加え、毎時 cron が due な active feed（購読者が1人以上いるもの）を取得する。ユーザー起点の処理は enqueue 前に `feed_jobs` へ `pending` 行を記録して即応答し、client は `GET /api/v1/status` をポーリングして `fetchJob` の確定で完了を検知する。cron 起点の取得は `feed_jobs` を作らない。翻訳はサーバーの責務ではないため、status にも現れない。

### GET /api/v1/status

- current user の購読ごとの状態を返す
- response `data`:
  - `generatedAt`: 集計時刻
  - `feeds`: `{ total, active, paused, lastFetchedAt }`
  - `articles`: `{ total }`
  - `subscriptionStatuses[]`: `{ subscriptionId, feedId, feedTitle, feedStatus, lastResult, lastError, lastFetchedAt, consecutiveFailures, fetchJob }`
  - `fetchJob`: `{ status, requestedAt, startedAt, finishedAt, lastError, updatedAt, stalled } | null`。`stalled` は `pending/running` のまま `10m` 以上更新されていない中断ジョブ
- 手動操作後の完了検知: fetch は `subscriptionStatuses[].fetchJob` が非アクティブになること（`stalled` なジョブはアクティブ扱いしない）

### POST /api/v1/status/refresh

- current user の購読 feed の fetch job を enqueue する（202）。対象 feed ごとに `feed_jobs` 行を `pending` にする
- request: `{ force?: boolean }`
- `force=false` の場合は `nextFetchAfter <= now` かつ `status = active` の feed のみを対象にする（記事一覧の pull-to-refresh 用）。処理ステータス画面の「すべて取得」は `force=true` で全 active feed を対象にする
- response: `{ accepted, enqueued, enqueuedFeedIds, skipped, queuedAt }`。`enqueuedFeedIds` は今回投入した feed の ID で、client は完了後にこの feed の `fetchJob.status = failed` を数えて取得失敗を伝える。`skipped` はクールダウン中で対象外になった active feed 数
- refresh worker は `consecutive_failures` を更新し、`3` 回連続 `error` で `feeds.status=paused` に遷移させる
- `error` 時の `nextFetchAfter` backoff は `60m -> 360m -> 1440m` とする
- `success` と `not_modified` は成功扱いとし、`consecutive_failures=0` に reset する
- `success` / `not_modified` 時の `nextFetchAfter` は feed 自身の投稿ペースから算出する（毎時 cron の巡回時刻と、手動更新の連打を無駄打ちにしないクールダウンの両方に使う）
  - 直近 `20` 件の `published_at` の連続間隔の中央値を基準に `60m`〜`1440m` にクランプし、最新記事からの経過時間の半分を下限として併用する
  - `published_at` を持つ記事が `4` 件未満の場合のみ、`success` は `now+60m`、`not_modified` は `now+120m` にフォールバックする
- worker は処理開始時に `feed_jobs` を `running`、確定時に `completed | failed` にする。`success/not_modified` は `completed`、fetch error・feed 削除済み・一括 refresh の paused skip は `failed` とする

### POST /api/v1/status/refresh/{feedId}

- 購読中 feed 単体の fetch job を enqueue する（202）。`feed_jobs` 行を `pending` にする
- response は `POST /status/refresh` と同じ形。処理中のジョブがあれば `enqueued=0, skipped=1` を返す
- `paused` の feed にも受け付け、user 主導の one-shot recovery として取得する。成功（`not_modified` を含む）すれば `feeds.status=active` に戻し、失敗すれば `paused` のまま job を `failed` にする。一括の `POST /status/refresh` は `paused` feed を含めない

処理ステータス API は本文抽出の手動起点を持たない。本文抽出が必要な場合は `POST /api/v1/articles/{articleId}/content` を使う。

## Admin Feeds

### GET /api/v1/admin/feeds

- query: `status`, `result`, `cursor`, `limit`
- returns `consecutiveFailures`, `nextFetchAfter`, `lastResult`, `lastError`, `lastSuccessFetchedAt`

### GET /api/v1/admin/feeds/{feedId}

- includes `consecutiveFailures`, `nextFetchAfter`, `lastResult`, `lastError`, `lastSuccessFetchedAt`, `httpEtag`, `httpLastModified`

### PATCH /api/v1/admin/feeds/{feedId}

- request: `status`
- `status`: `active | paused`
- `paused -> active` に戻す場合は `consecutive_failures=0` とし、`next_fetch_after=now` に更新する
- `POST /api/v1/status/refresh` の `force=true` は `nextFetchAfter` を無視するが、`paused` feed は含めない
- `POST /api/v1/subscriptions/{subscriptionId}/retry-initial-fetch` と `POST /api/v1/status/refresh/{feedId}` による user 主導の one-shot recovery は admin refresh とは別経路で、`paused` feed でも許可する

### GET /api/v1/admin/feeds/{feedId}/logs

Returns fetch logs for a feed.

## Error Codes

### Common

- `unauthorized`: Better Auth session 不在または無効
- `forbidden`: 認証済みだが対象 resource または endpoint class に対する権限不足
- `validation_error`: body / query / path / file validation 失敗
- `resource_not_found`: 汎用 404。domain-specific code がない場合に利用
- `conflict`: 汎用 409。domain-specific code がない重複・競合に利用
- `internal_error`: 想定外の server error
- `rate_limited`: rate limit 超過

### Domain-specific

- `subscription_already_exists`: current user が同一 feed を既に購読済み
- `subscription_not_found`: current user から対象 subscription が不可視
- `tag_already_exists`: current user 内で normalized tag name が重複
- `tag_not_found`: current user から対象 tag が不可視
- `feed_not_found`: admin または内部用途で対象 feed が存在しない
- `article_not_found`: current user が対象 article を購読中でも retained でもない
- `invalid_cursor`: cursor が不正
- `admin_required`: admin endpoint に対する admin 権限不足
- `feed_discovery_failed`: feed discovery で有効候補を確定できない
- `feed_unreachable`: feed または site URL へ到達できない、または timeout
- `initial_fetch_retry_not_allowed`: 初回取得 retry 条件を満たしていない subscription へ再試行した
- `opml_import_not_found`: current user から対象 OPML import job が不可視
- `invalid_password`: 現在のパスワードが違う
- `password_too_short` / `password_too_long`: 新しいパスワードの長さが範囲外
- `same_email`: 新しいメールアドレスが今のものと同じ
- `account_deletion_failed`: Better Auth identity または app data cleanup が失敗し、削除 job が `failed` になった

`rate_limited` は API のレート制限を超過した場合に server が返す。

set shell := ["zsh", "-cu"]

mod api 'apps/api'
mod web 'apps/web'
mod extension 'apps/extension'
mod ios 'apps/ios'
mod android 'apps/android'

# recipe の一覧
default:
  @just --list --list-submodules

# API / Web / Extension の依存を lockfile どおりに入れる
setup:
  just api setup
  just web setup
  just extension setup

[private]
alias install := setup

# API と Web の dev server を同時に起動する
dev:
  #!/usr/bin/env zsh
  set -eu
  pids=()
  trap 'kill $pids 2>/dev/null; wait' EXIT INT TERM
  just api dev &
  pids+=($!)
  just web dev &
  pids+=($!)
  wait

# 全 module を検証する
check:
  just api check
  just web check
  just extension check
  just ios check
  just android check

# 全 module の自動テストを実行する
test:
  just api test
  just web test
  just extension test
  just ios test
  just android test

# npm 依存関係の脆弱性を検査する
audit:
  #!/usr/bin/env zsh
  audit_status=0
  for module in api web extension; do
    just $module audit || audit_status=1
  done
  exit "$audit_status"

# API → Web の順に本番へデプロイする
deploy:
  just api deploy
  just web deploy

# 本番へデプロイし、iOS を TestFlight、Android を Play のクローズドテストへ配布する
release:
  #!/usr/bin/env zsh
  set -eu
  [[ "$(git branch --show-current)" == main ]] || { echo "main ブランチで実行してください" >&2; exit 1; }
  # iOS / Android の build number は commit 数なので、未コミットの変更は配布しない
  [[ -z "$(git status --porcelain)" ]] || { echo "未コミットの変更があります" >&2; exit 1; }
  just deploy
  just ios release
  just android release

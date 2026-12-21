set shell := ["zsh", "-cu"]

mod api 'apps/api'
mod web 'apps/web'
mod extension 'apps/extension'
mod ios 'apps/ios'
mod android 'apps/android'

default:
  @just --list --list-submodules

install:
  just api install
  just web install
  just extension install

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

check:
  just api check
  just web check
  just extension check
  just ios check
  just android check

audit:
  #!/usr/bin/env zsh
  audit_status=0
  for module in api web extension; do
    just $module audit || audit_status=1
  done
  exit "$audit_status"

release:
  #!/usr/bin/env zsh
  set -eu
  [[ "$(git branch --show-current)" == main ]] || { echo "main ブランチで実行してください" >&2; exit 1; }
  # iOS / Android の build number は commit 数なので、未コミットの変更は配布しない
  [[ -z "$(git status --porcelain)" ]] || { echo "未コミットの変更があります" >&2; exit 1; }
  just api deploy
  just web deploy
  just ios deploy
  just android deploy

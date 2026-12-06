set shell := ["zsh", "-cu"]

default:
  @just --list

# Install the exact dependencies recorded in each lockfile.
install:
  cd apps/api && npm ci
  cd apps/web && npm ci
  cd apps/extension && npm ci

# Run all JavaScript/TypeScript checks without local secrets or deployment.
check:
  cd apps/api && npm run check
  cd apps/web && npm run check
  cd apps/extension && npm run check

audit:
  cd apps/api && npm audit
  cd apps/web && npm audit
  cd apps/extension && npm audit

android:
  cd apps/android && just build && just run

android-release:
  cd apps/android && just build-release

emulator target='Pixel_9_API_35':
  cd apps/android && just emulator "{{target}}"

ios:
  cd apps/ios && just build && just run

ios-release:
  cd apps/ios && just build-release

simulator target='iPhone 17':
  cd apps/ios && just simulator "{{target}}"

native:
  just android
  just ios

native-release:
  just android-release
  just ios-release

web:
  cd apps/web && npm run dev

extension:
  cd apps/extension && npm run build:development

web-deploy:
  cd apps/web && npm run deploy:production

run-all:
  just android
  just ios
  just web

api:
  cd apps/api && npm run dev

api-deploy:
  cd apps/api && npm run deploy:production

deploy-all:
  just api-deploy
  just web-deploy

reextract:
  cd apps/api && npx wrangler d1 execute filo-db --local --command "DELETE FROM article_contents"

refresh-feeds:
  cd apps/api && npx wrangler d1 execute filo-db --local --command "UPDATE feed_fetch_states SET next_fetch_after = datetime('now')"

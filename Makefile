.PHONY: help install check apk
.DEFAULT_GOAL := help

# EAS builds in the cloud, so no local Android SDK is required.
# Override for a specific CLI version: make apk EAS="npx --yes eas-cli@VERSION"
EAS ?= npx --yes eas-cli@latest

help:
	@echo "make install - install dependencies from the lockfile"
	@echo "make check   - run lint and TypeScript checks"
	@echo "make apk     - build a standalone APK on EAS and download build/manoktek.apk"

install:
	npm ci

check:
	npm run lint
	npm run typecheck

apk:
	node -e "require('node:fs').mkdirSync('build', { recursive: true })"
	$(EAS) build --platform android --profile preview --non-interactive --wait --json > build/android-build.json
	node scripts/download-apk.mjs build/android-build.json build/manoktek.apk

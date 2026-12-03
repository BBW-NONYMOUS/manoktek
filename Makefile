.PHONY: help install check apk apk-local smoke
.DEFAULT_GOAL := help

# EAS builds in the cloud, so no local Android SDK is required.
# Override for a specific CLI version: make apk EAS="npx --yes eas-cli@VERSION"
EAS ?= npx --yes eas-cli@latest

help:
	@echo "make install - install dependencies from the lockfile"
	@echo "make check   - run lint, TypeScript, application and database tests"
	@echo "make apk     - build a standalone APK on EAS and download build/manoktek.apk"
	@echo "make apk-local - compile the same APK on this machine (Linux/macOS, JDK 17, Android SDK)"
	@echo "make smoke   - install and check the APK on a running Android emulator"

install:
	npm ci

check:
	npm run lint
	npm run typecheck
	npm test -- --runInBand
	npm run test:db

apk:
	node -e "require('node:fs').mkdirSync('build', { recursive: true })"
	$(EAS) build --platform android --profile preview --non-interactive --wait --json > build/android-build.json
	node scripts/download-apk.mjs build/android-build.json build/manoktek.apk

# Same profile, signing key and EAS environment variables as `make apk`, but Gradle
# and CMake run here, so the build does not wait in the EAS queue.
apk-local:
	node -e "require('node:fs').mkdirSync('build', { recursive: true })"
	$(EAS) build --platform android --profile preview --non-interactive --local --output build/manoktek.apk

smoke:
	node scripts/check-apk-launch.mjs build/manoktek.apk

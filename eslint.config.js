// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const prettierConfig = require('eslint-config-prettier');

module.exports = defineConfig([
  expoConfig,
  prettierConfig,
  {
    // Edge Functions run on Deno (URL/jsr imports) and are checked with `deno check`.
    ignores: ['dist/*', 'supabase/functions/**', '.expo/**'],
  },
]);

module.exports = function (api) {
  api.cache(true);
  return {
    // zustand's ESM build (picked for web) uses `import.meta`; transform it so
    // the web preview works. Native bundles already resolve the CJS build.
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
  };
};

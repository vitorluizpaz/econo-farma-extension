import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["dist/", "node_modules/", "src/vendor/", "CLAUDE-SECURITY-*/"] },
  js.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: {
      // Allows `const { omit, ...rest } = obj` to drop a property.
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
      // Style only: `let x = ""` followed by an assignment in every branch.
      // A warning, so that existing code does not block CI.
      "no-useless-assignment": "warn",
    },
  },
  {
    // Code that runs in Chrome: service worker, side panel, report page.
    files: ["background/**", "sidepanel/**", "report/**", "src/**"],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions } },
  },
  {
    // Code that runs in Node. The tests also use browser globals through fakes.
    files: ["tests/**", "scripts/**", "eslint.config.js"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];

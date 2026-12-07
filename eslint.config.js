// ESLint flat config (ESLint 9+). Same rules as the old .eslintrc.cjs.
import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";

export default [
  { ignores: ["dist/", "node_modules/", "**/*.js", "**/*.cjs"] },
  js.configs.recommended,
  ...tsPlugin.configs["flat/recommended"],
  {
    files: ["**/*.ts"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": ["error", { allow: ["error", "warn"] }],
      // Off on purpose: login and session errors don't chain the original
      // error, whose server payload can hold an MFA key or tokens. The safe
      // part of its message is copied in by hand where useful.
      "preserve-caught-error": "off",
    },
  },
  {
    files: ["**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["src/cli/**/*.ts"],
    rules: {
      "no-console": "off",
      "no-constant-condition": ["error", { checkLoops: false }],
    },
  },
];

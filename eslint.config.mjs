import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Lint configuration.
 *
 * The import-boundary rules below are architectural enforcement, not style.
 * They make "no direct blockchain calls scattered across the app" mechanically
 * true (see docs/17_DEPENDENCY_POLICY.md §3).
 */
export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/.next/**",
      "**/coverage/**",
      "**/.scratch/**",
      "**/*.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/require-await": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": "error",
      "no-empty": ["error", { allowEmptyCatch: false }],
      "prefer-const": "error",
    },
  },
  {
    // Solana/PREDICT SDKs may only be imported by the adapter package.
    files: ["**/*.ts"],
    ignores: ["packages/predict-adapter/**", "scripts/**", "**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@pm-amm/sdk",
              message:
                "Import the PREDICT SDK only inside packages/predict-adapter (ADR-0001/0002).",
            },
            {
              name: "@pm-amm/sdk/math",
              message: "Import the PREDICT math only inside packages/predict-adapter.",
            },
            {
              name: "@solana/web3.js",
              message: "Import @solana/web3.js only inside packages/predict-adapter.",
            },
            {
              name: "@solana/spl-token",
              message: "Import @solana/spl-token only inside packages/predict-adapter.",
            },
            {
              name: "@anchor-lang/core",
              message: "Import @anchor-lang/core only inside packages/predict-adapter.",
            },
          ],
        },
      ],
    },
  },
  {
    // Crypto primitives are confined to the crypto package.
    files: ["**/*.ts"],
    ignores: ["packages/crypto/**", "**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@noble/*"],
              message: "Use packages/crypto instead of importing @noble/* directly.",
            },
          ],
        },
      ],
    },
  },
  {
    // Evidence scripts print their findings by design — they are the record that
    // backs ADR-0004. They are not product code and are never imported.
    files: ["packages/predict-adapter/evidence/**/*.mts"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
  {
    files: ["**/*.test.ts", "scripts/**/*.{ts,mjs}", "**/vitest.config.ts"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        __dirname: "readonly",
      },
    },
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
);

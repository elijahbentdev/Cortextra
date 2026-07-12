import tsParser from "@typescript-eslint/parser";

// R-01.1: packages/core must contain no LLM SDKs, no network calls, and no
// nondeterminism in the recall path. This boundary is lint-enforced.
export default [
  {
    files: ["**/*.ts"],
    ignores: ["node_modules/**", "dist/**", "test/**"],
    languageOptions: { parser: tsParser, ecmaVersion: 2023, sourceType: "module" },
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        "@anthropic-ai/*", "openai*", "ollama*", "axios", "undici",
        "node:http", "node:https", "node:net",
      ]}],
      "no-restricted-properties": ["error",
        { object: "Math", property: "random", message: "Engine must be deterministic (R-01.1)." },
      ],
    },
  },
];

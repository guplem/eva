import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

/** The most lines of a source file. An agent loads a whole file, so blank lines and comments count too. */
const maxFileLines = 800;
/** A test file holds many whole cases, so it gets some more room. */
const maxTestFileLines = 1000;

/** The files that stay longer. Each one has its own limit, so it cannot grow without notice. */
const longFiles = {
  // It only wires: it makes the services, joins them and orders their start. More files would hide that order.
  "src/core/eva.ts": 1200,
  // A copy of the Dart original. Its classes refer to each other, and a split makes a circle of imports.
  "src/core/things/engine/thing.ts": 850,
};

/** ESLint's own `max-lines` cannot say what to do, so this rule replaces it. */
const fileLengthRule = {
  meta: {
    type: "suggestion",
    schema: [{ type: "integer" }],
    messages: {
      tooLong:
        "This file has {{lines}} lines, and its limit is {{limit}}. Split it by subject into files beside it. Do not raise the limit.",
    },
  },
  create: (context) => ({
    Program(node) {
      const limit = context.options[0];
      const text = context.sourceCode.text;
      const lines = context.sourceCode.lines.length - (text.endsWith("\n") ? 1 : 0);
      if (lines > limit)
        context.report({ node, loc: { line: limit + 1, column: 0 }, messageId: "tooLong", data: { lines, limit } });
    },
  }),
};

export default tseslint.config(
  // `.claude/worktrees/` holds other agents' clones: their work in progress must never fail this lint.
  // `templates/widget/` is a plain JavaScript project with its own lint, which runs in its own check.
  {
    ignores: ["node_modules/", "coverage/", "*.config.js", ".dependency-cruiser.cjs", ".claude/", "templates/widget/"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/explicit-function-return-type": ["error", { allowExpressions: true }],
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "no-console": "error",
      eqeqeq: "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { eva: { rules: { "file-length": fileLengthRule } } },
    rules: { "eva/file-length": ["error", maxFileLines] },
  },
  {
    files: ["test/**/*.{ts,tsx}"],
    plugins: { eva: { rules: { "file-length": fileLengthRule } } },
    rules: { "eva/file-length": ["error", maxTestFileLines] },
  },
  ...Object.entries(longFiles).map(([file, limit]) => ({
    files: [file],
    rules: { "eva/file-length": ["error", limit] },
  })),
  {
    files: ["src/frontends/web/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='title']",
          message:
            "Use data-tooltip: the browser draws a title in its own box, outside the EVE theme (client/ui/Tooltip.tsx).",
        },
      ],
    },
  },
  {
    files: ["test/**/*.ts", "scripts/**/*.ts"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-confusing-void-expression": "off",
      // A forgotten `.only` runs that test alone, and the checks pass with every other test skipped.
      // The selector also catches Playwright's `test.describe.only`.
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[property.name='only']",
          message: "Remove `.only` before you commit: it skips every other test.",
        },
      ],
    },
  },
);

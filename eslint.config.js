import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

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

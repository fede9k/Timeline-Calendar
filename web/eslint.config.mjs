import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "react",
                "react-dom",
                "react/*",
                "../adapters/*",
                "../adapters/**",
                "../app/*",
                "../app/**",
                "node:*",
              ],
              message: "Domain layer must remain 100% pure with zero UI, adapter, or I/O imports.",
            },
          ],
        },
      ],
    },
  },
);

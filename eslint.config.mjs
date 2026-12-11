import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "**/src/generated/**",
    ],
  },
  ...tseslint.configs.recommended,
  ...nextVitals.map((configuration) => ({
    ...configuration,
    files: ["apps/web/**/*.{ts,tsx}"],
    settings: { ...configuration.settings, next: { rootDir: "apps/web/" } },
  })),
];

import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
const config = [...next, ...ts, { ignores: [".next/**", "next-env.d.ts", "supabase/**", "playwright-report/**", "test-results/**"] }, { rules: { "@typescript-eslint/no-unused-vars": ["error", { varsIgnorePattern: "^_", argsIgnorePattern: "^_" }], "@typescript-eslint/no-explicit-any": "off", "@next/next/no-img-element": "off",
  // Signing in or out and switching organization need a full page load, so no data of the previous session stays in memory
  "@next/next/no-location-assign-relative-destination": "off" } },
  { files: ["tests/**"], rules: { "react-hooks/rules-of-hooks": "off" } }];
export default config;

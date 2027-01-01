import { readdirSync, readFileSync } from "node:fs";
import js from "@eslint/js";
import { parse } from "espree";
import globals from "globals";

// The scripts in web/ are loaded one after the other and share one scope, so what one of them declares the others may use.
const shared = {};
for (const file of readdirSync("web").filter((f) => f.endsWith(".js"))) {
  for (const node of parse(readFileSync(`web/${file}`, "utf8"), { ecmaVersion: "latest" }).body) {
    for (const { id } of node.declarations || [node]) {
      if (!id) continue;
      if (shared[id.name]) throw Error(`web/${file} and web/${shared[id.name].file} both declare "${id.name}".`);
      shared[id.name] = { file, mode: node.kind === "let" ? "writable" : "readonly" };
    }
  }
}

const rules = {
  ...js.configs.recommended.rules,
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-unused-vars": ["error", { ignoreRestSiblings: true, caughtErrors: "none" }],
  eqeqeq: "error",
  "no-var": "error",
};

export default [
  { ignores: ["node_modules/", "build/", "site/", ".wrangler/", "dev/.wrangler/"] },
  {
    files: ["worker/**/*.{js,mjs}", "dev/*.mjs", "tests/*.mjs", "*.js"],
    languageOptions: { globals: { ...globals.nodeBuiltin, ...globals.serviceworker } },
    rules,
  },
  {
    files: ["web/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { ...globals.browser, ...Object.fromEntries(Object.entries(shared).map(([name, s]) => [name, s.mode])) },
    },
    // A name that only another script uses looks unused here, so only names inside functions are checked.
    rules: {
      ...rules,
      "no-redeclare": ["error", { builtinGlobals: false }],
      "no-unused-vars": ["error", { vars: "local", ignoreRestSiblings: true, caughtErrors: "none" }],
    },
  },
];

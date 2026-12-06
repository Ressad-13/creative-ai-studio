// Lets the unit tests import application modules written for the bundler:
// resolves the "@/..." alias to src/ and extensionless relative imports to
// .ts files. Node (>= 22.18) then strips the TypeScript types itself.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const srcDir = fileURLToPath(new URL("../../../src/", import.meta.url));

function candidates(basePath) {
  return [basePath, `${basePath}.ts`, `${basePath}/index.ts`];
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    let basePath;
    if (specifier.startsWith("@/")) {
      basePath = srcDir + specifier.slice(2);
    } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.endsWith(".ts")) {
      basePath = fileURLToPath(new URL(specifier, context.parentURL));
    }
    if (basePath) {
      const match = candidates(basePath).find((path) => /\.(ts|mjs|js)$/.test(path) && existsSync(path));
      if (match) return nextResolve(pathToFileURL(match).href, context);
    }
    return nextResolve(specifier, context);
  },
});

// Generates src/types/api.generated.ts from the API contract (contracts/openapi.json).
//
//   npm run api:types         write the generated file
//   npm run api:types:check   fail if the committed file is out of date
//
// The contract itself is exported from the backend (backend/scripts/export_openapi.py)
// and checked against the code by backend/tests/test_openapi_contract.py.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";

const root = new URL("../", import.meta.url);
const contract = new URL("contracts/openapi.json", root);
const output = new URL("src/types/api.generated.ts", root);

const header = [
  "/**",
  " * GENERATED FILE: do not edit.",
  " * Source: contracts/openapi.json (exported from the FastAPI backend).",
  " * Regenerate with `npm run api:types` (API_CONTRACTS.md).",
  " */",
  "",
].join("\n");

const schema = JSON.parse(await readFile(contract, "utf8"));
// defaultNonNullable: false keeps request fields that have a default optional. Response
// fields are already required in the contract (backend ResponseModel).
const ast = await openapiTS(schema, { alphabetize: false, defaultNonNullable: false });
const generated = header + astToString(ast);

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = await readFile(output, "utf8");
  } catch {
    // Missing file: reported below.
  }
  if (current !== generated) {
    console.error(
      `${fileURLToPath(output)} is out of date with contracts/openapi.json. Run: npm run api:types`,
    );
    process.exit(1);
  }
  console.log("API types are up to date with contracts/openapi.json");
} else {
  await writeFile(output, generated);
  console.log(`wrote ${fileURLToPath(output)}`);
}

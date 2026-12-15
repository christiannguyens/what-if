// Checks that the Supabase Edge Function (Deno) pins exactly the package
// versions the Node build installs, so the server code tested and bundled
// here is the code that runs on Supabase.
//
// Usage: node scripts/check-deno-deps.mjs
import { readFileSync } from "node:fs";

const denoJson = JSON.parse(readFileSync("supabase/functions/generate-scenarios/deno.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const problems = [];

for (const [alias, spec] of Object.entries(denoJson.imports ?? {})) {
  const m = /^npm:\/?(@?[^@]+)@([^/]+)\/?$/.exec(spec);
  if (!m) continue;
  const [, name, version] = m;
  const installed = lock.packages?.[`node_modules/${name}`]?.version;
  if (!installed) problems.push(`${alias}: ${name} is not installed by npm (package-lock.json).`);
  else if (installed !== version) problems.push(`${alias}: deno.json pins ${version}, npm installs ${installed}.`);
}

if (problems.length) {
  console.error("Edge Function dependencies differ from the Node build:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`Edge Function dependencies match the Node build (${Object.keys(denoJson.imports ?? {}).length} imports checked).`);

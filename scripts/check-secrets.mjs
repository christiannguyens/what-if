// Fails if the browser bundle (dist/) or the generated functions (api/)
// contain anything that looks like a secret.
//
//   node scripts/check-secrets.mjs      (after `npm run build`)
//
// Checks for well-known key formats, for the names of server-only variables
// (which have no reason to appear in browser code), and for the actual values
// of any secret variables set in the current environment.
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const patterns = [
  { name: "Anthropic API key", re: /sk-ant-[A-Za-z0-9_-]{8,}/ },
  { name: "Google API key", re: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "JWT", re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
];
// Names that must never be referenced from browser code.
const serverOnlyNames = ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "SUPABASE_SERVICE_ROLE_KEY", "service_role"];
const secretValues = ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "SUPABASE_SERVICE_ROLE_KEY"]
  .map((k) => process.env[k])
  .filter((v) => v && v.length >= 8);

async function* files(dir) {
  let entries;
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const path = join(dir, name);
    if ((await stat(path)).isDirectory()) yield* files(path);
    else if (/\.(js|mjs|css|html|json|webmanifest|map|txt|svg)$/.test(name)) yield path;
  }
}

const problems = [];
let scanned = 0;
for (const [dir, browser] of [["dist", true], ["api", false]]) {
  for await (const path of files(join(root, dir))) {
    scanned += 1;
    const text = await readFile(path, "utf8");
    const rel = relative(root, path);
    for (const { name, re } of patterns) if (re.test(text)) problems.push(`${rel}: looks like a ${name}`);
    for (const value of secretValues) if (text.includes(value)) problems.push(`${rel}: contains the value of a secret environment variable`);
    if (browser) for (const n of serverOnlyNames) if (text.includes(n)) problems.push(`${rel}: references server-only name ${n}`);
  }
}

if (!scanned) {
  console.error("Nothing to scan: run `npm run build` first.");
  process.exit(1);
}
if (problems.length) {
  console.error(`Possible secrets found:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`No secrets found in ${scanned} files under dist/ and api/.`);

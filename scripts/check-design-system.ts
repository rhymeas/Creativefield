// A full scan for builds, or only index blobs for commits (including partially staged files).
import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {undocumented, violations} from "./design-system";

const staged = process.argv.includes("--staged");
const agent = process.argv.includes("--agent");
const changed = agent || process.argv.includes("--changed");
if (staged && changed) throw Error("Choose either the Git index or the working copy.");
const git = (...args: string[]) => execFileSync("git", args, {encoding: "utf8", stdio: "pipe", maxBuffer: 16 * 1024 * 1024});
const paths = (data: string) => data.split("\0").filter(Boolean).map(path => path.slice(4));
const files = staged ? paths(git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", "--", "src"))
  : changed ? [...new Set([
    ...paths(git("diff", "--name-only", "--diff-filter=ACMR", "-z", "--", "src")),
    ...paths(git("ls-files", "--others", "--exclude-standard", "-z", "--", "src"))
  ])].filter(name => existsSync("src/" + name))
  : readdirSync("src", {recursive: true, encoding: "utf8"}).map(name => name.replaceAll("\\", "/"));
const controls = files.filter(name => /\.(?:[cm]?[jt]sx?|css)$/.test(name));

// A change to the public exports or the reference can affect unchanged controls too.
const registry = files.some(f => f === "ds/index.ts" || f === "ds/README.md");
const candidates = staged && registry ? paths(git("ls-files", "-z", "--", "src/ds")) : controls;
const components = candidates.filter(f => /^ds\/(?!showcase).*\.tsx$/i.test(f));
// Read the index in one batch. Sizes are bytes, including when a file contains Unicode.
function indexBlobs(names: Set<string>) {
  const contents = new Map<string, string>();
  if (!names.size) return contents;
  const entries = git("ls-files", "-s", "-z", "--", "src").split("\0");
  const hashes = new Map<string, string>();
  for (const row of entries) {
    const match = /^\d+ ([a-f0-9]+) 0\tsrc\/(.*)$/s.exec(row);
    if (match) hashes.set(match[2], match[1]);
  }
  const input = [...names].map(name => {
    if (!hashes.has(name)) throw Error("Missing staged file: src/" + name);
    return hashes.get(name) + "\n";
  }).join("");
  const data = execFileSync("git", ["cat-file", "--batch"], {input, maxBuffer: 64 * 1024 * 1024});
  let offset = 0;
  for (const name of names) {
    const end = data.indexOf(10, offset);
    const [hash, type, size] = data.toString("ascii", offset, end).split(" ");
    if (hash !== hashes.get(name) || type !== "blob" || data[end + 1 + Number(size)] !== 10)
      throw Error("Cannot read Git index for src/" + name);
    contents.set(name, data.toString("utf8", end + 1, end + 1 + Number(size)));
    offset = end + 2 + Number(size);
  }
  return contents;
}
const index = staged && indexBlobs(new Set([...controls, ...components, ...(components.length ? ["ds/index.ts", "ds/README.md"] : [])]));
const read = (name: string) => index ? index.get(name)! : readFileSync("src/" + name, "utf8");
const problems = controls.flatMap(name => violations(name, read(name)));
if (components.length) {
  const entry = read("ds/index.ts"), rules = read("ds/README.md");
  for (const file of components) problems.push(...undocumented(file, read(file), entry, rules));
}

if (problems.length) {
  console.error("Use src/ds before adding a control. See src/ds/README.md (rules 24, 54) and /#ds.");
  console.error(agent ? problems[0] : [...new Set(problems)].join("\n"));
  process.exitCode = agent ? 2 : 1;
} else if (controls.length && !agent) {
  console.log(`Design system: ${controls.length} ${staged ? "staged " : ""}source files checked.`);
}

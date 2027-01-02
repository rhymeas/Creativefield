// A full scan for builds, or only index blobs for commits (including partially staged files).
import {execFileSync} from "node:child_process";
import {readdirSync, readFileSync} from "node:fs";
import {undocumented, violations} from "./design-system";

const staged = process.argv.includes("--staged");
const git = (...args: string[]) => execFileSync("git", args, {encoding: "utf8", maxBuffer: 16 * 1024 * 1024});
const files = staged
  ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", "--", "src").split("\0").map(path => path.slice(4))
  : readdirSync("src", {recursive: true, encoding: "utf8"});
const read = (name: string) => staged ? git("show", ":src/" + name) : readFileSync("src/" + name, "utf8");
const controls = files.filter(name => /\.(?:[jt]sx?|css)$/.test(name)).map(name => name.replaceAll("\\", "/"));
const problems = controls.flatMap(name => violations(name, read(name)));

// A change to the public exports or the reference can affect unchanged controls too.
const registry = files.some(f => f === "ds/index.ts" || f === "ds/README.md");
const candidates = staged && registry
  ? git("ls-files", "-z", "--", "src/ds").split("\0").map(path => path.slice(4))
  : controls;
const components = candidates.filter(f => /^ds\/(?!showcase).*\.tsx$/i.test(f));
if (components.length) {
  const entry = read("ds/index.ts"), rules = read("ds/README.md");
  for (const file of components) problems.push(...undocumented(file, read(file), entry, rules));
}

if (problems.length) {
  console.error("Use src/ds before adding a control. See src/ds/README.md (rules 24, 54) and /#ds.");
  console.error([...new Set(problems)].join("\n"));
  process.exitCode = 1;
} else if (controls.length) {
  console.log(`Design system: ${controls.length} ${staged ? "staged " : ""}source files checked.`);
}

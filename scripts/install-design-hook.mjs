// Explicit local setup. Git shares this hook across linked worktrees. Leave custom hooks alone.
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const git = (...args) => execFileSync("git", args, {encoding: "utf8"}).trim();
const hooks = resolve(git("rev-parse", "--git-path", "hooks"));
if (hooks !== resolve(git("rev-parse", "--git-common-dir"), "hooks"))
  throw new Error("Custom Git hooks directory. Add npm run check:ds -- --staged to the existing pre-commit hook.");
const target = resolve(hooks, "pre-commit");
const quote = str => "'" + str.replaceAll("'", "'\\''") + "'";
const checker = fileURLToPath(new URL("./check-design-system.ts", import.meta.url)).replaceAll("\\", "/");
const script = `#!/bin/sh
# CreativeField design system. Use the local version or the installed copy for older worktrees.
git diff --cached --quiet -- src && exit 0
if test -f scripts/check-design-system.ts && test -d node_modules/tsx; then
  exec node --import tsx scripts/check-design-system.ts --staged
fi
exec node --import ${quote(import.meta.resolve("tsx"))} ${quote(checker)} --staged
`;
if (!existsSync(target)) {
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, script, {flag: "wx", mode: 0o755});
} else if (readFileSync(target, "utf8") !== script) {
  throw new Error("Existing pre-commit hook preserved. Add npm run check:ds -- --staged to it.");
}
console.log("Design-system pre-commit hook ready.");

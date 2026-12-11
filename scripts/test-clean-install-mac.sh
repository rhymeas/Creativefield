#!/bin/bash
# Clean-machine install check for the Mac, the counterpart of scripts/test-clean-install.ps1: opens the .dmg,
# copies CreativeField.app into Applications as a user would, checks its signature, starts it, waits until the
# app answers on this computer, and writes one PASS or FAIL line with timings to <result folder>/clean-install.log
# (and to the console). Used after every release on GitHub's fresh Mac (.github/workflows/install-check.yml).
#
#   scripts/test-clean-install-mac.sh <CreativeField-*.dmg> <result folder> [limit seconds, default 300]
#
# A file fetched with the GitHub command line carries no download mark, so macOS's first-open warning for
# apps without a Developer ID does not appear here; real downloads show it once (see the release note).
set -u
DMG="${1:?the .dmg file}"; RESULT="${2:?the result folder}"; LIMIT="${3:-300}"
mkdir -p "$RESULT"; LOG="$RESULT/clean-install.log"
INSTALL="-"; START="-"
log() { line="$(date -u +%Y-%m-%dT%H:%M:%S) $*"; echo "$line"; echo "$line" >> "$LOG"; }
finish() { log "$1 $2 (install ${INSTALL}s, first answer ${START}s)"; [ "$1" = PASS ] && exit 0; exit 1; }

log "installer: $(basename "$DMG")"
began=$SECONDS
MOUNT="$(mktemp -d)/dmg"
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MOUNT" >/dev/null || finish FAIL "the .dmg could not be opened"
SOURCE="$(find "$MOUNT" -maxdepth 1 -name "*.app" | head -1)"
[ -n "$SOURCE" ] || { hdiutil detach "$MOUNT" -quiet; finish FAIL "no app inside the .dmg"; }
mkdir -p "$HOME/Applications"
APP="$HOME/Applications/$(basename "$SOURCE")"
rm -rf "$APP"; cp -R "$SOURCE" "$APP" || finish FAIL "copying the app out of the .dmg failed"
hdiutil detach "$MOUNT" -quiet
INSTALL=$((SECONDS - began))
log "installed: $APP"

# Apple Silicon runs no unsigned code: the app needs at least a valid ad-hoc signature.
if codesign --verify --deep --strict "$APP" 2>"$RESULT/codesign.txt"; then
  log "signature: valid ($(codesign -dv "$APP" 2>&1 | grep -E '^(Authority|Signature)=' | head -1 || echo ad-hoc))"
else
  finish FAIL "the app's signature is not valid: $(head -c 300 "$RESULT/codesign.txt")"
fi

began=$SECONDS
if ! open "$APP" 2>"$RESULT/open.txt"; then
  log "open refused ($(head -c 200 "$RESULT/open.txt")); starting the program directly"
  "$APP/Contents/MacOS/$(basename "$APP" .app)" >"$RESULT/app-output.txt" 2>&1 &
fi
answered=""
while [ -z "$answered" ] && [ $((SECONDS - began)) -lt "$LIMIT" ]; do
  for port in $(seq 8787 8797); do
    body="$(curl -s --max-time 3 "http://127.0.0.1:$port/api/v1/health" || true)"
    case "$body" in *'"status":"ready"'*) answered="http://127.0.0.1:$port ($body)"; break ;; esac
  done
  [ -n "$answered" ] || sleep 3
done
START=$((SECONDS - began))
[ -n "$answered" ] || finish FAIL "the app did not answer on 127.0.0.1:8787-8797 within $LIMIT s"
# CreativeField's own node packs ship inside the app; the engine install copies them into ComfyUI from here
# (server/engine/own-packs.ts). Every pack the engine manifest lists must be there.
PACKS="$(python3 - "$APP/Contents/Resources/app" <<'PY'
import json, os, sys
app = sys.argv[1]
packs = json.load(open(os.path.join(app, "engine", "engine-manifest.json"))).get("ownNodes", [])
absent = [p["name"] for p in packs if not os.path.isfile(os.path.join(app, p["path"], "__init__.py"))]
print(("ABSENT " + ", ".join(absent)) if absent else ("FEW %d" % len(packs)) if len(packs) < 7 else ("OK %d (%s)" % (len(packs), ", ".join(p["name"] for p in packs))))
PY
)"
case "$PACKS" in
  OK*) log "own node packs: ${PACKS#OK }" ;;
  ABSENT*) finish FAIL "own node packs missing from the app: ${PACKS#ABSENT }" ;;
  *) finish FAIL "the engine manifest lists too few own node packs (${PACKS:-unreadable})" ;;
esac
finish PASS "the app answers at $answered"

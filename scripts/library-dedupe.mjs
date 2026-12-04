// One-time library cleanup (2026-11-13): duplicate copies of the same file and tool working files
// leave the library and the content area. Nothing is deleted: copies get libraryHidden plus
// duplicateOf (the original's id), working files get intermediate. Reverse with --undo.
//
//   node scripts/library-dedupe.mjs            dry run: counts only
//   node scripts/library-dedupe.mjs --apply    write the flags
//   node scripts/library-dedupe.mjs --undo     remove the flags this script wrote
import pg from "pg";
import {readFileSync} from "node:fs";

const url = readFileSync(".comfyfield/app.env", "utf8").match(/^DATABASE_URL=(.*)$/m)[1].trim();
const client = new pg.Client({connectionString: url});
await client.connect();
const apply = process.argv.includes("--apply");
const undo = process.argv.includes("--undo");
const MARK = "library-dedupe-2026-11-13";
if (undo) {
  const restored = await client.query(`UPDATE assets SET metadata = metadata - 'libraryHidden' - 'duplicateOf' - 'intermediate' - 'cleanedBy' WHERE metadata->>'cleanedBy' = $1`, [MARK]);
  console.log(`restored ${restored.rowCount} assets`);
  await client.end();
  process.exit(0);
}
// Later copies of identical bytes in the same project and kind; the oldest stays visible.
const duplicates = (await client.query(`
  SELECT id, original FROM (
    SELECT id, first_value(id) OVER (PARTITION BY workspace_id, project_id, sha256, media_type ORDER BY created_at, id) AS original,
           row_number() OVER (PARTITION BY workspace_id, project_id, sha256, media_type ORDER BY created_at, id) AS position
    FROM assets WHERE sha256 IS NOT NULL AND metadata->>'libraryHidden' IS DISTINCT FROM 'true'
      AND metadata->>'editorDocumentBitmap' IS DISTINCT FROM 'true') ranked
  WHERE position > 1`)).rows;
// Working files the image editor sent to a model (named by the tool, never chosen by a person).
const working = (await client.query(`
  SELECT id FROM assets WHERE NOT (metadata ? 'intermediate') AND metadata->>'libraryHidden' IS DISTINCT FROM 'true'
    AND (name ~ '^(remove-source|remove-mask|select-source|modify-source)-[0-9]+\.png$')`)).rows;
console.log(`duplicate copies: ${duplicates.length}; tool working files: ${working.length}`);
if (apply) {
  for (const row of duplicates) await client.query(`UPDATE assets SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('libraryHidden', true, 'duplicateOf', $2::text, 'cleanedBy', $3::text) WHERE id = $1`, [row.id, row.original, MARK]);
  for (const row of working) await client.query(`UPDATE assets SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('intermediate', true, 'cleanedBy', $2::text) WHERE id = $1`, [row.id, MARK]);
  console.log("applied");
}
await client.end();

"""Hooks for dragging a clip onto another on the timeline, and for exports with a very long filter graph.

Both were first written straight into one installed editor, so a clean editor lacked them and the later hooks (edge
scroll, Alt-drag, timeline editing) had nothing to extend (GitHub issue 2). They go in before all of those.
"""

DRAG = '''/* CreativeField: rearranging by drag. The pointer, not the block, decides:
   - over another clip, plain drag: insert before it (left half) or after it (right half); the clips between the old
     and the new place close up and make room, so nothing overlaps and no gap is left (rippleMove);
   - over another clip with Alt held: swap the two clips (swapItems);
   - over its own clip or empty timeline: as before (free move with snapping, or Alt slips the picture).
   Returns {at: frame} or {swap: item} or null. */
function clipDropTarget(item, event, alt) {
  const lane = $("laneV").getBoundingClientRect();
  if (event.clientY < lane.top - 24 || event.clientY > lane.bottom + 24) return null;
  const frame = (event.clientX - lane.left) / state.zoom;
  const over = state.project.timeline.find((i) => i !== item && frame >= i.start && frame < itemEnd(i));
  if (!over || (frame >= item.start && frame < itemEnd(item))) return null;
  if (alt) return { swap: over };
  const at = frame < (over.start + itemEnd(over)) / 2 ? over.start : itemEnd(over);
  return at === item.start || at === itemEnd(item) ? null : { at };
}

function showClipDrop(drop) {
  document.querySelectorAll(".block.drop-hot").forEach((b) => b.classList.remove("drop-hot"));
  let mark = $("insertMark");
  if (!drop?.at && drop?.at !== 0) mark?.remove();
  if (drop?.swap) document.querySelector('.block[data-item="' + drop.swap.id + '"]')?.classList.add("drop-hot");
  else if (drop) {
    if (!mark) {
      mark = document.createElement("div");
      mark.id = "insertMark";
      mark.className = "insert-mark";
      $("laneV").append(mark);
    }
    mark.style.left = px(drop.at) + "px";
  }
}

// Take the item out (the clips after it close up), then open its length at `at` (the clips from there move on).
function rippleMove(item, at) {
  const length = itemLength(item);
  const from = item.start;
  for (const other of state.project.timeline) if (other !== item && other.start >= from) other.start -= length;
  if (at > from) at -= length;
  for (const other of state.project.timeline) if (other !== item && other.start >= at) other.start += length;
  item.start = at;
}

// The two clips trade places; the clips between them move by the difference in length, the rest stay.
function swapItems(a, b) {
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  const difference = itemLength(second) - itemLength(first);
  const start = first.start;
  const end = itemEnd(second);
  for (const other of state.project.timeline) {
    if (other !== first && other !== second && other.start >= itemEnd(first) && other.start < second.start) other.start += difference;
  }
  second.start = start;
  first.start = end - itemLength(first);
}

'''

HOOKS = [
    ("editor/editor.js", "drag onto a clip: what the drop will do",
     "    const points = snapPoints(item);\n    let changed = false;\n",
     "    const points = snapPoints(item);\n    let changed = false;\n"
     "    // CreativeField: what a body drag will do on release (see clipDropTarget): move freely, insert between two clips\n"
     "    // (the others close up and make room), or, with Alt over another clip, swap the two.\n"
     "    let drop = null;\n"),
    ("editor/editor.js", "drag onto a clip: shown while dragging",
     "      const rate = speedOf(item);\n      if (slipping) {\n        // The picture follows the pointer",
     "      const rate = speedOf(item);\n"
     "      if (!edge && changed) {  // CreativeField: drag onto a clip\n"
     "        drop = clipDropTarget(item, ev, slipping || ev.altKey);\n"
     "        showClipDrop(drop);\n"
     "        if (drop) {\n"
     "          // The block stays where it was until the drop; the marker or the outline shows what will happen.\n"
     "          item.start = origin.start; item.in = origin.in; item.out = origin.out;\n"
     "          live.style.left = px(item.start) + \"px\";\n"
     "          if (sound) sound.style.left = live.style.left;\n"
     "          return;\n        }\n      }\n"
     "      if (slipping) {\n        // The picture follows the pointer"),
    ("editor/editor.js", "drag onto a clip: the drop",
     "      window.removeEventListener(\"pointerup\", up);\n      if (changed) {\n        if (!slipping) settle(item);\n",
     "      window.removeEventListener(\"pointerup\", up);\n"
     "      showClipDrop(null);\n"
     "      if (changed && drop) {\n"
     "        if (drop.swap) swapItems(item, drop.swap);  // CreativeField: drag onto a clip, swap or insert\n"
     "        else rippleMove(item, drop.at);\n"
     "        save();\n        renderTimeline();\n        showFrame();\n        return;\n      }\n"
     "      if (changed) {\n        if (!slipping) settle(item);\n"),
    ("editor/editor.js", "drag onto a clip: helpers",
     "function splitAtPlayhead() {\n", DRAG + "function splitAtPlayhead() {\n"),
    # 54 clips made a command line past Windows' 32,767 characters (WinError 206).
    ("editor_api.py", "a long filter graph goes through a file",
     "    except ValueError as error:\n        raise web.HTTPBadRequest(text=str(error))\n    await run(args)\n    return web.json_response({\n",
     "    except ValueError as error:\n        raise web.HTTPBadRequest(text=str(error))\n"
     "    # CreativeField: a long timeline makes a command line past Windows' 32,767-character limit (WinError 206, seen with\n"
     "    # 54 clips). ffmpeg reads an option's value from a file with the \"-/option file\" form, so the filter graph goes\n"
     "    # into a file next to the export instead of onto the command line.\n"
     "    graph_file = None\n"
     "    if \"-filter_complex\" in args and len(subprocess.list2cmdline([str(a) for a in args])) > 24000:\n"
     "        at = args.index(\"-filter_complex\")\n"
     "        graph_file = target + \".filtergraph.txt\"\n"
     "        with open(graph_file, \"w\", encoding=\"utf-8\") as handle:\n"
     "            handle.write(str(args[at + 1]))\n"
     "        args = list(args[:at]) + [\"-/filter_complex\", graph_file] + list(args[at + 2:])\n"
     "    try:\n        await run(args)\n    finally:\n"
     "        if graph_file and os.path.exists(graph_file):\n            os.remove(graph_file)\n"
     "    return web.json_response({\n"),
]

# The lines as they stood in the editor these were first written into.
UPGRADES = {
    "drag onto a clip: shown while dragging": ["      if (!edge && changed) {\n"],
    "drag onto a clip: the drop": ["        if (drop.swap) swapItems(item, drop.swap);\n"],
}

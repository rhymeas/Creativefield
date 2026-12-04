"""CreativeField: the editor's picture and sound scores survive a worker restart (user 2026-12-03, fast Film Studio).

editor_api keeps four score tables in memory (CUT_SCORES, SOUND_SCORES, INSIDE_SCORES, FINE_SCORES). Their keys are
already exact (a clip's path and modification time, the frames of the cut), but a restarted worker started empty and
scored every cut again in the background: 66 s of CPU for Heist_v11, while the same worker was serving the film's
thumbnails and clips. Store keeps one table as a dict that also appends each new score to a JSON-lines file under
ComfyUI's output folder and reads it back on start. Only plain numbers, strings, lists and dicts are written; a
score that is not plain stays in memory only. The file is rewritten with the newest LIMIT rows when it grows past
twice that.
"""
import json
import os
import threading

LIMIT = 2000
FOLDER = "h3take_cache"


def _plain(value):
    """value as JSON can hold it (numpy numbers become Python ones), or raise TypeError."""
    if isinstance(value, (str, bool, int, float)) or value is None:
        return value
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if hasattr(value, "item"):
        return _plain(value.item())
    raise TypeError("not a plain value: %r" % type(value))


def _key(value):
    """A key read back from JSON: lists are tuples again, so it matches the key the editor builds."""
    return tuple(_key(v) for v in value) if isinstance(value, list) else value


def _folder():
    try:
        import folder_paths
        return os.path.join(folder_paths.get_output_directory(), FOLDER)
    except ImportError:
        return None


class Store(dict):
    """A score table kept in memory and in <output>/h3take_cache/scores-<name>.jsonl."""

    def __init__(self, name, folder=None):
        super().__init__()
        folder = folder or _folder()
        self.path = os.path.join(folder, "scores-%s.jsonl" % name) if folder else None
        self.lock = threading.Lock()
        self.rows = 0
        if self.path and os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as file:
                for line in file:
                    try:
                        key, value = json.loads(line)
                    except (ValueError, TypeError):
                        continue    # a line cut short by a crash
                    dict.__setitem__(self, _key(key), value)
                    self.rows += 1
            while len(self) > LIMIT:
                dict.pop(self, next(iter(self)))

    def __setitem__(self, key, value):
        dict.__setitem__(self, key, value)
        if not self.path:
            return
        try:
            line = json.dumps([_plain(key), _plain(value)])
        except (TypeError, ValueError):
            return
        with self.lock:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            if self.rows >= 2 * LIMIT:
                self._rewrite()
            with open(self.path, "a", encoding="utf-8") as file:
                file.write(line + "\n")
            self.rows += 1

    def _rewrite(self):
        rows = []
        for key, value in list(self.items())[-LIMIT:]:
            try:
                rows.append(json.dumps([_plain(key), _plain(value)]))
            except (TypeError, ValueError):
                continue
        part = self.path + ".part"
        with open(part, "w", encoding="utf-8") as file:
            file.write("".join(row + "\n" for row in rows))
        os.replace(part, self.path)
        self.rows = len(rows)

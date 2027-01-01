"""The first steps of apply.py: what makes the plain H3 Editor a page inside CreativeField.

The project from the address (?project=cf-<id>), every request under the app's own address (/h3-editor/<workspace>),
the canvas colours, the #ds theme (scripts/h3-editor-theme.css), the credit link and the embed and grade scripts
(scripts/h3-editor-embed.js, h3-editor-grade.js). Each function takes a file's text (LF) and returns the new text; it
changes nothing on disk. A second run gives the same text.
"""
import json
import os

SCRIPTS = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


class Mismatch(Exception):
    """The editor's text is not the pinned one, so nothing is written."""


def read_text(path):
    """A text file with LF line endings and no BOM, whatever the checkout or archive made of it."""
    with open(path, encoding="utf-8-sig", newline="") as handle:
        return handle.read().replace("\r\n", "\n").replace("\r", "\n")


# (name, upstream text, replacement, how often the upstream text stands in the pinned file)
START_OLD = '''async function start() {
  let remembered = null;
  try { remembered = localStorage.getItem("h3take.project"); } catch (_) {}
  const projects = await refreshProjects(remembered);
  if (!projects.length) await createProject("First scene");
  else await openProject(projects.includes(remembered) ? remembered : projects[0]);
  connect();
}
'''
START_NEW = '''async function start() {
  let remembered = null;
  try { remembered = localStorage.getItem("h3take.project"); } catch (_) {}
  // CreativeField passes its project as ?project=cf-<id>; create it once, then always reopen it.
  let wanted = null;
  try { wanted = new URLSearchParams(location.search).get("project"); } catch (_) {}
  if (wanted) remembered = wanted;
  const projects = await refreshProjects(remembered);
  if (!projects.length) await createProject(wanted || "First scene");
  else if (wanted && !projects.includes(wanted)) await createProject(wanted);
  else await openProject(projects.includes(remembered) ? remembered : projects[0]);
  connect();
}
'''
VIEW_OLD = 'const viewUrl = (file, subfolder) => "/view?type=output'
VIEW_NEW = ('const h3base = (() => { const match = location.pathname.match(/^\\/h3-editor\\/[0-9a-f-]{36}/i); return match ? match[0] : ""; })();\n'
            'const viewUrl = (file, subfolder) => h3base + "/view?type=output')

EDITOR_JS = [
    ("project from the address", START_OLD, START_NEW),
    ("media under the app's address", VIEW_OLD, VIEW_NEW),
    ("API under the app's address", 'fetch("/h3take/api" + path', 'fetch(h3base + "/h3take/api" + path'),
    ("socket under the app's address", 'location.host + "/ws?clientId="', 'location.host + h3base + "/ws?clientId="'),
    ("project download under the app's address", 'link.href = "/h3take/api/project/', 'link.href = h3base + "/h3take/api/project/'),
    ("project upload under the app's address", 'request.open("POST", "/h3take/api/projects/open?', 'request.open("POST", h3base + "/h3take/api/projects/open?'),
    ("wave colour", 'context.fillStyle = selected ? "#8fd6c8" : "#5fae9f";', 'context.fillStyle = selected ? "#8fd0ff" : "#3f83b2";'),
    ("empty canvas colour", "else { c.fillStyle = '#1b1e23'; c.fillRect(0, 0, w, h); }", "else { c.fillStyle = '#0f1113'; c.fillRect(0, 0, w, h); }"),
    ("title colour", "color: { type: 'color', default: '#ece8df' },", "color: { type: 'color', default: '#f7f7f8' },"),
    ("note ink", 'const NOTE_INK = "#ffb547";', 'const NOTE_INK = "#2fa8ff";'),
]


def editor_js(text):
    for name, old, new in EDITOR_JS:
        if new in text:
            continue
        if old not in text:
            raise Mismatch("editor/editor.js: the upstream text for '%s' does not match" % name)
        text = text.replace(old, new)
    return text


THEME = "CreativeField (#ds) theme for the embedded H3 Editor"


def brand_css():
    """The theme's brand colour and ink, from their one source (src/ds/brand.json)."""
    brand = json.loads(read_text(os.path.join(SCRIPTS, "..", "src", "ds", "brand.json")))
    rgb = ", ".join(str(int(brand["color"][at:at + 2], 16)) for at in (1, 3, 5))
    return ":root { --cf-brand-rgb: %s; --cf-brand-ink: %s; }\n" % (rgb, brand["ink"])


def editor_css(text):
    """The theme is the last block of editor.css; each run replaces it with the current one."""
    at = text.find(THEME)
    if at >= 0:
        text = text[:text.rindex("/*", 0, at)].rstrip()
    return text.rstrip() + "\n\n" + read_text(os.path.join(SCRIPTS, "h3-editor-theme.css")) + brand_css()


START, END = "<!-- CreativeField embed -->", "<!-- /CreativeField embed -->"
RELEASE = '<span class="release" title="The version of H3 Editor this is">H3 Editor __RELEASE__</span>'
CREDIT = ('<a class="release" href="https://github.com/igorls/comfyui-h3-editor" target="_blank" rel="noopener noreferrer" '
          'title="H3 Editor by Igor LS on GitHub">H3 Editor __RELEASE__</a>')


def index_html(text):
    if CREDIT not in text:
        if RELEASE not in text:
            raise Mismatch("editor/index.html: the release label does not match")
        text = text.replace(RELEASE, CREDIT)
    at = text.find(START)
    if at >= 0:
        stop = text.index(END, at) + len(END)
        text = text[:at] + text[stop:].lstrip("\n")
    if text.count("</body>") != 1:
        raise Mismatch("editor/index.html: the end of the page does not match")
    script = read_text(os.path.join(SCRIPTS, "h3-editor-embed.js")) + "\n" + read_text(os.path.join(SCRIPTS, "h3-editor-grade.js"))
    return text.replace("</body>", "%s<script>\n%s</script>%s\n</body>" % (START, script, END))


STEPS = {"editor/editor.js": editor_js, "editor/editor.css": editor_css, "editor/index.html": index_html}

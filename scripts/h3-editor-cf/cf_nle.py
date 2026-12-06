"""CreativeField: an editable export of the H3 Editor cut for DaVinci Resolve and Premiere Pro, as FCP 7 XML (xmeml 5).

V1 holds the timeline's clips with their in and out points and speed, V2 the rendered VFX clips (titles). A1 carries
each clip's own sound (when its file has one); the extra sounds (music, effects) get a stereo track per lane, with their level and fades.
With a V2 picture track (cf_v2), its clips go on video track 2 and their sound on audio track 2; the VFX clips move up
to video track 3, the same order the export lays them in. A V2 clip past the end of V1 is cut there, as in the export.
Grading is not part of FCP 7 XML: each clip's match and look LUTs are copied beside it and named in the clip's notes.
Pure functions; cf_api.export_nle gathers the files. GPL-3.0, like the editor.
"""
import math
import os
import urllib.parse
from xml.sax.saxutils import escape

FPS = 24


def _url(path):
    path = os.path.abspath(path).replace("\\", "/")
    if not path.startswith("/"):
        path = "/" + path
    return "file://localhost" + urllib.parse.quote(path, safe="/:")


def _rate():
    return "<rate><timebase>%d</timebase><ntsc>FALSE</ntsc></rate>" % FPS


class _Files:
    """Each media file is described once (with its length); later uses only point at it."""

    def __init__(self):
        self.ids, self.parts = {}, []

    def ref(self, path, frames, audio=True, video=True):
        """The full description the first time, the id after that (Premiere 2026 crashed on repeated descriptions)."""
        if path in self.ids:
            return '<file id="%s"/>' % self.ids[path]
        self.ids[path] = "file-%d" % (len(self.ids) + 1)
        media = ""
        if video:
            media += "<video><samplecharacteristics>%s<width>1920</width><height>1088</height></samplecharacteristics></video>" % _rate()
        if audio:
            media += "<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>"
        # A source timecode: Resolve matches clips to files by reel, timecode and file name, and left clip audio offline
        # without one.
        timecode = "<timecode>%s<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>" % _rate()
        return ('<file id="%s"><name>%s</name><pathurl>%s</pathurl>%s<duration>%d</duration>%s<media>%s</media></file>'
                % (self.ids[path], escape(os.path.basename(path)), escape(_url(path)), _rate(), frames, timecode, media))


def _speed_filter(speed):
    if abs(speed - 1) < 1e-6:
        return ""
    return ("<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effectcategory>motion</effectcategory>"
            "<effecttype>motion</effecttype><mediatype>video</mediatype>"
            "<parameter><parameterid>speed</parameterid><name>speed</name><value>%.2f</value></parameter>"
            "<parameter><parameterid>reverse</parameterid><name>reverse</name><value>FALSE</value></parameter>"
            "</effect></filter>" % (speed * 100))


def _level_filter(gain, fade_in=0.0, fade_out=0.0, frames=0):
    keys = ""
    if (fade_in or fade_out) and frames > 0:
        fi = max(0, min(frames, int(round(fade_in * FPS)))) if fade_in else 0
        fo = max(0, min(frames, int(round(fade_out * FPS)))) if fade_out else 0
        if fi + fo > frames:
            scale = frames / float(fi + fo)
            fi = int(round(fi * scale))
            fo = frames - fi
        points = []
        if fi > 0:
            points += [(0, 0.0), (fi, gain)]
        if fo > 0:
            fo_at = max(fi, frames - fo)
            if not points or fo_at > points[-1][0]:
                points.append((fo_at, gain))
            points.append((frames, 0.0))
        keys = "".join("<keyframe><when>%d</when><value>%.4f</value></keyframe>" % p for p in points)
    return ("<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory>"
            "<effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid>"
            "<name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>%.4f</value>%s</parameter>"
            "</effect></filter>" % (gain, keys))


def _pictures(files, rows, track, prefix, end=None):
    """A picture track's clipitems and their linked sound clipitems. Each row's sound goes on the audio track with the
    same number. end, when given, cuts a clip that runs past it (the V1 cut sets the length)."""
    video, audio, last = [], [], 0
    for c in rows:
        length = max(1, int(round((c["out"] - c["in"]) / c["speed"])))
        start, stop, out = c["start"], c["start"] + length, c["out"]
        if end is not None:
            if start >= end:
                continue
            if stop > end:
                stop, out = end, c["in"] + int(round((end - start) * c["speed"]))
        last = max(last, stop)
        ident = "%s-%d" % (prefix, len(video) + 1)
        links = '<link><linkclipref>%s</linkclipref><mediatype>video</mediatype><trackindex>%d</trackindex><clipindex>%d</clipindex></link>' % (ident, track, len(video) + 1)
        if c.get("has_audio"):
            links += ('<link><linkclipref>%s-a</linkclipref><mediatype>audio</mediatype><trackindex>%d</trackindex>'
                      '<clipindex>%d</clipindex><groupindex>1</groupindex></link>' % (ident, track, len(audio) + 1))
        note = "<comments><mastercomment1>%s</mastercomment1></comments>" % escape(c["note"]) if c.get("note") else ""
        video.append('<clipitem id="%s">' % ident + '<name>%s</name><enabled>TRUE</enabled><duration>%d</duration>%s<start>%d</start><end>%d</end>'
                     '<in>%d</in><out>%d</out>%s%s%s%s</clipitem>'
                     % (escape(c["name"]), c["frames"], _rate(), start, stop, c["in"], out,
                        files.ref(c["path"], c["frames"], audio=bool(c.get("has_audio"))), _speed_filter(c["speed"]), links, note))
        if c.get("has_audio"):
            # One stereo clip per picture clip, linked to it.
            audio.append('<clipitem id="%s-a">' % ident + '<name>%s</name><enabled>TRUE</enabled><duration>%d</duration>%s<start>%d</start>'
                         '<end>%d</end><in>%d</in><out>%d</out>%s<sourcetrack><mediatype>audio</mediatype>'
                         '<trackindex>1</trackindex></sourcetrack>%s%s</clipitem>'
                         % (escape(c["name"]), c["frames"], _rate(), start, stop, c["in"], out,
                            files.ref(c["path"], c["frames"]), _speed_filter(c["speed"]), links))
    return video, audio, last


def build(project, title, clips, sounds, effects, v2=None):
    """FCP 7 XML text.

    clips:   [{"name", "path", "frames" (file length), "start", "in", "out", "speed", "has_audio", "note"}] in timeline order
    sounds:  [{"name", "path", "frames" (file length), "start", "offset", "length", "gain", "lane", "fade_in", "fade_out"}]
    effects: [{"name", "path", "frames", "start", "length"}]
    v2:      rows shaped like clips, for the V2 picture track (cf_v2.nle_rows); none keeps the file as it was
    """
    files = _Files()
    v1, a1, end = _pictures(files, clips, 1, "clip")
    v2, a2 = _pictures(files, v2 or [], 2, "v2", end)[:2]
    vfx = []
    for n, e in enumerate(effects):
        vfx.append('<clipitem id="vfx-%d"><name>%s</name><enabled>TRUE</enabled><duration>%d</duration>%s<start>%d</start><end>%d</end>'
                  '<in>0</in><out>%d</out>%s</clipitem>'
                  % (n + 1, escape(e["name"]), e["frames"], _rate(), e["start"], e["start"] + e["length"], e["length"],
                     files.ref(e["path"], e["frames"], audio=False)))
    # The editor lets sounds overlap on one lane; an NLE track cannot hold that (Resolve trimmed and dropped them),
    # so each lane is spread over as many tracks as its overlaps need.
    packed = []     # [(lane, [end of last sound], [clipitems])]
    for n, s in enumerate(sorted(sounds, key=lambda s: (s["lane"], s["start"]))):
        first = int(round(s["offset"] * FPS))
        item = ('<clipitem id="sound-%d"><name>%s</name><enabled>TRUE</enabled><duration>%d</duration>%s<start>%d</start><end>%d</end>'
                '<in>%d</in><out>%d</out>%s<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>%s</clipitem>'
                % (n + 1, escape(s["name"]), s["frames"], _rate(), s["start"], s["start"] + s["length"], first, first + s["length"],
                   files.ref(s["path"], s["frames"], video=False), _level_filter(s["gain"], s.get("fade_in", 0), s.get("fade_out", 0), s["length"])))
        room = next((row for row in packed if row[0] == s["lane"] and row[1][0] <= s["start"]), None)
        if room is None:
            room = (s["lane"], [0], [])
            packed.append(room)
        room[1][0] = s["start"] + s["length"]
        room[2].append(item)
    track = lambda items: "<track>%s</track>" % "".join(items)
    audio_tracks = track(a1) + (track(a2) if a2 else "") + "".join(track(row[2]) for row in packed)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence id="sequence-1">'
            "<name>%s</name><duration>%d</duration>%s<timecode>%s<string>00:00:00:00</string><frame>0</frame>"
            "<displayformat>NDF</displayformat></timecode><media><video><format><samplecharacteristics>%s<width>1920</width>"
            "<height>1088</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format>%s%s</video>"
            "<audio><numOutputChannels>2</numOutputChannels>%s</audio></media></sequence></xmeml>\n"
            % (escape(title), end, _rate(), _rate(), _rate(), track(v1), "".join(track(t) for t in (v2, vfx) if t), audio_tracks))

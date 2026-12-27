"""A computer without the film models, and a render ComfyUI refuses, in plain words (2026-12-26).

On a fresh install the editor's Render showed ComfyUI's own answer with JSON and file names. The words here are the
ones the app's Film Studio page offers Install for (src/film-studio/FilmModels.tsx asks the editor the same question:
is a checkpoint profile available and are the text encoder and VAEs there).
"""
import logging

NOT_THERE = "The film model is not on this computer yet."
FILE_GONE = "A file this render needs is missing in ComfyUI. The ComfyUI log names it."
REFUSED = "ComfyUI could not start this render. The ComfyUI log says why."


def require_film_models(files, available, profile_status, encoder_status):
    """Stops a render whose files are not there while the editor has nothing it can film with. files are the graph's
    own; available, profile_status and encoder_status as in project.py (available None: not checked). A chosen
    checkpoint that is missing while the film models are there is left to ComfyUI: Install would not bring it."""
    if available is None or all(file in available for file in files):
        return
    if not any(row["available"] for row in profile_status(available)) or encoder_status(available)["missing"]:
        raise ValueError(NOT_THERE)


def plain_refusal(message):
    """ComfyUI's refusal of a graph as one sentence; its own words go to the log."""
    logging.warning("H3 Editor: ComfyUI refused a render: %s", message)
    return FILE_GONE if "value not in list" in str(message).lower() else REFUSED

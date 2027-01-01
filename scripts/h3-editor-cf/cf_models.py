"""A computer without the film models, and a render ComfyUI refuses, in plain words (2026-12-26).

On a fresh install the editor's Render showed ComfyUI's own answer with JSON and file names. The words here are the
ones the app's Film Studio page offers Install for (src/film-studio/FilmModels.tsx asks the editor the same question:
is a checkpoint profile available and are the text encoder and VAEs there).
"""
import logging

NOT_THERE = "The film model is not on this computer yet."
NO_REFERENCE_MODEL = ("This clip needs one more film model file that is not on this computer yet: the reference model "
                      "(ref2va). Clips with a start picture or references need it.")
FILE_GONE = "A file this render needs is missing in ComfyUI. The ComfyUI log names it."
REFUSED = "ComfyUI could not start this render. The ComfyUI log says why."


def _takes_a_prompt(row):
    """Whether a profile_status row has its prompt-only (fl2va) model and the LoRA it always samples with."""
    return bool(row.get("unet_text")) and row.get("lora") not in row.get("missing", ())


def prompt_only_profile(available, profile_status):
    """The profile a clip with only a prompt renders on when no profile is complete: the first with its fl2va.
    The editor itself counts a profile by its ref2va, which such a clip does not load (GitHub issue 2). None when
    nothing is known or a profile is complete, so the editor picks as before."""
    if available is None:
        return None
    rows = profile_status(available)
    if any(row["available"] for row in rows):
        return None
    return next((row["id"] for row in rows if _takes_a_prompt(row)), None)


def require_film_models(files, available, profile_status, encoder_status):
    """Stops a render whose files are not there while the editor has nothing it can film with. files are the graph's
    own; available, profile_status and encoder_status as in project.py (available None: not checked). A chosen
    checkpoint that is missing while the film models are there is left to ComfyUI: Install would not bring it."""
    if available is None or all(file in available for file in files):
        return
    rows = profile_status(available)
    if encoder_status(available)["missing"]:
        raise ValueError(NOT_THERE)
    if not any(row["available"] for row in rows):
        raise ValueError(NO_REFERENCE_MODEL if any(map(_takes_a_prompt, rows)) else NOT_THERE)


def plain_refusal(message):
    """ComfyUI's refusal of a graph as one sentence; its own words go to the log."""
    logging.warning("H3 Editor: ComfyUI refused a render: %s", message)
    return FILE_GONE if "value not in list" in str(message).lower() else REFUSED

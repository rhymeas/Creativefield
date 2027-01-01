"""Checks for the plain words of a computer without the film models. Run: python scripts/h3-editor-cf/test_cf_models.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_models  # noqa: E402

FILES = ("unet.gguf", "clip.safetensors", "vae.safetensors", "audio.safetensors")


def check(available, profile=False, encoders=()):
    try:
        cf_models.require_film_models(FILES, available, lambda _: [{"available": profile}], lambda _: {"missing": list(encoders)})
    except ValueError as error:
        return str(error)
    return None


def test_a_render_without_the_film_models_says_one_plain_sentence():
    assert check([]) == cf_models.NOT_THERE
    assert check(["unet.gguf"], profile=True, encoders=["no video vae"]) == cf_models.NOT_THERE
    assert ".safetensors" not in cf_models.NOT_THERE and "{" not in cf_models.NOT_THERE and "above" not in cf_models.NOT_THERE


def test_a_render_that_can_run_is_left_alone():
    assert check(list(FILES)) is None
    assert check(None) is None                                     # nothing known about the worker
    assert check(["other"], profile=True) is None                  # film models there, a chosen file is not: ComfyUI says


def row(name, text=None, lora=None, missing=("ref2va",), available=False):
    return {"id": name, "unet_text": text, "lora": lora, "missing": list(missing), "available": available}


def test_a_prompt_alone_takes_the_family_whose_fl2va_is_there():
    rows = [row("hyperflow"), row("turbo", "fl2va", "turbo_lora", ("ref2va", "turbo_lora")), row("h3", "fl2va")]
    assert cf_models.prompt_only_profile(["fl2va"], lambda _: rows) == "h3"
    assert cf_models.prompt_only_profile(None, lambda _: rows) is None
    assert cf_models.prompt_only_profile(["x"], lambda _: rows + [row("eros", available=True, missing=())]) is None
    assert cf_models.prompt_only_profile(["x"], lambda _: [row("hyperflow")]) is None


def test_with_only_fl2va_a_clip_with_references_is_told_which_model_it_needs():
    def refusal(encoders):
        try:
            cf_models.require_film_models(FILES, list(FILES[1:]), lambda _: [row("h3", "fl2va")], lambda _: {"missing": encoders})
        except ValueError as error:
            return str(error)
    assert refusal([]) == cf_models.NO_REFERENCE_MODEL
    assert "ref2va" in cf_models.NO_REFERENCE_MODEL and "start picture" in cf_models.NO_REFERENCE_MODEL
    assert refusal(["no video vae"]) == cf_models.NOT_THERE


def test_a_refusal_is_one_sentence_without_file_names():
    raw = "Prompt outputs failed validation. VAELoader: Value not in list vae_name: 'x.safetensors' not in ['y']"
    assert cf_models.plain_refusal(raw) == cf_models.FILE_GONE
    assert cf_models.plain_refusal("Prompt has no outputs") == cf_models.REFUSED


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("ok cf_models")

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


def test_a_refusal_is_one_sentence_without_file_names():
    raw = "Prompt outputs failed validation. VAELoader: Value not in list vae_name: 'x.safetensors' not in ['y']"
    assert cf_models.plain_refusal(raw) == cf_models.FILE_GONE
    assert cf_models.plain_refusal("Prompt has no outputs") == cf_models.REFUSED


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("ok cf_models")

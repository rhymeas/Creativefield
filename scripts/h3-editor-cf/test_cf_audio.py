"""cf_audio: the Film Studio cleans each clip's H3 sound like the app, and notches a steady whine. Run: python test_cf_audio.py
test/h3-audio-whine.test.ts checks server/audio-whine.ts on the same synthetic sound and expects the same notch."""
import unittest

import numpy as np

import cf_audio

CFG = cf_audio.config()


def sound(whine_hz=None, seconds=3.0):
    """Music-like sound (a moving 300-900 Hz voice and soft noise) with an optional steady whine 34 dB below the voice."""
    sr = CFG["whine"]["sample_rate"]
    t = np.arange(int(sr * seconds)) / sr
    voice = 0.5 * np.sin(2 * np.pi * (300 + 600 * (t % 1.0)) * t)
    noise = 0.01 * np.random.default_rng(7).standard_normal(len(t))
    tone = 0.01 * np.sin(2 * np.pi * whine_hz * t) if whine_hz else 0
    return (voice + noise + tone).astype(np.float32)


class Whine(unittest.TestCase):
    def test_finds_a_13khz_whine(self):
        notches = cf_audio.find_whines(sound(13000), CFG)
        self.assertEqual(len(notches), 1)
        self.assertLess(abs(notches[0][0] - 13000), 25)  # two FFT bins (11.7 Hz each)
        self.assertEqual(notches[0][1], 217)

    def test_clean_sound_gets_no_notch(self):
        self.assertEqual(cf_audio.find_whines(sound(), CFG), [])

    def test_tones_outside_the_band_are_left_to_the_lowpass(self):
        self.assertEqual(cf_audio.find_whines(sound(15700), CFG), [])

    def test_chain_is_the_app_cleanup_plus_notches(self):
        self.assertEqual(cf_audio.chain([], CFG), ",".join(CFG["cleanup"]))
        self.assertTrue(cf_audio.chain([(13000, 217)], CFG).endswith(",bandreject=f=13000:width_type=h:w=217" * 2))  # cascaded twice
        self.assertNotIn("loudnorm", cf_audio.chain([], CFG))  # a film export mixes its own levels

    def test_missing_file_adds_nothing(self):
        self.assertEqual(cf_audio.clean("no-such-clip.mp4"), "")

    def test_imported_footage_keeps_its_sound(self):
        self.assertEqual(cf_audio.clean(__file__, {"kind": "footage"}), "")


if __name__ == "__main__":
    unittest.main()

"""Property-based tests for cf_audio whine detection and filter chaining (BUG-7.7, 7.8)."""
import math
import numpy as np
import cf_audio
from _prop import floats, given, ints, lists


CFG = {
    "cleanup": ["highpass=f=80", "lowpass=f=15000", "afftdn=nf=-25", "loudnorm=I=-16:TP=-1.5:LRA=11"],
    "whine": {
        "sample_rate": 48000,
        "window": 4096,
        "hop": 2048,
        "from_hz": 2000,
        "below_hz": 16000,
        "neighbour_hz": 300,
        "prominence_db": 18,
        "steady_share": 0.45,
        "quiet_percentile": 20,
        "width_share": 0.018,
        "min_width_hz": 60,
        "max_notches": 6,
        "notch_passes": 2,
    },
}


def _gen_tone_signal(freqs_hz, dur_s=3.0, amp=0.1, noise_std=0.005):
    sr = CFG["whine"]["sample_rate"]
    t = np.arange(int(sr * dur_s), dtype=np.float32) / sr
    rng = np.random.default_rng(12345)
    sig = rng.normal(0.0, noise_std, size=t.shape).astype(np.float32)
    for f in freqs_hz:
        sig += (amp * np.sin(2.0 * math.pi * f * t)).astype(np.float32)
    return sig


@given(ints(100, 12000))
def test_prop_short_and_silent_audio_no_whines(n_samples):
    """Short (< 4*window) and pure-zero signals never emit false-positive whine notches."""
    n_samples = min(n_samples, 4096 * 3 + 500)
    assert cf_audio.find_whines(np.zeros(n_samples, dtype=np.float32), CFG) == []


@given(lists(ints(2500, 14500), min_len=1, max_len=3), floats(0.05, 0.5))
def test_prop_whine_recovery_scale_invariant_and_bounded_bug_7_7(tone_freqs, scale):
    """BUG-7.7: narrow steady tones in [from_hz, below_hz) are detected, well-separated, and scale-invariant."""
    # Ensure planted tones are far enough apart so notch suppression does not intentionally merge them
    distinct = []
    for f in sorted(tone_freqs):
        if not distinct or f - distinct[-1] > 600:
            distinct.append(f)
    sig = _gen_tone_signal(distinct, dur_s=2.5, amp=0.08)
    n1 = cf_audio.find_whines(sig, CFG)
    n2 = cf_audio.find_whines(sig * scale, CFG)
    assert n1 == n2
    assert 1 <= len(n1) <= CFG["whine"]["max_notches"]
    for hz, wd in n1:
        assert CFG["whine"]["from_hz"] <= hz < CFG["whine"]["below_hz"]
        assert wd >= CFG["whine"]["min_width_hz"]
    # Every planted tone has a notch within 1 FFT bin spacing (~24 Hz)
    for target in distinct:
        assert any(abs(hz - target) <= 30 for hz, _ in n1)


def test_prop_chain_cascades_notch_passes_and_config_cached():
    """Notches cascade by notch_passes; config() hits mtime cache on repeated calls."""
    ch = cf_audio.chain([(11000, 198), (13200, 238)], CFG)
    assert ch.count("bandreject=") == 4
    c1 = cf_audio.config()
    c2 = cf_audio.config()
    if c1 is not None:
        assert c1 is c2

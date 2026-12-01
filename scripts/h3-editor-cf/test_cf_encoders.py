"""cf_encoders: the Film Studio's clips use the app's H3 encoder preference."""
import json
import os
import tempfile
import unittest

import cf_encoders

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, "..", "..", "native-workflows", "h3-text-encoders.json")


class EncoderOrder(unittest.TestCase):
    def test_reads_the_app_list(self):
        self.assertEqual(cf_encoders.order(SOURCE), json.load(open(SOURCE, encoding="utf-8"))["order"])
        self.assertEqual(cf_encoders.order(SOURCE)[0], "qwen3vl_32b_minimax_h3_int4hybrid_convrot.safetensors")

    def test_missing_or_broken_list_keeps_the_editor_order(self):
        self.assertEqual(cf_encoders.order(os.path.join(HERE, "no-such-file.json")), cf_encoders.FALLBACK)
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            f.write("{not json")
        self.assertEqual(cf_encoders.order(f.name), cf_encoders.FALLBACK)
        os.unlink(f.name)


if __name__ == "__main__":
    unittest.main()

import unittest

from select_route import quality, select, temperature

S = lambda *v: dict(zip(("plausible", "character", "payoff", "original", "legible", "efficient"), v))
ROUTES = [{"id": "R1", "scores": S(4, 4, 4, 3, 5, 5)},
          {"id": "R2", "scores": S(4, 3, 3, 3, 4, 3)},
          {"id": "R3", "scores": S(3, 5, 5, 4, 3, 5)}]


class SelectTest(unittest.TestCase):
    def test_weights_match_the_methodology(self):
        self.assertAlmostEqual(quality(ROUTES[0]), 4.05)
        self.assertAlmostEqual(temperature(40), 1.29)

    def test_zero_variation_takes_the_best(self):
        self.assertEqual(select(ROUTES, 1, "B04", 1, 0)["chosen"], "R3")

    def test_same_seed_same_choice_and_reroll_can_change_it(self):
        a = select(ROUTES, 7, "B04", 1)["chosen"]
        self.assertEqual(a, select(ROUTES, 7, "B04", 1)["chosen"])
        picks = {select(ROUTES, 7, "B04", rev, 100)["chosen"] for rev in range(40)}
        self.assertGreater(len(picks), 1)

    def test_rejected_routes_never_win(self):
        routes = [dict(ROUTES[2], reject="breaks locked fact"), ROUTES[1]]
        for rev in range(30):
            self.assertEqual(select(routes, 3, "B04", rev, 100)["chosen"], "R2")

    def test_no_passing_route_is_blocked(self):
        self.assertTrue(select([dict(ROUTES[0], reject="x")], 1, "B", 1)["blocked"])


if __name__ == "__main__":
    unittest.main()

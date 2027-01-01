import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import places


class Places(unittest.TestCase):
    def test_one_row_per_place_that_can_be_reached(self):
        at = {"lat": 11.02, "lon": 76.97}
        rows = places.tidy(
            [
                {**at, "tags": {"amenity": "college", "name": "PSG College", "phone": "0422 257 2177"}},
                {
                    "center": at,
                    "tags": {
                        "amenity": "college",
                        "name": "PSG College",
                        "phone": "+91 422 2572177",
                        "website": "http://www.psg.example",
                    },
                },
                {**at, "tags": {"amenity": "hospital", "name": "No Contact"}},
                {
                    **at,
                    "tags": {
                        "office": "it",
                        "name": "Kovai Soft",
                        "email": "HR@kovai.example",
                        "website": "javascript:alert(1)",
                    },
                },
                {
                    "lat": 10.1,
                    "lon": 78.9,
                    "tags": {
                        "amenity": "school",
                        "name": "Far School",
                        "website": "far.example",
                        "addr:district": "Pudukkottai",
                    },
                },
            ]
        )
        self.assertEqual(
            [r[:6] for r in rows],
            [
                ["PSG College", "College", "Coimbatore", "+91 42225 72177", "https://www.psg.example", ""],
                ["Far School", "School", "Pudukkottai", "", "https://far.example", ""],
                ["Kovai Soft", "Office", "Coimbatore", "", "", "hr@kovai.example"],
            ],
        )


if __name__ == "__main__":
    unittest.main()

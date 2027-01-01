import sys
import unittest
from datetime import date, datetime, UTC
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import event_news as n

NOW = datetime(2026, 12, 25, tzinfo=UTC)


def item(title, day=20):
    return {
        "title": title,
        "date": datetime(2026, 12, day, tzinfo=UTC),
        "source": "X",
        "url": "https://example.com",
    }


class EventNews(unittest.TestCase):
    def test_dates(self):
        p = date(2026, 12, 20)
        for title, want in {
            "Summit in Kochi on January 8-9": ("2027-01-08", "2027-01-09"),
            "Summit on February 5-6, 2027": ("2027-02-05", "2027-02-06"),
            "Expo 20–22 August 2027 at KTPO": ("2027-08-20", "2027-08-22"),
            "Convention on December 26 and 27": ("2026-12-26", "2026-12-27"),
            "Meet on 28th January": ("2027-01-28", "2027-01-28"),
        }.items():
            self.assertEqual(tuple(d.isoformat() for d in n.when(title, p)), want, title)
        self.assertIsNone(n.when("Expo held on December 9 and 10", p))
        self.assertIsNone(n.when("Expo on February 31", p))

    def test_keeps_only_coming_events_in_the_region(self):
        self.assertEqual(
            n.read(item("Institute to host GenAI Summit in Chennai on January 8-9"), NOW)["city"], "Chennai"
        )
        for title in (
            "Print Expo 2026 concludes in Chennai",
            "Summit to be held in Mumbai on January 8",
            "Chennai to host new metro line",
            "Kochi to host conclave on December 21",
            "PRCI to host conclave in Bengaluru on Friday",
        ):
            self.assertIsNone(n.read(item(title), NOW), title)

    def test_leaves_out_events_already_listed_and_repeats(self):
        listed = [{"name": "Techspectations 2027"}]
        feed = "".join(
            f"<item><title>{t} - X</title><link>https://example.com/{i}</link><source>X</source>"
            "<pubDate>Sun, 20 Dec 2026 00:00:00 GMT</pubDate></item>"
            for i, t in enumerate(
                [
                    "Techspectations summit set to take place in Kochi on Jan 29",
                    "Rubber Growers Expo to be held in Kochi on Jan 12",
                    "Kochi to host Rubber Growers Expo",
                ]
            )
        )
        found, failed = n.find(listed, NOW, fetch=lambda url: f"<rss><channel>{feed}</channel></rss>".encode(), pause=0)
        self.assertEqual(([f["start"] for f in found], failed), (["2027-01-12"], 0))

    def test_searches_for_organisers_already_listed(self):
        listed = [{"name": x, "organiser": f"{x} Fairs, with others"} for x in "ABCDE"] + [
            {"name": "F", "organiser": None}
        ]
        first, later = (n.organisers(listed, NOW.replace(hour=h)) for h in (0, 1))
        self.assertEqual((len(first), len(set(first + later))), (4, 5))
        self.assertTrue(first[0].endswith("fair)") and ' Fairs"' in first[0])

    def test_failed_search_is_counted(self):
        def broken(url):
            raise OSError

        self.assertEqual(n.find([], NOW, fetch=broken, pause=0), ([], len(n.SEARCHES)))


if __name__ == "__main__":
    unittest.main()

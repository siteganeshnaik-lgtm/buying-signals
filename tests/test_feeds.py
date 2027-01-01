import io
import json
import sys
import tempfile
import tomllib
import unittest
import zipfile
from datetime import datetime, UTC
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import feeds
import founded

CFG = tomllib.loads((Path(__file__).parent.parent / "config.toml").read_text(encoding="utf-8"))
NOW = datetime(2027, 1, 1, 12, 7, tzinfo=UTC)


def rss(*items):
    row = "<item><title>{}</title><link>{}</link><description>{}</description><pubDate>Fri, 01 Jan 2027 08:00:00 +0530</pubDate></item>"
    return ("<rss><channel>" + "".join(row.format(*i) for i in items) + "</channel></rss>").encode()


def gkg(*rows):
    lines = []
    for title, url, spots in rows:
        f = [""] * 27
        f[1], f[3], f[4], f[10] = "20270101114500", "news.example", url, spots
        f[26] = f"<PAGE_TITLE>{title}</PAGE_TITLE>"
        lines.append("\t".join(f))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("a.csv", "\n".join(lines))
    return out.getvalue()


CHENNAI = "4#Chennai, Tamil Nadu, India#IN#IN25#1#13#80#1#9"


class Tests(unittest.TestCase):
    def one(self, title, text=""):
        item = {"title": title, "text": text, "url": "https://x.example", "date": NOW, "source": "X"}
        return feeds.match(item, CFG, NOW)

    def test_match(self):
        row = self.one("Acme Health opens 200-bed hospital in Chennai")
        self.assertEqual((row["signal"], row["company"], row["places"]), ("New hospital", "Acme Health", ["Chennai"]))
        # The city may stand only in the summary, but another city in the headline wins over it.
        self.assertEqual(self.one("Zoomedo raises ₹30 crore", "The Bengaluru-based firm")["places"], ["Bengaluru"])
        self.assertIsNone(self.one("Zoomedo opens new office in Pune", "The Bengaluru-based firm"))
        for title in (
            "Zoomedo raises ₹30 crore",  # where?
            "Tamil Nadu secures ₹106 crore support in Chennai",  # a state is no company
            "Acme opens applications for a contest in Chennai",  # no office
        ):
            self.assertIsNone(self.one(title), title)

    def test_feeds(self):
        cfg = {k: v for k, v in CFG.items() if k != "gdelt"} | {
            "feed": [{"name": "Good", "url": "https://good"}, {"name": "Bad", "url": "https://bad"}]
        }
        alert = (
            '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>&lt;b&gt;Acme&lt;/b&gt; opens new office in Kochi</title>'
            '<link href="https://www.google.com/url?rct=j&amp;url=https://www.paper.example/a&amp;ct=ga"/>'
            "<published>2027-01-01T05:00:00Z</published><content>x</content></entry></feed>"
        )

        def fetch(url):
            if "bad" in url:
                raise OSError
            return alert.encode() if "google" in url else rss(("Beta opens new office in Chennai", "http://a", ""))

        with tempfile.TemporaryDirectory() as folder:
            file = f"{folder}/g.json"
            rows, worked, errors, given = feeds.find(cfg, NOW, fetch, ["https://www.google.com/alerts/feeds/1/2"], file)
            self.assertEqual([r["company"] for r in json.loads(Path(file).read_text())["rows"]], ["Beta"])
        self.assertEqual([r["company"] for r in rows], ["Beta", "Acme"])
        self.assertEqual((rows[1]["url"], rows[1]["source"]), ("https://www.paper.example/a", "paper.example"))
        self.assertEqual((worked, errors), (2, ["Bad: OSError"]))
        self.assertEqual(given["Good"], {"read": 1, "used": 1, "failed": 0})

    def test_gdelt(self):
        asked = []

        def fetch(url):
            asked.append(url)
            if not url.endswith("20270101114500.gkg.csv.zip"):
                raise OSError
            pakistan = "4#Hyderabad, Sindh, Pakistan#PK#PK05#1#2#3#1#9;4#Karachi, Sindh, Pakistan#PK#PK05#1#2#3#1#9"
            return gkg(
                ("Acme opens new office , hires 200", "https://a", CHENNAI),
                ("Beta opens new office", "https://b", pakistan + ";" + CHENNAI),
            )

        with tempfile.TemporaryDirectory() as folder:
            file = f"{folder}/g.json"
            rows, read, bad = feeds.gdelt(CFG, NOW, fetch, kept := feeds.Kept(file))
            kept.save(NOW, rows)
            self.assertEqual(
                [(r["title"], r["places"]) for r in rows], [("Acme opens new office, hires 200", ["Chennai"])]
            )
            self.assertEqual((read, bad, len(asked)), (1, None, 4 * CFG["gdelt"]["hours"]))
            # The next update reads nothing twice and still knows the lead.
            asked.clear()
            kept = feeds.Kept(file)
            rows, *_ = feeds.gdelt(CFG, NOW, fetch, kept)
            self.assertEqual((len(kept.save(NOW, rows)), asked), (1, []))
            self.assertEqual(json.loads(Path(file).read_text())["until"], "20270101114500")

    def test_founded(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "f.json"
            known = [
                ["Soon", "2002-02-28", "Bengaluru", "Karnataka"],
                ["Later", "2002-08-28", "Chennai", "Tamil Nadu"],
                ["Uneven", "2001-02-28", "Chennai", "Tamil Nadu"],
                ["Year", "1977", "Kochi", "Kerala"],
                ["Leap", "1952-02-29", "Mysore", "Karnataka"],
            ]
            file.write_text(json.dumps({"companies": known}))
            rows = founded.rows(CFG, NOW, file)
            self.assertEqual(
                [r["title"] for r in rows],
                ["Soon turns 25 on 28 February 2027", "Year turns 50 in 2027", "Leap turns 75 on 28 February 2027"],
            )
            self.assertEqual(founded.rows(CFG, NOW, Path(folder) / "none.json"), [])


if __name__ == "__main__":
    unittest.main()

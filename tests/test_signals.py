import csv
import json
import sys
import tempfile
import tomllib
import unittest
from datetime import datetime, timedelta, UTC
from email.utils import format_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import signals as s

NOW = datetime.now(UTC)
CFG = tomllib.loads((ROOT / "config.toml").read_text(encoding="utf-8"))


def fake(url):
    if "GCC" in url:
        raise OSError("down")
    rows = [
        ("Chennai startup Acme raises $2M", 1),
        ("Acme Payments raises $2M", 1),
        ("Farco raises $5M in Jaipur", 1),
        ("Acme share price raises eyebrows", 1),
        ("Oldco raises $9M", 30),
        ("=HYPERLINK raises $1M in Chennai", 12),
    ]
    return (
        "<rss><channel>"
        + "".join(
            f"<item><title>{t} - ET</title><link>https://example.com/{n}</link>"
            f"<pubDate>{format_datetime(NOW - timedelta(days=d))}</pubDate><source>ET</source></item>"
            for n, (t, d) in enumerate(rows)
        )
        + "</channel></rss>"
    ).encode()


class T(unittest.TestCase):
    def test_broken_characters_in_a_headline(self):
        self.assertEqual(s.strip_tags("Invest Over â‚¹820 Crore â€“ CafÃ©"), "Invest Over ₹820 Crore – Café")
        for fine in ("₹820 Crore – Café", "Âge d'or", "Pâtisserie São Paulo"):
            self.assertEqual(s.strip_tags(fine), fine)

    def test_company(self):
        for title, name in {
            "Healthcare Startup Zoomedo Raises $350,000": "Zoomedo",
            "Jaipur healthtech Zoomedo raises $1M": "Zoomedo",
            "Hyderabad’s Bharat Biotech appoints a CEO": "Bharat Biotech",
            "MCIA looking to hire Registrar": "MCIA",
            "TVS Motor backed Norton Motorcycles appoints X as CEO": "Norton Motorcycles",
            "After 1 lakh chargers in 18 months, Dynolt raises $5M": "Dynolt",
            "Arthro Biotech, a UoH Alumni Start-up, Secures ₹24 Crore": "Arthro Biotech",
            "Table Space has been Certified as a Great Place To Work": "Table Space",
            "Ultraviolette picks Hosur for new factory, plans 5 lakh capacity": "Ultraviolette",
            "Ethika Insurance Broking is Great Place To Work® Certified™": "Ethika Insurance Broking",
            "WeWork leases 3.14 lakh sq ft office space in Hyderabad to Amgen Technology; eyes ₹464 cr rent": "Amgen Technology",
            "Gopalan Workspace leases 3 lakh sq ft to Hitachi Energy, Arrow Electronics and five other firms": "Hitachi Energy",
            "Scaler leases 10.47 lakh sq ft in Wipro campus in Bengaluru for 30 years to set up university": "Scaler",
            "AdOnMo to merge into Tiger Global-backed Mygate": "AdOnMo",
            "India's Black Box CEO Plans to Add 1,000 Employees": "Black Box",
            "Movements. Fernandez Hospital names Neena Chakraborty as CHRO": "Fernandez Hospital",
            "Spactech start-up Pixxel to set up its factory in Karnataka": "Pixxel",
            "Taj Hampi Resort and Spa Opens in Karnataka": "Taj Hampi Resort and Spa",
            "RPP Infra-Led JV Wins ₹111 Crore": "RPP Infra",
            "RPP Infra JV wins ₹111 crore": "RPP Infra",
            "Karnataka's first government-run IVF centre inaugurated at Hubballi": "",
            "Telangana Deputy CM Unveils Epic International Hospitals in Hyderabad": "",
            "Global Chip Giants Rush To Hire Indian Engineers": "",
            "When a startup raises millions": "",
            "Hyderabad-based company gets grant": "",
            "India’s magnet plant opens in Hyderabad": "",
            "This Farm Startup Raises $4M": "",
            "Why the market is falling": "",
            "India to hire 1,000 staff": "",
        }.items():
            self.assertEqual(s.company(title), name, title)

    def test_searches_keep_the_date_and_the_region(self):
        """Google drops what comes after about 32 words, and with it the date limit."""
        import urllib.parse

        m = CFG["market"]
        for signal in CFG["signal"]:
            asked = [
                urllib.parse.parse_qs(urllib.parse.urlsplit(u).query)["q"][0] for _, _, u in s.requests_for(signal, m)
            ]
            self.assertEqual(len(asked), len(signal["news"]) * len(m["parts"]))
            self.assertTrue(all(q.startswith("when:") for q in asked))
        self.assertEqual(
            {w for p in m["parts"] for w in ("Bengaluru", "Chennai", "Hyderabad", "Kochi") if w in p},
            {"Bengaluru", "Chennai", "Hyderabad", "Kochi"},
        )

    def test_a_landlord_does_not_move_in(self):
        import datetime

        now = datetime.datetime.now(datetime.UTC)
        office = next(x for x in CFG["signal"] if x["name"] == "New office")
        got = lambda t: s.score({"title": t, "text": "", "date": now}, office, CFG, now)
        self.assertIsNone(got("Simpliwork Offices leases 3.4 lakh sq ft in Bengaluru for 10 years"))
        self.assertTrue(got("WeWork leases 3.14 lakh sq ft office space in Hyderabad to Amgen Technology"))
        self.assertTrue(got("Godrej Ventures leases 2.7 lakh sq ft to PTC Software"))
        self.assertIsNone(got("Mangalore University opens office for grievances"))

    def test_source_is_a_name(self):
        item = "<rss><channel><item><title>A signs B - {0}</title><link>https://n.example</link><pubDate>Mon, 28 Dec 2026 10:00:00 GMT</pubDate><source>{0}</source></item></channel></rss>"
        got = lambda source: next(s.parse_news(item.format(source).encode()))
        self.assertEqual(
            [got("https://www.safariindia.com/")["source"], got("The Hindu")["source"]],
            ["safariindia.com", "The Hindu"],
        )
        self.assertEqual(got("https://www.safariindia.com/")["title"], "A signs B")

    def test_same_company(self):
        self.assertTrue(s.same_company("Norton", "Norton Motorcycles"))
        self.assertTrue(s.same_company("Cellecor Gadgets Limited", "Cellecor Gadgets"))
        self.assertTrue(s.same_company("KISNA Diamond & Gold Jewellery", "KISNA Diamond And Gold Jewellery"))
        self.assertFalse(s.same_company("TVS Electronics", "TVS Motor"))

    def test_collect(self):
        rows, _, errors = s.collect(CFG, NOW, fake, 0, boards=False)
        self.assertEqual([r["company"] for r in rows], ["Acme", "=HYPERLINK"])
        self.assertTrue(errors)
        with tempfile.TemporaryDirectory() as d:
            s.write_csv(rows, f"{d}/x.csv")
            with open(f"{d}/x.csv", encoding="utf-8-sig") as f:
                self.assertTrue(any(r["title"].startswith("'=") for r in csv.DictReader(f)))
            # Rows from different sources keep their values under the right heading.
            s.write_csv([{"company": "A", "places": ["Chennai"]}, {"places": ["Kochi"], "company": "B"}], f"{d}/y.csv")
            with open(f"{d}/y.csv", encoding="utf-8-sig") as f:
                self.assertEqual(
                    [(r["company"], r["places"]) for r in csv.DictReader(f)], [("A", "Chennai"), ("B", "Kochi")]
                )

    def test_strength(self):
        self.assertEqual(s.people("Acme to hire over 1,200 new employees in 2027"), 1200)
        self.assertEqual(s.people("Acme raises $300 people say"), 0)
        row = lambda signal, points: {
            "company": "Acme",
            "signal": signal,
            "score": points,
            "title": signal + " in Kochi",
            "why": signal,
            "date": NOW.isoformat(),
        }
        (one,) = s.by_company(
            [row("Hiring", 75), row("Funding", 60), row("Funding", 60) | {"company": CFG["score"]["skip"][0]}], CFG
        )
        self.assertEqual((one["score"], one["signals"], one["priority"]), (85, ["Hiring", "Funding"], "B"))
        self.assertEqual(one["places"], ["Kochi"])

    def test_new_signals(self):
        signal = {x["name"]: x for x in CFG["signal"]}

        def points(title, name, days=1):
            return s.score({"title": title, "text": "", "date": NOW - timedelta(days=days)}, signal[name], CFG, NOW)

        opened, planned = (
            points("Acme opens factory in Chennai", "New factory"),
            points("Acme to set up factory in Chennai", "New factory"),
        )
        self.assertEqual(planned[0] - opened[0], 5)  # 95 to the limit of 100
        self.assertIn("not open yet", planned[1])
        self.assertIsNone(points("Acme opens AI factory hub in Chennai", "New factory"))
        self.assertIsNone(points("Acme opens office in Chennai", "New factory"))
        self.assertIsNone(points("Acme opens factory in Chennai", "New office"))
        self.assertTrue(points("Acme merges with Bolt in Kochi", "Merger", 30))
        self.assertIsNone(points("Acme gets NCLT nod for merger in Kochi", "Merger"))
        self.assertTrue(points("Acme earns Great Place To Work® Certification in Chennai", "Award win"))
        self.assertIsNone(points("Acme raises $1M in Chennai", "Funding", 30))

    def test_other_buyers(self):
        signal = {x["name"]: x for x in CFG["signal"]}
        points = lambda title, name: s.score(
            {"title": title, "text": "", "date": NOW - timedelta(days=1)}, signal[name], CFG, NOW
        )
        for title, name in {
            "Acme to open 300-bed hospital in Hyderabad": "New hospital",
            "Acme Learning opens international school in Kochi": "New school",
            "University of Acme opens campus in Chennai": "New college",
            "Acme launches villas project in Bengaluru": "Real estate launch",
            "Acme unveils patient monitor in Chennai": "Medical device launch",
            "Acme signs 90-key hotel in Vellore": "New hotel",
        }.items():
            self.assertTrue(points(title, name), title)
        for title, name in {
            "CM Inaugurates hospital in Chennai": "New hospital",
            "Acme to open 300-bed hospital": "New hospital",
            "Acme opens government school in Kochi": "New school",
            "Acme launches villas project in Mumbai": "Real estate launch",
        }.items():
            self.assertIsNone(points(title, name), title)
        self.assertEqual(
            s.company("University of Western Australia opens campus in Chennai"), "University of Western Australia"
        )
        self.assertEqual(s.size("Acme to open ₹500-crore, 300-bed hospital"), "300 beds, ₹500 crore")
        self.assertEqual(s.size("Acme launches 59 luxury homes"), "59 homes")
        kind = lambda **r: s.sector({"company": "Acme", "title": "", "signals": ["Hiring"]} | r, CFG)
        self.assertEqual(
            [kind(signals=["New school"]), kind(company="Apollo Hospitals"), kind(title="Data role"), kind()],
            ["Schools and colleges", "Hospitals and health", "Other companies", "Other companies"],
        )

    def test_many(self):
        row = {"company": "Acme", "signal": "Hiring", "score": 80, "title": "", "why": "", "date": NOW.isoformat()}
        out = s.by_company([row | {"people": 300}, row | {"company": "Bolt", "people": 40}], CFG)
        self.assertEqual([r["signals"] for r in out], [["Hiring 100+"], ["Hiring"]])

    def test_sheet_address(self):
        self.assertIn("not a Google", s.send_to_sheet([], "https://example.com/")[0])

    def test_add_sheet(self):
        rows = s.add_sheet(
            [{"company": ""}, {"company": "Acme"}],
            {"rows": [{"status": "Contacted"}], "kept": [{"company": "Bolt", "signals": ["Merger"]}]},
        )
        self.assertEqual([r.get("sheet") for r in rows], [None, {"status": "Contacted"}, None])
        self.assertEqual((rows[2]["company"], rows[2]["signals"], rows[2]["places"]), ("Bolt", ["Merger"], []))

    def test_kept_under_another_name(self):
        sheet = {"status": "Quoted", "phone": "98", "line": ""}
        rows = s.add_sheet(
            [{"company": "Norton Motorcycles"}],
            {
                "rows": [{"status": "New", "line": "Hi", "phone": ""}],
                "kept": [{"company": "Norton", "signals": [], "sheet": sheet}],
            },
        )
        self.assertEqual(
            [(r["company"], r["sheet"]) for r in rows],
            [("Norton Motorcycles", {"status": "Quoted", "phone": "98", "line": "Hi"})],
        )

    def test_names_and_types(self):
        for title, name in {
            "Union Bank of India opens new branch in Chennai": "Union Bank of India",
            "3M opens new office in Bengaluru": "3M",
            "1mg launches new store": "1mg",
            "Union minister inaugurates plant": "",
            "4,500 employees celebrates day": "",
            "₹500 crore plant opens in Hosur": "",
            "James Murdoch and Uday Shankar’s investment platform to acquire A2B": "",
        }.items():
            self.assertEqual(s.company(title), name, title)
        kind = lambda name, title, *signals: s.sector({"company": name, "title": title, "signals": list(signals)}, CFG)
        self.assertEqual(kind("CapitaLand", "CapitaLand opens Hope School", "New school"), "Real estate")
        self.assertEqual(kind("Zed", "Zed appoints head of Learning", "New HR leader"), "Other companies")
        self.assertEqual(kind("Zed", "Zed opens GCC office", "New office"), "Other companies")

    def test_places(self):
        self.assertEqual(s.places("Bangalore and Bengaluru, then Vizag", CFG["market"]), ["Bengaluru", "Visakhapatnam"])

    def test_tidy(self):
        import discover

        for name, tidy in {"Careers at Tide": "Tide", "Rubrik Job Board": "Rubrik", "Arcesium LLC": "Arcesium"}.items():
            self.assertEqual(discover.tidy(name), tidy)

    def test_hiring(self):
        real, new = s.get, NOW - timedelta(days=1)
        job = lambda t, place, when: {"title": t, "location": place, "publishedAt": when.isoformat(), "address": None}
        s.get = lambda url: json.dumps(
            {
                "jobs": [
                    job("SDR", "Chennai", new),
                    job("SDR", "Kochi", new),
                    job("AE", "London", new),
                    job("Old", "Chennai", NOW - timedelta(days=90)),
                ]
            }
        ).encode()
        try:
            row = s.hiring({"company": "Acme", "on": "ashby", "board": "acme"}, CFG, NOW)
        finally:
            s.get = real
        self.assertEqual(row["title"], "Acme opened 2 roles in South India: SDR")
        self.assertEqual(sorted(row["places"]), ["Chennai", "Kochi"])


if __name__ == "__main__":
    unittest.main()

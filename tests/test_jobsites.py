import sys
import tomllib
import unittest
from datetime import datetime, timedelta, UTC
from email.utils import format_datetime
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import jobsites as j

NOW = datetime.now(UTC)
CFG = tomllib.loads((ROOT / "config.toml").read_text(encoding="utf-8"))


def feed(*titles):
    when = format_datetime(NOW - timedelta(days=1))
    return (
        "<rss><channel>"
        + "".join(
            f"<item><title>{escape(t)}</title><link>https://example.com/{n}</link><pubDate>{when}</pubDate>"
            "<source>x</source></item>"
            for n, t in enumerate(titles)
        )
        + "</channel></rss>"
    ).encode()


class T(unittest.TestCase):
    def test_headlines(self):
        for site, headline, want in [
            (
                "LinkedIn",
                "Recruiter at Square Yards — Bengaluru South, Karnataka, India | LinkedIn Jobs",
                ("Recruiter", "Square Yards", "Bengaluru South, Karnataka, India"),
            ),
            (
                "Naukri",
                "IT Recruiter-Mg Road - Bengaluru - ACME TECH PRIVATE LIMITED - 1 to 6 years of experience",
                ("IT Recruiter-Mg Road", "Acme Tech", "Bengaluru"),
            ),
            (
                "foundit",
                "Recruiter with 2 - 4 Years of Experience at nuplay ai in Bengaluru / Bangalore,India",
                ("Recruiter", "Nuplay Ai", "Bengaluru / Bangalore,India"),
            ),
            (
                "Shine",
                "Junior Recruiter Job in AngloFone at Coimbatore",
                ("Junior Recruiter", "AngloFone", "Coimbatore"),
            ),
            (
                "Apna",
                "HR Recruiter in Acme Foods Private Limited, Anna Nagar, Chennai",
                ("HR Recruiter", "Acme Foods", "Anna Nagar, Chennai"),
            ),
            (
                "Cutshort",
                "Stance Health is hiring Receptionist job in Whitefield, Bangalore, Bengaluru (Bangalore)",
                ("Receptionist", "Stance Health", "Whitefield, Bangalore, Bengaluru (Bangalore)"),
            ),
            (
                "Wellfound",
                "Lead - People Success at Wooqer • Bengaluru",
                ("Lead - People Success", "Wooqer", "Bengaluru"),
            ),
            (
                "Internshala",
                "HR Generalist Internship in Coimbatore at Gateway Software Solutions",
                ("HR Generalist Internship", "Gateway Software Solutions", "Coimbatore"),
            ),
            ("Apna", "Bank Jobs In Hyderabad - 319+ Vacancies in December 2026", None),
            ("LinkedIn", "HR Executive", None),
        ]:
            self.assertEqual(j.parse(site, headline), want, headline)

    def test_same_name_is_one_company(self):
        import signals

        self.assertTrue(signals.same_company("DSP", "Dsp") and signals.same_company("FACE Prep", "FacePrep"))
        self.assertFalse(signals.same_company("DSP", "DSM") or signals.same_company("", ""))

    def test_new_hr_leader(self):
        for post, name in {
            "Congratulations to A Modi on joining Murugappa Group as Business HR Head. Based in Chennai": "Murugappa Group",
            "Thomas Mathew has been appointed Chief Human Resource Officer (CHRO) at V-Guard Industries Limited, effective December": "V-Guard Industries",
            "Vasudha Pharma Chem Ltd. has appointed D Murthy as its Chief Human Resources Officer (CHRO)": "Vasudha Pharma Chem",
            "S Ambuga has been appointed as Head of HR, India at ThoughtFocus An alumnus of": "ThoughtFocus",
            "P George has joined Reliance Industries Limited as Vice President and Head HR, Navi Mumbai": None,
            "Jacquelyn Palmer has been appointed as Chief Human Resources Officer (CHRO) at Samaritan, marking": None,
            "CHRO meet in Chennai was a great evening": None,
        }.items():
            row = j.leader({"title": post, "source": "LinkedIn", "date": NOW, "url": "https://example.com"}, 1, 60, CFG)
            self.assertEqual(row and row["company"], name, post)

    def test_find(self):
        def fetch(url):
            if "site%3Ashine" in url:
                raise OSError("down")
            if "linkedin.com%2Fjobs" in url:
                return feed(
                    "HR Manager at Acme — Chennai, Tamil Nadu, India | LinkedIn Jobs",
                    "Recruiter at Best Staffing — Chennai, India | LinkedIn Jobs",
                    "Recruiter at Farco — Pune, Maharashtra, India | LinkedIn Jobs",
                    "Driver at Tinyco — Chennai, India | LinkedIn Jobs",
                )
            if "naukri" in url:
                return feed("Tester - Chennai - Acme Limited - 1 to 2 years of experience")
            if "site%3Alinkedin.com+" in url:
                return feed(
                    "DSP has inaugurated a new Bengaluru office. Great day",
                    "We’re opening a new office in Hyderabad",
                    "Zed has opened its Pune office. Bengaluru next",
                    "Yarrow opens its first GCC in Bhubaneswar with a big investment, while others debut the new Westin Bengaluru",
                )
            return feed()

        rows, ok, errors = j.find(CFG, NOW, fetch, 0)
        self.assertEqual({r["company"] for r in rows}, {"Acme", "DSP"})
        self.assertEqual(len(errors), 5)
        acme = next(r for r in rows if r["company"] == "Acme")
        self.assertEqual(acme["why"], "Hiring for HR Manager in Chennai; 2 openings seen on LinkedIn and Naukri")
        self.assertEqual({r["signal"] for r in rows}, {"Hiring", "New office"})


if __name__ == "__main__":
    unittest.main()

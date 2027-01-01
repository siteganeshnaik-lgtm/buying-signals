// Fills the local app with made-up companies and the real events list, in the same way as the hourly update.
import { readFileSync } from "node:fs";
import { INGEST_KEY } from "./setup.mjs";

const APP = process.env.APP_URL || "http://localhost:8787";
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(APP)) throw Error("The seed is for a local app only.");

const DAY = 864e5;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const SAMPLES = [
  [
    "Example Motors",
    "New factory",
    "Factories and engineering",
    "Hosur",
    "Example Motors to open a factory with 1,200 jobs in Hosur",
    true,
  ],
  [
    "Sample Health",
    "New hospital",
    "Hospitals and health",
    "Chennai",
    "Sample Health opens a 300 beds hospital in Chennai",
  ],
  [
    "Demo Software",
    "New office",
    "Technology",
    "Bengaluru",
    "Demo Software leases 1.5 lakh sq ft office in Bengaluru",
    true,
  ],
  ["Placeholder Homes", "Real estate launch", "Real estate", "Kochi", "Placeholder Homes launches 240 homes in Kochi"],
  [
    "Testwell School",
    "New school",
    "Schools and colleges",
    "Mysuru",
    "Testwell School opens a campus for 800 students in Mysuru",
  ],
  [
    "Mockup Foods",
    "Product launch",
    "Shops and consumer brands",
    "Hyderabad",
    "Mockup Foods launches a snack range in Hyderabad",
  ],
  ["Trial Bank", "New HR leader", "Banks and finance", "Chennai", "Trial Bank appoints a new head of HR"],
  ["Dummy Stays", "New hotel", "Hotels and travel", "Kochi", "Dummy Stays opens a hotel with 150 rooms in Kochi"],
  ["Fixture Labs", "Hiring", "Technology", "Hyderabad", "Fixture Labs opened 6 roles in South India: Engineer"],
  ["Stub Logistics", "Award win", "Other companies", "Coimbatore", "Stub Logistics certified a great place to work"],
];
const rows = Array.from({ length: 30 }, (_, i) => {
  const [name, signal, sector, place, title, early = false] = SAMPLES[i % SAMPLES.length];
  const round = Math.floor(i / SAMPLES.length);
  const company = round ? `${["North", "West"][round - 1]} ${name}` : name;
  return {
    company,
    title: title.replace(name, company),
    signals: [signal],
    sector,
    places: [place],
    early,
    score: 90 - i,
    priority: "A",
    size: "",
    ask: "HR head",
    why: `${signal} in ${place}`,
    url: `https://example.com/news/${i}`,
    source: "Example News",
    date: ago(i * 2),
    find_contact: "",
    news: [],
  };
});
const events = JSON.parse(readFileSync(new URL("../events.json", import.meta.url), "utf8"));
const answer = await fetch(`${APP}/api/ingest`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${INGEST_KEY}` },
  body: JSON.stringify({
    updated: new Date().toISOString(),
    failed: 0,
    rows,
    events: { ...events, news: [], changes: [] },
  }),
});
console.log(answer.status, await answer.json());
if (!answer.ok) process.exitCode = 1;

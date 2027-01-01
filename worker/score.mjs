// Scores companies for signals.py, so that the Google Sheet shows the same number as the app. Reads JSON from the input and writes [[score, priority], …].
import { rate } from "./insight.js";
let sent = "";
for await (const part of process.stdin) sent += part;
console.log(
  JSON.stringify(
    JSON.parse(sent).map((r) => {
      const { score, grade } = rate(r);
      return [score, { Hot: "A", Warm: "B", Cold: "C" }[grade]];
    }),
  ),
);

// Runs web/files.js and the CSV reader in Node: official files in, companies out.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import assert from "node:assert/strict";

const find = readFileSync(new URL("../web/find.js", import.meta.url), "utf8"),
  csv = find.slice(find.indexOf("const separator"), find.indexOf("function importForm")),
  code = readFileSync(new URL("../web/files.js", import.meta.url), "utf8");
const { readOfficial, dayOf, pickRegister } = new Function(
  csv + code + "; return { readOfficial, dayOf, pickRegister };",
)();
const file = (name, ...parts) => new File(parts, name),
  quiet = () => {};

test("a register keeps active companies of the region, from both ways of writing the headings", async () => {
  const old =
    "CORPORATE_IDENTIFICATION_NUMBER,DATE_OF_REGISTRATION,COMPANY_NAME,COMPANY_STATUS,AUTHORIZED_CAPITAL,PAIDUP_CAPITAL,REGISTERED_STATE,REGISTERED_OFFICE_ADDRESS\n" +
    'U72200KA2002PTC030001,14-02-2002,ACME TOOLS (INDIA) PRIVATE LIMITED,ACTIVE,"5,00,00,000",20000000,Karnataka,"12, MG Road\nBangalore"\n' +
    "U72200KA2002PTC030002,14-02-2002,CLOSED LIMITED,STRIKE OFF,1,1,Karnataka,Bangalore\n" +
    "U72200MH2002PTC030003,14-02-2002,AWAY LIMITED,ACTIVE,1,1,Maharashtra,Chennai House Mumbai\n";
  const a = await readOfficial(file("a.csv", old), quiet);
  assert.equal(a.kind, "register");
  assert.equal(a.read, 3);
  assert.deepEqual(a.rows, [
    { name: "Acme Tools (India) Private Limited", born: "2002-02-14", city: "Bengaluru", capital: 20000000 },
  ]);
  const b = await readOfficial(
    file(
      "b.csv",
      "CIN,CompanyName,PaidupCapital,CompanyRegistrationdate_date,Registered_Office_Address,CompanyStatus,CompanyStateCode\nU1,Beta,5,2010-03-01,Salem,Active,tamil nadu\n",
    ),
    quiet,
  );
  assert.deepEqual(b.rows, [{ name: "Beta", born: "2010-03-01", city: "Salem", capital: 5 }]);
  assert.equal(pickRegister(b.rows).length, 1);
});

test("an Excel file with a title above the headings and two sheets", async () => {
  const sheet = (rows) =>
      `<worksheet><sheetData>${rows
        .map(
          (r, i) =>
            `<row r="${i + 1}">${r.map((c, j) => (c === null ? "" : typeof c === "number" ? `<c r="${"ABCDE"[j]}${i + 1}"><v>${c}</v></c>` : `<c r="${"ABCDE"[j]}${i + 1}" t="inlineStr"><is><t>${c}</t></is></c>`)).join("")}</row>`,
        )
        .join("")}</sheetData></worksheet>`,
    files = {
      "xl/worksheets/sheet1.xml": sheet([
        ["Companies registered in December"],
        ["CIN", "COMPANY NAME", "DATE OF REGISTRATION", "STATE", "PAIDUP CAPITAL"],
        ["U1", "GAMMA &amp; SONS", 46357, "Tamil Nadu", 100000],
      ]),
      "xl/worksheets/sheet2.xml": sheet([
        ["LLPIN", "LLP Name", "Date of Registration", "State", "Total Obligation of Contribution"],
        ["AAA-1", "Delta LLP", "01/12/2026", "Kerala", 5],
      ]),
    };
  const local = [],
    central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name),
      packed = deflateRawSync(text),
      head = Buffer.alloc(30),
      dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(n.length, 26);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(at, 42);
    local.push(head, n, packed);
    central.push(dir, n);
    at += 30 + n.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(at, 16);
  const a = await readOfficial(file("new.xlsx", ...local, ...central, end), quiet);
  assert.deepEqual(a.rows, [
    { name: "Gamma & Sons", born: "2026-12-01", city: "Tamil Nadu", capital: 100000 },
    { name: "Delta LLP", born: "2026-12-01", city: "Kerala", capital: 5 },
  ]);
});

test("exchange announcements keep only reasons to call, and an ordinary list is left alone", async () => {
  const a = await readOfficial(
    file(
      "CF-AN.csv",
      '"SYMBOL","COMPANY NAME","SUBJECT","DETAILS","BROADCAST DATE/TIME"\n' +
        '"AC","Acme Limited","Updates","Commencement of commercial production at the new plant at Hosur","31-Dec-2026 17:01:02"\n' +
        '"BE","Beta Limited","Change in Management","Appointment of X as Chief Human Resources Officer","31-Dec-2026 17:01:02"\n' +
        '"GA","Gamma Limited","Change in Management","Resignation of X as Chief Human Resources Officer","31-Dec-2026 17:01:02"\n' +
        '"DE","Delta Limited","Updates","New plant at Pune commissioned","31-Dec-2026 17:01:02"\n',
    ),
    quiet,
  );
  assert.deepEqual(
    a.rows.map((r) => [r.company, r.signal, r.places, r.date]),
    [
      ["Acme Limited", "New factory", ["Hosur"], "2026-12-31"],
      ["Beta Limited", "New HR leader", [], "2026-12-31"],
    ],
  );
  assert.equal(await readOfficial(file("my.csv", "Company,Phone,Date\nAcme,98,1-1-2026\n"), quiet), null);
});

test("dates", () => {
  for (const t of ["12-04-2001", "12/04/2001", "2001-04-12", "12-Apr-2001", "12 April 2001", "36993"])
    assert.equal(dayOf(t), "2001-04-12", t);
  assert.equal(dayOf("n/a"), "");
});

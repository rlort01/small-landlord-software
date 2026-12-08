import { describe, expect, it } from "vitest";
import { ImportError, importBankFile, importCsv, importOfx, matchCandidates, parseAmount, parseCsv, parseDate } from "./import";

describe("bank import helpers", () => {
  it("parses quoted CSV", () => {
    expect(parseCsv('a,"b, c","d ""q"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'd "q"'], ["1", "2", "3"]]);
  });
  it("parses amounts", () => {
    expect(parseAmount("$1,234.56")).toBe(123456);
    expect(parseAmount("(12.00)")).toBe(-1200);
    expect(parseAmount("-12")).toBe(-1200);
    expect(parseAmount("12.5 DR")).toBe(-1250);
    expect(parseAmount("abc")).toBeNull();
  });
  it("parses dates", () => {
    expect(parseDate("12/8/26")).toBe("2026-12-08");
    expect(parseDate("2026-12-08")).toBe("2026-12-08");
    expect(parseDate("20261208120000[-5:EST]")).toBe("2026-12-08");
    expect(parseDate("02/30/2026")).toBeNull();
  });
});

describe("CSV import", () => {
  it("reads a single Amount column (Chase style)", () => {
    const rows = importCsv("Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/01/2026,12/02/2026,HOME DEPOT #123,Home,Sale,-84.12,\n12/03/2026,12/03/2026,ZELLE FROM J SMITH,,Payment,1500.00,\n");
    expect(rows.map((r) => [r.postedOn, r.amountCents, r.description])).toEqual([
      ["2026-12-01", -8412, "HOME DEPOT #123"],
      ["2026-12-03", 150000, "ZELLE FROM J SMITH"],
    ]);
  });
  it("reads Debit and Credit columns and skips summary lines", () => {
    const rows = importCsv("Account summary\nBalance,1000\n\nDate,Description,Debit,Credit\n2026-12-05,Water bill,45.00,\n2026-12-06,Rent,,1200.00\n");
    expect(rows.map((r) => r.amountCents)).toEqual([-4500, 120000]);
  });
  it("gives identical same-day rows different ids but stable across imports", () => {
    const csv = "Date,Description,Amount\n12/01/2026,ATM FEE,-3.00\n12/01/2026,ATM FEE,-3.00\n";
    const a = importCsv(csv);
    expect(a[0].externalId).not.toBe(a[1].externalId);
    expect(importCsv(csv).map((r) => r.externalId)).toEqual(a.map((r) => r.externalId));
  });
  it("explains missing columns", () => {
    expect(() => importCsv("Date,Foo\n12/01/2026,1\n")).toThrow(ImportError);
  });
});

describe("OFX import", () => {
  const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202120000<TRNAMT>-84.12<FITID>ABC1<NAME>HOME DEPOT &amp; CO<MEMO>Supplies</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261203<TRNAMT>1500.00<FITID>ABC2<NAME>DEPOSIT</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  it("reads transactions with FITIDs", () => {
    expect(importOfx(ofx)).toEqual([
      { postedOn: "2026-12-02", amountCents: -8412, description: "HOME DEPOT & CO · Supplies", externalId: "ofx:ABC1" },
      { postedOn: "2026-12-03", amountCents: 150000, description: "DEPOSIT", externalId: "ofx:ABC2" },
    ]);
  });
  it("detects the format", () => {
    expect(importBankFile("statement.qfx", ofx)).toHaveLength(2);
  });
});

describe("matching", () => {
  it("finds same-amount entries near the date, closest first", () => {
    const c = [
      { journalEntryId: "a", entryDate: "2026-12-10", netCents: -8412, description: "" },
      { journalEntryId: "b", entryDate: "2026-12-03", netCents: -8412, description: "" },
      { journalEntryId: "c", entryDate: "2026-12-02", netCents: -8400, description: "" },
      { journalEntryId: "d", entryDate: "2026-12-20", netCents: -8412, description: "" },
    ];
    expect(matchCandidates({ postedOn: "2026-12-02", amountCents: -8412 }, c).map((x) => x.journalEntryId)).toEqual(["b"]);
    expect(matchCandidates({ postedOn: "2026-12-06", amountCents: -8412 }, c).map((x) => x.journalEntryId)).toEqual(["b", "a"]);
  });
});

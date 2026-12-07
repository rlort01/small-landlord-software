import { describe, expect, it } from "vitest";
import { adverseActionNotice, needsAdverseNotice, parseApplicationForm, parseConsent, TRANSUNION_CRA } from "./applications";
import { FormError } from "./forms";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const base = { first_name: "Ana", last_name: "Applicant", email: "Ana@Example.com" };

describe("parseApplicationForm", () => {
  it("parses the basics and repeating rows, skipping empty rows", () => {
    const p = parseApplicationForm(form({
      ...base, ssn_last4: "6789", monthly_income: "5,250", emp_employer: "Acme",
      pets_0_kind: "dog", pets_0_name: "Rex", occupants_1_name: "Kid", occupants_1_age: "7", vehicles_0_make: "Honda",
    }));
    expect(p.email).toBe("ana@example.com");
    expect(p.ssn_last4).toBe("6789");
    expect(p.monthly_income_cents).toBe(525000);
    expect(p.details.employment).toEqual({ employer: "Acme" });
    expect(p.details.pets).toEqual([{ kind: "dog", name: "Rex" }]);
    expect(p.details.occupants).toEqual([{ name: "Kid", age: "7" }]);
    expect(p.details.references).toEqual([]);
  });

  it("refuses a full SSN and stores only the last 4", () => {
    expect(() => parseApplicationForm(form({ ...base, ssn_last4: "123-45-6789" }))).toThrow(FormError);
    expect(parseApplicationForm(form({ ...base, ssn_last4: " 67-89" })).ssn_last4).toBe("6789");
  });

  it("requires a name on partially filled rows and adults only", () => {
    expect(() => parseApplicationForm(form({ ...base, references_0_phone: "555" }))).toThrow(/name/);
    expect(() => parseApplicationForm(form({ ...base, date_of_birth: "2015-01-01" }))).toThrow(/18/);
    expect(() => parseApplicationForm(form({ ...base, email: "nope" }))).toThrow(/email/);
  });
});

describe("parseConsent", () => {
  it("needs the box checked and a signature matching the name", () => {
    expect(() => parseConsent(form({ signature: "Ana Applicant" }), "Ana", "Applicant")).toThrow(/authorize/);
    expect(() => parseConsent(form({ consent: "on", signature: "Someone Else" }), "Ana", "Applicant")).toThrow(/full name/);
    expect(parseConsent(form({ consent: "on", signature: "ana m. applicant" }), "Ana", "Applicant").name).toBe("ana m. applicant");
  });
});

describe("adverse action notice", () => {
  const a = { status: "denied", used_consumer_report: true, conditions: null, denial_reasons: ["credit"] };
  it("is required when a report was used for a denial or conditional approval", () => {
    expect(needsAdverseNotice(a)).toBe(true);
    expect(needsAdverseNotice({ ...a, used_consumer_report: false })).toBe(false);
    expect(needsAdverseNotice({ ...a, status: "approved", denial_reasons: null })).toBe(false);
    expect(needsAdverseNotice({ ...a, status: "approved", denial_reasons: null, conditions: "Cosigner" })).toBe(true);
  });

  it("names the agency, the free-copy and dispute rights, and the score", () => {
    const text = adverseActionNotice({
      applicantName: "Ana Applicant", ownerName: "Elm LLC", propertyLine: "1 Elm St, Austin, TX", date: "2026-12-07",
      kind: "denied", reasons: ["Credit history"], creditScore: 590, keyFactors: "High balances",
    });
    expect(text).toContain(TRANSUNION_CRA.name);
    expect(text).toMatch(/free copy/);
    expect(text).toMatch(/dispute/);
    expect(text).toMatch(/did not make this decision/);
    expect(text).toContain("590");
    expect(text).toContain("High balances");
  });

  it("writes a plain decision letter when no report was used", () => {
    const text = adverseActionNotice({
      applicantName: "A", ownerName: "O", propertyLine: "x", date: "2026-12-07", kind: "denied", reasons: ["Application incomplete"], usedReport: false,
    });
    expect(text).toContain("NOTICE OF DECISION");
    expect(text).not.toContain(TRANSUNION_CRA.name);
  });
});

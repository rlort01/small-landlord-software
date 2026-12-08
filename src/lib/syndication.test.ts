import { describe, expect, it } from "vitest";
import { type FeedListing, slugFromLeadAddress, zillowFeedXml } from "./syndication";

const listing: FeedListing = {
  id: "L1", slug: "ab12cd", title: "Sunny 2BR & yard", description: "Near <park>", rent_cents: 145000, deposit_cents: 145000,
  available_on: "2027-01-01", lease_terms: "12 months", pets_policy: "Cats OK", amenities: ["Washer/dryer", "Parking"],
  show_street_address: false, updated_at: "2026-12-08T10:00:00.000Z", property_type: "multi_family",
  address_line1: "12 Oak St", city: "Columbus", state: "OH", postal_code: "43201", unit_label: "B",
  bedrooms: 2, bathrooms: 1.5, square_feet: 900, photos: ["w/L1/a.jpg"],
};

describe("zillowFeedXml", () => {
  const xml = zillowFeedXml([listing], { appUrl: "https://skippm.com", photoUrl: (p) => `https://cdn/${p}`, companyName: "SkipPM" });
  it("escapes text and maps fields", () => {
    expect(xml).toContain("<name>Sunny 2BR &amp; yard</name>");
    expect(xml).toContain("<description>Near &lt;park&gt;</description>");
    expect(xml).toContain('<street hide="true">12 Oak St</street>');
    expect(xml).toContain("<price>1450</price>");
    expect(xml).toContain("<numFullBaths>1</numFullBaths><numHalfBaths>1</numHalfBaths>");
    expect(xml).toContain('propertyType="MEDIUM"');
    expect(xml).toContain("<contactEmail>lead-ab12cd@skippm.com</contactEmail>");
    expect(xml).toContain('<ListingPhoto source="https://cdn/w/L1/a.jpg">');
    expect(xml).toContain("<website>https://skippm.com/rent/ab12cd</website>");
  });
});

describe("slugFromLeadAddress", () => {
  it("reads lead addresses only", () => {
    expect(slugFromLeadAddress("lead-ab12cd@skippm.com")).toBe("ab12cd");
    expect(slugFromLeadAddress("Zillow <LEAD-ab12cd@skippm.com>")).toBe("ab12cd");
    expect(slugFromLeadAddress("hello@skippm.com")).toBeNull();
  });
});

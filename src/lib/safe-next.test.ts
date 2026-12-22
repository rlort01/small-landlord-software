import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/portal")).toBe("/portal");
    expect(safeNext("/invite/abc?x=1#y")).toBe("/invite/abc?x=1#y");
  });
  it("falls back for anything that could leave the site", () => {
    for (const bad of [null, "", "app", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/.//evil.example", "/x/..//evil.example"]) {
      expect(safeNext(bad), String(bad)).toBe("/app");
    }
  });
});

import { describe, expect, it } from "vitest";
import { ageDays, isOpen, photoPath } from "./maintenance";

describe("maintenance helpers", () => {
  it("builds photo paths under the workspace and request", () => {
    expect(photoPath("W", "R", "IMG_0001.JPG", "abc")).toBe("W/R/abc.jpg");
    expect(photoPath("W", "R", "weird name.he/ic", "abc")).toBe("W/R/abc.heic");
    expect(photoPath("W", "R", "noext", "abc")).toBe("W/R/abc.noext");
  });
  it("knows open statuses and ages", () => {
    expect(isOpen("waiting")).toBe(true);
    expect(isOpen("completed")).toBe(false);
    expect(ageDays("2026-12-01T15:00:00Z", "2026-12-07")).toBe(6);
  });
});

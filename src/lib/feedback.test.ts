import { describe, expect, it } from "vitest";
import { parseTriage, reviewOrder, storedTriage } from "./feedback";

const good = {
  kind: "bug", title: "Rent page blank", summary: "The rent page shows nothing.", area: "Rent payments",
  priority: "high", effort: "small", recommendation: "fix", rationale: "Blocks collecting rent.",
  steps_to_reproduce: "1. Open rent", questions: ["Which browser?"], suggested_reply: "Thanks!", duplicate_of: null, spam: false,
};

describe("parseTriage", () => {
  it("accepts a well-formed answer", () => {
    const t = parseTriage(good, "idea", new Set())!;
    expect(t.title).toBe("Rent page blank");
    expect(t.priority).toBe("high");
    expect(t.recommendation).toBe("fix");
  });
  it("rejects answers without a title or summary", () => {
    expect(parseTriage({ ...good, title: " " }, "bug", new Set())).toBeNull();
    expect(parseTriage(null, "bug", new Set())).toBeNull();
    expect(parseTriage("x", "bug", new Set())).toBeNull();
  });
  it("clamps unknown values to safe defaults", () => {
    const t = parseTriage({ ...good, kind: "rant", priority: "P0", effort: 3, recommendation: "ship it now", spam: "yes" }, "question", new Set())!;
    expect(t).toMatchObject({ kind: "question", priority: "medium", effort: "unknown", recommendation: "consider", spam: false });
  });
  it("only links duplicates to items Claude was shown", () => {
    const id = "11111111-1111-1111-1111-111111111111";
    expect(parseTriage({ ...good, duplicate_of: id }, "bug", new Set([id]))!.duplicate_of).toBe(id);
    expect(parseTriage({ ...good, duplicate_of: id }, "bug", new Set())!.duplicate_of).toBeNull();
  });
  it("caps lengths and the number of questions", () => {
    const t = parseTriage({ ...good, title: "x".repeat(500), questions: ["a", "b", "c", "d", 5] }, "bug", new Set())!;
    expect(t.title).toHaveLength(120);
    expect(t.questions).toEqual(["a", "b", "c"]);
  });
  it("reads a stored triage back with its duplicate link", () => {
    const id = "22222222-2222-2222-2222-222222222222";
    expect(storedTriage({ ...good, duplicate_of: id }, "bug")!.duplicate_of).toBe(id);
  });
});

describe("reviewOrder", () => {
  it("puts urgent first, then by priority, oldest first within a priority", () => {
    const items = [
      { id: "a", priority: "low", created_at: "2026-12-01" },
      { id: "b", priority: "high", created_at: "2026-12-03" },
      { id: "c", priority: "urgent", created_at: "2026-12-05" },
      { id: "d", priority: "high", created_at: "2026-12-02" },
      { id: "e", priority: null, created_at: "2026-12-01" },
    ];
    expect(reviewOrder(items).map((i) => i.id)).toEqual(["c", "d", "b", "a", "e"]);
  });
});

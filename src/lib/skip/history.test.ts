import { describe, expect, it } from "vitest";
import { MAX_TURNS, parseHistory, parseMode } from "./history";
import { replyParts } from "./links";

describe("parseHistory", () => {
  it("accepts an alternating conversation ending with the user", () => {
    expect(parseHistory([{ role: "user", content: " hi " }])).toEqual([{ role: "user", content: "hi" }]);
    expect(parseHistory([
      { role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" },
    ])).toHaveLength(3);
  });
  it("rejects bad shapes, roles, empty and oversized text", () => {
    expect(parseHistory([])).toBeNull();
    expect(parseHistory("hi")).toBeNull();
    expect(parseHistory([{ role: "system", content: "x" }])).toBeNull();
    expect(parseHistory([{ role: "user", content: "   " }])).toBeNull();
    expect(parseHistory([{ role: "user", content: "x".repeat(2001) }])).toBeNull();
    expect(parseHistory([{ role: "user", content: "a" }, { role: "assistant", content: "b" }])).toBeNull();
    expect(parseHistory([{ role: "user", content: "a" }, { role: "user", content: "b" }])).toBeNull();
  });
  it("keeps only the most recent turns, starting on a user turn", () => {
    const long = Array.from({ length: 31 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
    const out = parseHistory(long)!;
    expect(out.length).toBeLessThanOrEqual(MAX_TURNS);
    expect(out[0].role).toBe("user");
    expect(out.at(-1)!.content).toBe("m30");
  });
  it("parses the mode", () => {
    expect(parseMode("owner")).toBe("owner");
    expect(parseMode("admin")).toBeNull();
  });
});

describe("replyParts", () => {
  it("links only same-site paths", () => {
    expect(replyParts("Pay [here](/portal/pay) or [there](https://evil.example) or [x](//evil.example)")).toEqual([
      { text: "Pay " },
      { text: "here", href: "/portal/pay" },
      { text: " or [there](https://evil.example) or [x](//evil.example)" },
    ]);
  });
});

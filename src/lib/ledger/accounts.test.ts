import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SYSTEM_ACCOUNTS } from "./accounts";

describe("SYSTEM_ACCOUNTS", () => {
  it("matches the chart of accounts seeded by the database", () => {
    const dir = join(__dirname, "../../../supabase/migrations");
    const sql = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const seeded = [...sql.matchAll(/\('(\d{4})',\s*'[^']+',\s*'(\w+)',\s*'(\w+)'/g)].map(([, code, type, key]) => ({ code, type, key }));
    expect(seeded.length).toBe(Object.keys(SYSTEM_ACCOUNTS).length);
    for (const { code, type, key } of seeded) {
      expect(SYSTEM_ACCOUNTS[key as keyof typeof SYSTEM_ACCOUNTS]).toEqual({ code, type });
    }
  });
});

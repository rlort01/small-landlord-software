/** Chat turns the browser sends to Skip. Only plain text travels; tool data is fetched fresh each turn. */
export interface SkipTurn {
  role: "user" | "assistant";
  content: string;
}

export type SkipMode = "owner" | "tenant";

export const MAX_TURNS = 20;
export const MAX_USER_CHARS = 2000;
export const MAX_ASSISTANT_CHARS = 6000;

/** Checks and trims a conversation from the browser. Returns null if it can't be used. */
export function parseHistory(input: unknown): SkipTurn[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const turns: SkipTurn[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null;
    const { role, content } = raw as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim();
    if (!text) return null;
    const max = role === "user" ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    if (text.length > max) return null;
    turns.push({ role, content: text });
  }
  const recent = turns.slice(-MAX_TURNS);
  // Must start with the user and alternate, ending on the user's new question.
  while (recent.length && recent[0].role !== "user") recent.shift();
  if (!recent.length || recent[recent.length - 1].role !== "user") return null;
  for (let i = 1; i < recent.length; i++) if (recent[i].role === recent[i - 1].role) return null;
  return recent;
}

export function parseMode(v: unknown): SkipMode | null {
  return v === "owner" || v === "tenant" ? v : null;
}

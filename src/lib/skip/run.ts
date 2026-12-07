import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { createClient } from "@/lib/supabase/server";
import type { SkipMode, SkipTurn } from "./history";
import { systemPrompt } from "./prompt";
import { runTool, toolsFor } from "./tools";

export const SKIP_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 5;

export class SkipUnavailable extends Error {}

/** One question to Skip: a short tool loop over the user's own data, returning the final text. */
export async function askSkip(opts: {
  mode: SkipMode;
  supabase: Awaited<ReturnType<typeof createClient>>;
  history: SkipTurn[];
  today: string;
  firstName?: string | null;
}): Promise<string> {
  if (!process.env.ANTHROPIC_API_KEY) throw new SkipUnavailable("Skip needs ANTHROPIC_API_KEY");
  const client = new Anthropic();
  const tools = toolsFor(opts.mode).map((t) => t.definition);
  const messages: Anthropic.Beta.BetaMessageParam[] = opts.history.map((t) => ({ role: t.role, content: t.content }));
  // Per-request facts go in a system message after the history so the cached prefix stays stable.
  messages.push({ role: "system", content: `Today is ${opts.today}.${opts.firstName ? ` The user's first name is ${opts.firstName}.` : ""}` });

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const response = await client.beta.messages.create({
      model: SKIP_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
      system: systemPrompt(opts.mode),
      tools,
      tool_choice: round === MAX_TOOL_ROUNDS ? { type: "none" } : { type: "auto" },
      messages,
    });

    if (response.stop_reason === "refusal") {
      return "Hmm, that's one I can't help with. Try asking about your rentals, payments or maintenance!";
    }
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !calls.length) {
      return text || "Sorry, I lost my train of thought there. Could you ask that again?";
    }

    messages.push({ role: "assistant", content: response.content });
    const results = await Promise.all(calls.map(async (call) => {
      const r = await runTool(opts.mode, opts.supabase, call.name, call.input, opts.today);
      return { type: "tool_result" as const, tool_use_id: call.id, content: r.content, is_error: r.isError };
    }));
    messages.push({ role: "user", content: results });
  }
  return "That one took more digging than I can do in one go. Could you narrow it down a bit?";
}

import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getVercelOidcToken } from "@vercel/oidc";
import type { createClient } from "@/lib/supabase/server";
import type { SkipMode, SkipTurn } from "./history";
import { systemPrompt } from "./prompt";
import { runTool, toolsFor } from "./tools";

export const SKIP_MODEL = "claude-opus-5-5";
/** The same model's id on Vercel AI Gateway. */
export const SKIP_GATEWAY_MODEL = "anthropic/claude-opus-5.5";
const GATEWAY_URL = "https://ai-gateway.vercel.sh";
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
  const route = await skipRoute();
  const tools = toolsFor(opts.mode).map((t) => t.definition);
  const facts = `Today is ${opts.today}.${opts.firstName ? ` The user's first name is ${opts.firstName}.` : ""}`;
  const messages: Anthropic.Beta.BetaMessageParam[] = opts.history.map((t) => ({ role: t.role, content: t.content }));
  // Direct API: per-request facts go in a system message after the history so the cached prefix stays stable.
  if (route.kind === "anthropic") messages.push({ role: "system", content: facts });

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const toolChoice = round === MAX_TOOL_ROUNDS ? { type: "none" as const } : { type: "auto" as const };
    const response = route.kind === "anthropic"
      ? await route.client.beta.messages.create({
        model: SKIP_MODEL,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        cache_control: { type: "ephemeral" },
        system: systemPrompt(opts.mode),
        tools,
        tool_choice: toolChoice,
        messages,
      })
      // Vercel AI Gateway speaks the standard Messages API: keep to stable fields.
      : await route.client.beta.messages.create({
        model: SKIP_GATEWAY_MODEL,
        max_tokens: 4000,
        system: [
          { type: "text", text: systemPrompt(opts.mode), cache_control: { type: "ephemeral" } },
          { type: "text", text: facts },
        ],
        tools,
        tool_choice: toolChoice,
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

type SkipRoute = { kind: "anthropic" | "gateway"; client: Anthropic };

/**
 * Where Skip's questions go. ANTHROPIC_API_KEY calls Anthropic directly. Otherwise Skip
 * uses Vercel AI Gateway, billed to the Vercel team: AI_GATEWAY_API_KEY if set, else the
 * deployment's own Vercel OIDC token (no key needed on Vercel).
 */
async function skipRoute(): Promise<SkipRoute> {
  if (process.env.ANTHROPIC_API_KEY) return { kind: "anthropic", client: new Anthropic() };
  let token = process.env.AI_GATEWAY_API_KEY;
  if (!token) {
    try {
      token = await getVercelOidcToken();
    } catch {
      token = undefined;
    }
  }
  if (!token) throw new SkipUnavailable("Skip needs ANTHROPIC_API_KEY, AI_GATEWAY_API_KEY or a Vercel OIDC token");
  return { kind: "gateway", client: new Anthropic({ apiKey: null, authToken: token, baseURL: GATEWAY_URL }) };
}

/** A single plain-text completion (no tools, no history), e.g. drafting listing copy. */
export async function draftText(system: string, prompt: string, maxTokens = 1200): Promise<string> {
  const route = await skipRoute();
  const response = await route.client.beta.messages.create({
    model: route.kind === "anthropic" ? SKIP_MODEL : SKIP_GATEWAY_MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") throw new SkipUnavailable("Skip couldn't write that one.");
  return response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
}

/**
 * One forced tool call, for structured output (e.g. triaging feedback). Returns the
 * tool's input object unvalidated: callers must check its shape themselves.
 */
export async function structuredCall(opts: {
  system: string;
  prompt: string;
  tool: { name: string; description: string; input_schema: Anthropic.Beta.BetaTool.InputSchema };
  maxTokens?: number;
}): Promise<unknown> {
  const route = await skipRoute();
  const response = await route.client.beta.messages.create({
    model: route.kind === "anthropic" ? SKIP_MODEL : SKIP_GATEWAY_MODEL,
    max_tokens: opts.maxTokens ?? 2000,
    system: opts.system,
    tools: [opts.tool],
    tool_choice: { type: "tool", name: opts.tool.name },
    messages: [{ role: "user", content: opts.prompt }],
  });
  if (response.stop_reason === "refusal") throw new SkipUnavailable("The model declined this one.");
  const call = response.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === opts.tool.name);
  if (!call) throw new SkipUnavailable("No structured answer came back.");
  return call.input;
}

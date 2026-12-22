import type { Instrumentation } from "next";

/**
 * Reports every server error as one structured log line. Vercel keeps these in
 * the project's Logs and Observability views, so failures during the beta can be
 * found by path and digest (the code a visitor sees on the error page). A new kind
 * of error also emails FEEDBACK_TO.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const e = error as Error & { digest?: string };
  console.error(JSON.stringify({
    level: "error",
    event: "request_error",
    message: e?.message,
    digest: e?.digest,
    path: request.path,
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    renderSource: context.renderSource,
    stack: e?.stack?.split("\n").slice(0, 8).join("\n"),
  }));
  // Loaded only when needed: this file also runs in the edge runtime, where email and the database aren't used.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportError } = await import("@/lib/report-error");
    await reportError(`${request.method} ${context.routePath}`, e?.message ?? "Unknown error");
  }
};

import type { Instrumentation } from "next";

/**
 * Reports every server error as one structured log line. Vercel keeps these in
 * the project's Logs and Observability views, so failures during the beta can be
 * found by path and digest (the code a visitor sees on the error page).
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
};

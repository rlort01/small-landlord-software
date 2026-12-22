import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { reportError } from "@/lib/report-error";

/**
 * A scheduled job: only Vercel's scheduler (or someone with CRON_SECRET) may
 * run it. `errors` are parts that failed while the rest went on; those and a
 * job that stops altogether are reported.
 */
export function cronJob(name: string, run: () => Promise<{ errors?: string[] } & Record<string, unknown>>) {
  return async function GET(request: NextRequest) {
    const secret = process.env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
      const { errors = [], ...result } = await run();
      for (const e of new Set(errors)) await reportError(`Daily job ${name}`, e);
      return NextResponse.json({ ...result, failed: errors.length }, { status: errors.length ? 207 : 200 });
    } catch (e) {
      await reportError(`Daily job ${name}`, e instanceof Error ? e.message : String(e));
      return NextResponse.json({ error: "The job failed. See the logs." }, { status: 500 });
    }
  };
}

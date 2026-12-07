import type { Metadata } from "next";
import { DocPage, H2, List } from "@/components/doc-page";
import { GUIDE_GOOD_TO_KNOW, GUIDE_INTRO, GUIDE_STEPS } from "@/lib/tester-guide";

export const metadata: Metadata = { title: "Beta tester guide · SkipPM" };

export default function GuidePage() {
  return (
    <DocPage title="Beta tester guide" subtitle="A 20-minute test drive of SkipPM">
      <p>{GUIDE_INTRO}</p>
      <ol className="space-y-4">
        {GUIDE_STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-4">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-700 font-display font-bold text-white">{i + 1}</span>
            <div>
              <p className="font-semibold text-brand-900 dark:text-white">{s.title}</p>
              <p>{s.body}</p>
              {s.tip && <p className="mt-1 text-sm text-zinc-500">Tip: {s.tip}</p>}
            </div>
          </li>
        ))}
      </ol>
      <H2>Good to know</H2>
      <List>{GUIDE_GOOD_TO_KNOW.map((g) => <li key={g}>{g}</li>)}</List>
      <p className="pt-2">
        Ready? <a href="/login" className="font-semibold text-brand-700 underline">Create your account</a> or{" "}
        <a href="/feedback" className="font-semibold text-brand-700 underline">send feedback</a>.
      </p>
    </DocPage>
  );
}

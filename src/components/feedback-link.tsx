"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

const cls = "rounded-md bg-coral-500 px-2.5 py-1 text-xs font-semibold text-brand-900 hover:bg-coral-300";

/** Top-bar link to the feedback form that remembers which page the tester was on. */
export function FeedbackLink() {
  return (
    <Suspense fallback={<Link href="/feedback" className={cls}>Send feedback</Link>}>
      <WithPath />
    </Suspense>
  );
}

function WithPath() {
  const path = usePathname();
  return <Link href={`/feedback?from=${encodeURIComponent(path)}`} className={cls}>Send feedback</Link>;
}

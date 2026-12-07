import type { SVGProps } from "react";

/** The SkipPM house with a fast-forward door. `tone` picks the version for light or dark backgrounds. */
export function SkipMark({ tone = "light", ...props }: { tone?: "light" | "dark" } & SVGProps<SVGSVGElement>) {
  const house = tone === "light" ? "#0D2B45" : "#FFFFFF";
  const first = tone === "light" ? "#FFFFFF" : "#0D2B45";
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" {...props}>
      <path d="M24 5 L43 20 V40 Q43 43 40 43 H8 Q5 43 5 40 V20 Z" fill={house} />
      <path d="M14 25 L21 31.5 L14 38" fill="none" stroke={first} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M24 25 L31 31.5 L24 38" fill="none" stroke="#FF7A59" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Icon plus "SkipPM" wordmark. "PM" is Lake on light backgrounds and Ice on dark ones. */
export function SkipLogo({ size = 28, tone = "light", className = "" }: { size?: number; tone?: "light" | "dark"; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <SkipMark tone={tone} width={size} height={size} className="dark:hidden" />
      <SkipMark tone="dark" width={size} height={size} className="hidden dark:block" />
      <span
        className={`font-display font-extrabold tracking-tight ${tone === "light" ? "text-brand-900 dark:text-white" : "text-white"}`}
        style={{ fontSize: size * 0.8, lineHeight: 1, letterSpacing: "-0.03em" }}
      >
        Skip<span className={tone === "light" ? "text-brand-500 dark:text-brand-200" : "text-brand-200"}>PM</span>
      </span>
      <span className="sr-only">SkipPM</span>
    </span>
  );
}

/** "Your properties. Your rent. Your way." with "Your way." in Coral Pop, as the kit requires. */
export function Tagline({ className = "" }: { className?: string }) {
  return <span className={className}>Your properties. Your rent. <span className="text-coral-500">Your way.</span></span>;
}

/** Skip the assistant, matching skip-avatar.svg / skip-avatar-small.svg from the brand kit. Below 32px the small version is used. */
/** `onDark` swaps the navy circle for Lake so Skip stands out on Deep Harbor headers. */
export function SkipAvatar({ size = 32, mood = "happy", onDark = false }: { size?: number; mood?: "happy" | "thinking"; onDark?: boolean }) {
  if (size < 32) {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
        <circle cx="32" cy="32" r="32" fill="#3E8EC4" />
        <path d="M32 16 L49 29 V46 Q49 50 45 50 H19 Q15 50 15 46 V29 Z" fill="#FFFFFF" />
        <circle cx="26" cy="36" r="3.4" fill="#0D2B45" />
        <circle cx="38" cy="36" r="3.4" fill="#0D2B45" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
      <circle cx="32" cy="32" r="32" fill={onDark ? "#3E8EC4" : "#0D2B45"} />
      <path d="M27 5 L31 9 L27 13 M33 5 L37 9 L33 13" fill="none" stroke="#FF7A59" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 16 L49 29 V46 Q49 50 45 50 H19 Q15 50 15 46 V29 Z" fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="2" strokeLinejoin="round" />
      {mood === "thinking"
        ? <><circle cx="28" cy="34" r="3" fill="#0D2B45" /><circle cx="40" cy="34" r="3" fill="#0D2B45" /><path d="M28 43 H36" stroke="#FF7A59" strokeWidth="3" strokeLinecap="round" /></>
        : <><circle cx="26" cy="36" r="3" fill="#0D2B45" /><circle cx="38" cy="36" r="3" fill="#0D2B45" /><path d="M26 42 Q32 47 38 42" fill="none" stroke="#FF7A59" strokeWidth="3" strokeLinecap="round" /></>}
    </svg>
  );
}

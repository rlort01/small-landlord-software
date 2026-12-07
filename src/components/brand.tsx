import type { SVGProps } from "react";

/** "The hop": a skipping stone's three arcs ending in a coral stone. viewBox is 48x30. `tone` picks light or dark backgrounds. */
export function SkipMark({ tone = "light", ...props }: { tone?: "light" | "dark" } & SVGProps<SVGSVGElement>) {
  const first = tone === "light" ? "#0D2B45" : "#FFFFFF";
  const rest = tone === "light" ? "#3E8EC4" : "#A9DDF3";
  return (
    <svg viewBox="0 0 48 30" aria-hidden="true" {...props}>
      <path d="M2.5 22 C3.8 2.5 14.2 2.5 15.5 22" fill="none" stroke={first} strokeWidth="3.8" strokeLinecap="round" />
      <path d="M21.5 22 C22.3 9.5 28.7 9.5 29.5 22" fill="none" stroke={rest} strokeWidth="3.8" strokeLinecap="round" />
      <path d="M35 22 C35.5 14.5 38.8 14.5 39.3 22" fill="none" stroke={rest} strokeWidth="3.8" strokeLinecap="round" />
      <circle cx="44.7" cy="21.2" r="2.9" fill="#FF7A59" />
      <path d="M16 27.6 H21 M30 27.6 H34.5 M41.5 27.6 H46" stroke={rest} strokeWidth="2.2" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}

/** Icon plus "SkipPM" wordmark. "PM" is Lake on light backgrounds and Ice on dark ones. */
export function SkipLogo({ size = 28, tone = "light", className = "" }: { size?: number; tone?: "light" | "dark"; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <SkipMark tone={tone} width={size * 1.6} height={size} className="dark:hidden" />
      <SkipMark tone="dark" width={size * 1.6} height={size} className="hidden dark:block" />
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

/** Skip the assistant: the coral stone with a face, from skip-avatar*.svg. Below 32px the small version is used. */
export function SkipAvatar({ size = 32, mood = "happy" }: { size?: number; mood?: "happy" | "thinking" }) {
  if (size < 32) {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
        <ellipse cx="32" cy="33" rx="28" ry="22" fill="#FF7A59" />
        <circle cx="24" cy="31" r="4.4" fill="#0D2B45" />
        <circle cx="40" cy="31" r="4.4" fill="#0D2B45" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
      <path d="M2.5 40 C2.5 25 10.5 25 10.5 40" fill="none" stroke="#3E8EC4" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M9 47 H17" stroke="#3E8EC4" strokeWidth="2.4" strokeLinecap="round" opacity=".6" />
      <ellipse cx="38" cy="38" rx="23" ry="18" fill="#FF7A59" />
      {mood === "thinking"
        ? <><circle cx="33" cy="33" r="3.2" fill="#0D2B45" /><circle cx="47" cy="33" r="3.2" fill="#0D2B45" /><path d="M33 44 H42" stroke="#0D2B45" strokeWidth="3" strokeLinecap="round" /></>
        : <><circle cx="31" cy="35" r="3.2" fill="#0D2B45" /><circle cx="45" cy="35" r="3.2" fill="#0D2B45" /><path d="M31 42.5 Q38 48.5 45 42.5" fill="none" stroke="#0D2B45" strokeWidth="3" strokeLinecap="round" /></>}
    </svg>
  );
}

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

/** Skip the assistant: the navy house with door chevrons and eyes in the roof (skip-avatar*.svg).
 * `tile` puts it on a white rounded tile for navy headers (skip-avatar-tile.svg). "thinking" glances up. */
export function SkipAvatar({ size = 32, mood = "happy", tile = false }: { size?: number; mood?: "happy" | "thinking"; tile?: boolean }) {
  const pupil = mood === "thinking" ? { dx: 1.2, cy: 16.6 } : { dx: 0.6, cy: 18 };
  const house = (
    <>
      <path d="M24 5 L43 20 V40 Q43 43 40 43 H8 Q5 43 5 40 V20 Z" fill="#0D2B45" />
      <path d="M14 25 L21 31.5 L14 38" fill="none" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M24 25 L31 31.5 L24 38" fill="none" stroke="#FF7A59" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="18" cy="17.5" r="2.6" fill="#FFFFFF" />
      <circle cx="30" cy="17.5" r="2.6" fill="#FFFFFF" />
      <circle cx={18 + pupil.dx} cy={pupil.cy} r="1.3" fill="#0D2B45" />
      <circle cx={30 + pupil.dx} cy={pupil.cy} r="1.3" fill="#0D2B45" />
    </>
  );
  if (tile) {
    return (
      <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="flex-none">
        <rect width="512" height="512" rx="114" fill="#FFFFFF" />
        <g transform="translate(64 56) scale(8)">{house}</g>
      </svg>
    );
  }
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="flex-none">{house}</svg>;
}

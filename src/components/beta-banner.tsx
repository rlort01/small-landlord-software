/** Shown while SkipPM is in beta: payments and screening run in test mode. */
export function BetaBanner() {
  return (
    <div className="bg-brand-900 print:hidden px-4 py-2 text-center text-xs text-brand-50">
      <span className="mr-2 rounded bg-coral-500 px-1.5 py-0.5 font-semibold text-brand-900">Beta</span>
      Test mode: payments, subscriptions and tenant screening use sample data. No real money moves.
    </div>
  );
}

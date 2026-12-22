/** The beta tester guide, shared by the /guide page and the printable PDF. */
export const GUIDE_INTRO =
  "Thanks for trying SkipPM! It's property software for owners who manage their own rentals. This guide walks you through a 20-minute test drive. Nothing you do here moves real money.";

export const GUIDE_STEPS: { title: string; body: string; tip?: string }[] = [
  {
    title: "Create your account",
    body: "Go to skippm.com and choose Get started. Enter your email and a password of at least 10 characters, accept the beta terms, then click the link in the confirmation email.",
    tip: "No email after 2 minutes? Check spam, then use Send feedback to tell us.",
  },
  {
    title: "Set up your workspace",
    body: "Name your business and add your first owner or LLC. If you're not in Eastern time, pick your time zone under Settings. You can add more LLCs later under Owners & LLCs.",
  },
  {
    title: "Add a property and units",
    body: "Under Properties, add a property, then its units with market rent. Try a single-family home and a small multifamily.",
  },
  {
    title: "Take an application",
    body: "Open Applications, create a link for a vacant unit and open it in a private window. Fill it in as a pretend applicant (use made-up details). Back in SkipPM, review it, request more info, then approve or deny.",
    tip: "Screening is switched off for the beta, so no credit reports are pulled.",
  },
  {
    title: "Turn the applicant into a tenant and lease",
    body: "From an approved application choose Create tenant and lease. Finish the lease: dates, rent, deposit and late fee. On the lease page, try adding a monthly charge such as parking. Send it for e-signature to an email you control.",
  },
  {
    title: "Try the resident portal",
    body: "Invite the tenant to the portal from their tenant page using another email you own. Sign in as the tenant, make a test payment, turn on autopay and submit a maintenance request with a photo.",
  },
  {
    title: "Handle maintenance and bills",
    body: "Back as the owner, assign the request to a vendor, update its status, and record a bill. Check that it shows on the property's books under Accounting.",
  },
  {
    title: "Ask Skip",
    body: "Click the Skip button in the corner and ask things like \"Who is late this month?\" or \"What's my total rent roll?\". Skip only sees your own records.",
    tip: "Each person can ask Skip a limited number of questions per day during the beta.",
  },
  {
    title: "Tell us what you think",
    body: "Use Send feedback in the top bar any time: bugs, confusing screens, missing features, or things you liked. Screenshots or the page address help a lot.",
  },
];

export const GUIDE_GOOD_TO_KNOW = [
  "Payments, subscriptions and screening are in test mode. No real money moves and no real reports are pulled.",
  "Use made-up tenant and applicant details. Please don't enter real Social Security numbers or bank details.",
  "Data may be reset before launch. Keep your own copies of anything important.",
  "SkipPM is software only. We don't manage property or give legal advice.",
];

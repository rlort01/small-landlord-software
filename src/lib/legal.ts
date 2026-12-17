/**
 * Beta legal terms. DRAFT: pending review by Motion PMG's attorney before paid launch.
 * Bump the version whenever the text changes; sign-up records the version each person accepted.
 */
export const TERMS_VERSION = "2026-12-17.beta2";
export const LEGAL_EFFECTIVE = "December 17, 2026";
export const LEGAL_CONTACT = "hello@skippm.com";

/**
 * What an owner accepts, by a logged checkbox, before they first use document
 * templates or the AI writer. Bump the version when the text changes; everyone
 * then accepts again. The exact text accepted is stored with each acceptance.
 */
export const OWNER_DOCS_ACK_VERSION = "2026-12-17.1";
export const OWNER_DOCS_ACK_POINTS = [
  "SkipPM is record-keeping software. It is not a law firm, attorney, property manager or broker, and nothing in it is legal advice.",
  "SkipPM provides no sample leases, notices or forms. Every template and document here is written by me (with or without Skip's AI help), and I am solely responsible for its content, for whether it is lawful where my property is, and for how and when I use it.",
  "Skip's AI drafts can be wrong, incomplete or out of date, and are not checked by a lawyer. Using them is at my own risk.",
  "I am solely responsible for following every law that applies to me, including landlord-tenant, fair housing, notice, security deposit and eviction laws, and I will have a qualified attorney review documents when I need legal advice.",
  "As the Terms of Use say, I will defend and hold Motion PMG harmless from claims arising from my documents and my decisions.",
] as const;
export const OWNER_DOCS_ACK_STATEMENT = OWNER_DOCS_ACK_POINTS.map((p) => `- ${p}`).join("\n");

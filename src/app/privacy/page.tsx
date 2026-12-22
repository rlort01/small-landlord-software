import type { Metadata } from "next";
import { DocPage, H2, List, ReviewNote } from "@/components/doc-page";
import { LEGAL_CONTACT, LEGAL_EFFECTIVE, TERMS_VERSION } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy Policy · SkipPM" };

export default function PrivacyPage() {
  return (
    <DocPage title="Privacy Policy" subtitle={<>Effective {LEGAL_EFFECTIVE} · Version {TERMS_VERSION}</>}>
      <ReviewNote />
      <p>
        This policy explains what information Motion PMG collects when you use SkipPM, how we use it and the choices you have.
        Property owners using SkipPM decide what information about their tenants and applicants goes into it; for that
        information we act on the owner&apos;s behalf.
      </p>

      <H2>What we collect</H2>
      <List>
        <li><strong>Account information:</strong> your email, password (stored securely by our login provider, never visible to us), name and business details.</li>
        <li><strong>Property records you add:</strong> properties, units, leases, rent ledgers, bills, vendors, maintenance requests, documents and photos.</li>
        <li><strong>Tenant and applicant information</strong> that owners add or that applicants submit: contact details, rental and job history, income, references, uploaded documents, and only the last 4 digits of a Social Security number. We never store full Social Security numbers.</li>
        <li><strong>Usage and device information:</strong> pages visited, errors, IP address, browser type, and the date and time of actions such as consents and e-signatures.</li>
        <li><strong>Your mobile number</strong>, if you ask for text messages, and when you agreed. We don&apos;t share it for anyone&apos;s marketing.</li>
        <li><strong>Messages to Skip</strong>, our AI assistant, and the answers it gives.</li>
        <li><strong>Feedback</strong> you send us.</li>
      </List>

      <H2>How we use it</H2>
      <List>
        <li>To run SkipPM: show your records, send notices and reminders, and process applications and e-signatures.</li>
        <li>To keep accounts secure, prevent fraud and fix problems.</li>
        <li>To improve SkipPM, including from beta feedback.</li>
        <li>To meet legal obligations, such as keeping records of screening consent.</li>
      </List>
      <p>We do not sell personal information, and we do not use tenant or applicant information to market to them.</p>

      <H2>Who we share it with</H2>
      <p>We use trusted service providers who process information only to provide their service to us:</p>
      <List>
        <li>Supabase (database, file storage and login) and Vercel (hosting and anonymous page-view statistics).</li>
        <li>Resend (email delivery), and Twilio (text messages, only for people who turn them on).</li>
        <li>Anthropic (to answer questions asked of Skip; Skip only sees records the signed-in person can already see).</li>
        <li>Stripe and a bank-transfer provider for payments, and TransUnion for screening, once those go live.</li>
      </List>
      <p>We may also share information if the law requires it, to protect rights and safety, or as part of a merger or sale of our business.</p>

      <H2>Security</H2>
      <p>
        Data is encrypted in transit and at rest. Each owner&apos;s records are separated so other accounts can&apos;t see them, and
        applicants can only reach their own application through a private link. No system is perfectly secure, so please use a
        strong, unique password.
      </p>

      <H2>How long we keep it</H2>
      <p>
        We keep account data while your account is open. When you ask us to delete your account we delete or anonymize it within
        30 days, except where we must keep records longer by law (for example, screening consent and payment records).
      </p>

      <H2>Your choices</H2>
      <List>
        <li>You can view and correct most information in the app.</li>
        <li>You can ask for a copy of your data or ask us to delete it by emailing {LEGAL_CONTACT}.</li>
        <li>Tenants and applicants should contact the property owner first; we&apos;ll help the owner respond.</li>
        <li>Depending on where you live (for example California), you may have additional rights. We will honor them.</li>
      </List>

      <H2>Children</H2>
      <p>SkipPM is not for anyone under 18, and we don&apos;t knowingly collect information from children.</p>

      <H2>Changes</H2>
      <p>We&apos;ll post updates here and email you about significant changes.</p>

      <H2>Contact</H2>
      <p>Motion PMG · {LEGAL_CONTACT}</p>
    </DocPage>
  );
}

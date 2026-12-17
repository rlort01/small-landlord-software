import type { Metadata } from "next";
import { DocPage, H2, List, ReviewNote } from "@/components/doc-page";
import { LEGAL_CONTACT, LEGAL_EFFECTIVE, TERMS_VERSION } from "@/lib/legal";

export const metadata: Metadata = { title: "Beta Terms of Use · SkipPM" };

export default function TermsPage() {
  return (
    <DocPage title="Beta Terms of Use" subtitle={<>Effective {LEGAL_EFFECTIVE} · Version {TERMS_VERSION}</>}>
      <ReviewNote />
      <p>
        These terms are an agreement between you and Motion PMG (&quot;we&quot;, &quot;us&quot;), which makes SkipPM. By creating an account or
        using SkipPM you agree to them. If you use SkipPM for a company, you agree for that company too.
      </p>

      <H2>1. What SkipPM is, and what it isn&apos;t</H2>
      <p>
        SkipPM is software that helps owners who manage their own rental properties keep records, collect rent, handle applications,
        leases and maintenance. You make every decision about your properties and your tenants.
      </p>
      <List>
        <li>We are not a property manager, real estate broker, landlord, law firm, accountant or consumer reporting agency.</li>
        <li>We don&apos;t manage, inspect, maintain or show your property, and we don&apos;t act for you with tenants or vendors.</li>
        <li>Reminders, state-rule checks and answers from Skip (our AI assistant) are general information, not legal, tax or financial advice. Check with a qualified professional before relying on them.</li>
        <li>You are solely responsible for your properties, your tenants and applicants, and for following the laws that apply to you, including landlord-tenant, fair housing, security deposit, late fee, notice, eviction and tenant screening laws.</li>
      </List>

      <H2>1A. Your documents are your responsibility</H2>
      <p>
        SkipPM lets you write and store your own templates and documents, such as leases, renewals, addenda, terminations, notices
        and letters, and send them for electronic signature. We do not provide sample or form documents, and we do not review,
        approve or check any document for legal sufficiency.
      </p>
      <List>
        <li>Every template and document in your account is created by you, even when Skip helped draft it. You alone decide what it says and whether, when and how to use or serve it.</li>
        <li>Skip&apos;s drafts are produced by artificial intelligence. They can be wrong, incomplete, out of date or unsuitable for your state, city or situation, and no lawyer checks them. You use them entirely at your own risk.</li>
        <li>Using SkipPM, its templates or Skip does not create an attorney-client relationship or any other professional relationship with us.</li>
        <li>Before you first use templates or Skip&apos;s writing help, we ask you to confirm these points, and we keep a record of that confirmation.</li>
      </List>

      <H2>2. This is a beta</H2>
      <p>
        SkipPM is in an early test. Features may change, break or be removed, and data may be reset with notice. During the beta,
        payments, subscriptions and tenant screening run in test mode with sample data: no real money moves and no real credit
        reports are pulled. Don&apos;t rely on SkipPM as your only record of anything important during the beta. Keep your own copies.
      </p>

      <H2>3. Your account</H2>
      <List>
        <li>You must be at least 18 and give accurate information.</li>
        <li>Keep your password private. You are responsible for activity in your account.</li>
        <li>Tell us right away at {LEGAL_CONTACT} if you think someone else has used your account.</li>
      </List>

      <H2>4. Your data</H2>
      <p>
        You own the information you put into SkipPM, including information about your tenants and applicants. You give us
        permission to store and process it only to run and improve SkipPM for you. You confirm you have the right to give us that
        information, and that you will use applicant and tenant information only for lawful purposes. Our{" "}
        <a href="/privacy" className="text-brand-700 underline">Privacy Policy</a> explains how we handle it.
      </p>

      <H2>5. Acceptable use</H2>
      <p>Don&apos;t use SkipPM to:</p>
      <List>
        <li>discriminate against anyone in violation of fair housing or other laws;</li>
        <li>request or use a consumer report without a permissible purpose and the applicant&apos;s consent;</li>
        <li>send spam, harass anyone, or upload anything unlawful or harmful;</li>
        <li>break, probe or overload the service, or access data that isn&apos;t yours.</li>
      </List>

      <H2>6. Payments and screening (when live)</H2>
      <p>
        When live payments and screening launch, they will be handled by third-party providers (such as Stripe for card payments and
        subscriptions, a bank-transfer provider for ACH, and TransUnion for screening) under their own terms, which you will need to
        accept. We never hold your rent or deposits. Screening reports come from the consumer reporting agency, not from us.
      </p>

      <H2>7. Fees</H2>
      <p>The beta is free. Before any paid plan starts, we&apos;ll tell you the price and you&apos;ll choose whether to subscribe.</p>

      <H2>8. Feedback</H2>
      <p>If you send us ideas or feedback, we may use them to improve SkipPM without owing you anything.</p>

      <H2>9. Ending your use</H2>
      <p>
        You can stop using SkipPM at any time and ask us to delete your account. We may suspend or end access if you break these
        terms or to protect others. We&apos;ll give you a reasonable chance to export your data unless the law or safety prevents it.
      </p>

      <H2>10. Disclaimers</H2>
      <p>
        SkipPM is provided &quot;as is&quot; and &quot;as available&quot; during the beta, without warranties of any kind, including fitness for a
        particular purpose, accuracy or uninterrupted service, to the fullest extent the law allows.
      </p>

      <H2>11. Limit of liability</H2>
      <p>
        To the fullest extent the law allows, we are not liable for indirect, incidental, special, consequential or punitive damages,
        or for lost profits, rent, data or goodwill, and we are not liable for the content, legality or use of any template or
        document you create, store or send with SkipPM, or for any decision you make about a property, tenant or applicant. Our total
        liability for all claims about SkipPM is limited to the greater of the fees you paid us in the 12 months before the claim or $100.
      </p>

      <H2>12. Indemnity</H2>
      <p>
        You agree to defend, indemnify and hold harmless Motion PMG and its owners, employees and contractors from all claims, losses,
        fines, damages and costs (including reasonable attorneys&apos; fees) brought by anyone, including tenants, applicants, vendors and
        government agencies, that arise from: your use of SkipPM; any template or document you create, store, send or rely on,
        including ones drafted with Skip; your decisions about your properties, tenants or applicants; or your breaking these terms
        or the law.
      </p>

      <H2>13. Disputes: arbitration and class action waiver</H2>
      <p>
        Please read this section carefully: it affects how disputes are resolved. Except for claims that qualify for small claims
        court, you and we agree to resolve any dispute about SkipPM or these terms by final, binding individual arbitration
        administered by the American Arbitration Association under its Consumer or Commercial Arbitration Rules, as applicable,
        rather than in court. You and we each waive the right to a jury trial and to bring or join any class, collective or
        representative action. You may opt out of this section by emailing {LEGAL_CONTACT} within 30 days of first accepting these
        terms. If the class action waiver is found unenforceable for a claim, that claim must be heard in court, not in arbitration.
      </p>

      <H2>14. Changes and general terms</H2>
      <p>
        We may update these terms. If a change is significant we&apos;ll email you before it takes effect, and continuing to use SkipPM
        means you accept it. These terms are governed by the laws of the state where Motion PMG is organized, without regard to
        conflict-of-law rules. If part of these terms is unenforceable, the rest still applies.
      </p>

      <H2>15. Contact</H2>
      <p>Questions? Email {LEGAL_CONTACT}.</p>
    </DocPage>
  );
}

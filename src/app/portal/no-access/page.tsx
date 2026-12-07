import { Card, PageHeader } from "@/components/ui";

export default function NoAccess() {
  return (
    <>
      <PageHeader title="We couldn't find your lease" />
      <Card className="max-w-lg">
        <p className="text-sm">
          Your account isn&apos;t linked to a lease yet. Make sure you confirmed your email address, and that it matches the
          email your landlord has on file. If it still doesn&apos;t work, ask your landlord to check your email in their records
          and send the portal invite again.
        </p>
      </Card>
    </>
  );
}

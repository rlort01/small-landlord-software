import { Card, EmptyState, Table, Td } from "@/components/ui";

export interface SignatureRow { id: string; signer_kind: string; signed_name: string; signed_at: string; ip_address: string | null }

/** Audit trail of signatures on a lease document. */
export function SignaturesList({ signatures }: { signatures: SignatureRow[] }) {
  return (
    <Card title="Signatures">
      <Table head={["Name", "Role", "Signed", "IP address"]} empty={!signatures.length && <EmptyState>No signatures yet.</EmptyState>}>
        {signatures.map((s) => (
          <tr key={s.id}>
            <Td className="font-medium">{s.signed_name}</Td>
            <Td className="capitalize">{s.signer_kind === "owner" ? "Landlord" : "Tenant"}</Td>
            <Td>{new Date(s.signed_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</Td>
            <Td className="text-zinc-500">{s.ip_address ?? "—"}</Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

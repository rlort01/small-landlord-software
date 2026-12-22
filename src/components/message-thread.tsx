import { ActionForm } from "@/components/action-form";
import { Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/forms";

export interface Message { id: string; sender: "owner" | "tenant"; body: string; created_at: string; read_at: string | null }

const when = (iso: string, timeZone: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" });

/** A conversation, oldest first, with a reply box. `me` is the side viewing it. */
export function MessageThread({ messages, me, tenantId, action, otherName, timeZone }: {
  messages: Message[]; me: "owner" | "tenant"; tenantId: string; otherName: string; timeZone: string;
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
}) {
  return (
    <div className="space-y-4">
      {messages.length ? (
        <ol className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
          {messages.map((m) => {
            const mine = m.sender === me;
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${mine ? "bg-brand-700 text-white" : "bg-tan text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100"}`}>
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  <p className={`mt-1 text-[11px] ${mine ? "text-brand-100" : "text-zinc-500"}`}>{mine ? "You" : otherName} · {when(m.created_at, timeZone)}{mine && m.read_at ? " · Read" : ""}</p>
                </div>
              </li>
            );
          })}
        </ol>
      ) : <p className="text-sm text-zinc-500">No messages yet.</p>}
      <ActionForm action={action} submitLabel="Send message">
        <input type="hidden" name="tenant_id" value={tenantId} />
        <Textarea name="body" rows={3} required maxLength={5000} placeholder={`Write to ${otherName}…`} aria-label="Message" />
      </ActionForm>
    </div>
  );
}

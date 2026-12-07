/** Splits Skip's reply into plain text and in-app links. Only same-site paths become links. */
export type ReplyPart = { text: string; href?: string };

const LINK = /\[([^\]\n]{1,120})\]\((\/[A-Za-z0-9/_\-?=&.%]*)\)/g;

export function replyParts(reply: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  let last = 0;
  for (const m of reply.matchAll(LINK)) {
    const href = m[2];
    if (href.startsWith("//")) continue;
    if (m.index > last) parts.push({ text: reply.slice(last, m.index) });
    parts.push({ text: m[1], href });
    last = m.index + m[0].length;
  }
  if (last < reply.length) parts.push({ text: reply.slice(last) });
  return parts;
}

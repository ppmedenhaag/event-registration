// Display helpers for provider delivery reports (Resend webhook), shared by the admin pages. Browser-safe.

/**
 * "Permanent · General · The recipient's email provider sent a hard bounce message, but ... list. Sending ..."
 * -> "Permanent · General · The recipient's email provider sent a hard bounce message, but didn't specify the reason for the hard bounce."
 * Keeps the type/subtype and only the FIRST sentence of the message, capped at `max` characters on a word boundary.
 * The full text belongs in a tooltip (title attribute).
 */
export function shortDeliveryDetail(detail: string | null | undefined, max = 140): string {
  if (!detail) return "";
  const parts = detail.split(" · ");
  const head = parts.length > 2 ? parts.slice(0, 2).join(" · ") : "";
  const message = parts.length > 2 ? parts.slice(2).join(" · ") : detail;
  const first = (message.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? message).trim();
  const short = first.length > max ? `${first.slice(0, max).replace(/\s+\S*$/, "")}…` : first;
  return head ? `${head} · ${short}` : short;
}

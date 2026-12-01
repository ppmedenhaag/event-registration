// Guest-list search of the check-in app (browser-safe, no server imports).
import type { ScannerGuestGroup } from "./checkin.server";

/** Lower case, accents removed: "Anggraini Smít" matches "anggraini smit". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("id");

/** Every word of the query must appear in the name or the organisation. Counts are always for the whole organisation. */
export function matchGuests(groups: ScannerGuestGroup[], query: string): (ScannerGuestGroup & { inside: number; total: number })[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return groups
    .map((g) => {
      const org = fold(g.org);
      const counts = { inside: g.members.filter((m) => m.insideAt).length, total: g.members.length };
      const members = words.length ? g.members.filter((m) => words.every((w) => fold(m.name).includes(w) || org.includes(w))) : g.members;
      return { ...g, ...counts, members };
    })
    .filter((g) => g.members.length > 0);
}

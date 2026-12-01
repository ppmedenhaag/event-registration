// Invited guests (tamu undangan): pure helpers shared by the admin page and the server (no server imports).
import { AGE_GROUPS, type AgeGroup } from "./format";

/** The registrations table allows 1..8 people per registration (CHECK constraint): split a bigger organisation. */
export const GUEST_MAX_PER_GROUP = 8;
const MAX_NAME = 120;

export type GuestResult = { ok: true; message: string } | { ok: false; message: string };

export interface GuestLine {
  name: string;
  ageGroup: AgeGroup;
}

const AGE_MARKER = new RegExp(`\\s*\\((${AGE_GROUPS.join("|")})\\)\\s*$`, "i");

/**
 * One name per line. Leading bullets / numbering are dropped ("* ", "- ", "1. "); a trailing "(remaja)", "(anak)",
 * "(balita)" or "(dewasa)" sets the age group (default dewasa).
 */
export function parseGuestLines(text: string): { ok: true; lines: GuestLine[] } | { ok: false; message: string } {
  const lines: GuestLine[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    let name = raw.replace(/^\s*(?:[*\-•·]|\d+[.)])\s*/, "").trim();
    if (!name) continue;
    let ageGroup: AgeGroup = "dewasa";
    const m = name.match(AGE_MARKER);
    if (m) {
      ageGroup = m[1].toLowerCase() as AgeGroup;
      name = name.slice(0, m.index).trim();
    }
    name = name.replace(/\s+/g, " ");
    if (!name) continue;
    if (name.length > MAX_NAME) return { ok: false, message: `Nama terlalu panjang (maks. ${MAX_NAME} karakter): ${name.slice(0, 30)}…` };
    const key = nameKey(name);
    if (seen.has(key)) return { ok: false, message: `Nama ganda dalam satu kelompok: ${name}.` };
    seen.add(key);
    lines.push({ name, ageGroup });
  }
  if (lines.length === 0) return { ok: false, message: "Isi minimal satu nama (satu nama per baris)." };
  if (lines.length > GUEST_MAX_PER_GROUP) {
    return {
      ok: false,
      message: `Maksimal ${GUEST_MAX_PER_GROUP} orang per kelompok (${lines.length} diisi). Bagi menjadi dua kelompok, misalnya "Nama #1" dan "Nama #2".`,
    };
  }
  return { ok: true, lines };
}

/** The text an admin edits: one name per line, age marker only when not dewasa. */
export function formatGuestLines(members: { full_name: string; age_group: string }[]): string {
  return members.map((m) => (m.age_group === "dewasa" ? m.full_name : `${m.full_name} (${m.age_group})`)).join("\n");
}

export const nameKey = (name: string) => name.normalize("NFKC").toLocaleLowerCase("id").replace(/\s+/g, " ").trim();


export interface GuestMember {
  id: string;
  full_name: string;
  age_group: AgeGroup;
  position: number;
  checked_in_at: string | null;
}

export interface GuestGroup {
  id: string;
  org: string;
  created_at: string;
  members: GuestMember[];
}

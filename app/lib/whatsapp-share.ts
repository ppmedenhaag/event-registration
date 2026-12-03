// "QR untuk WhatsApp" on the admin registration page: when the email cannot reach a registrant, panitia send the QR
// images by WhatsApp themselves. Pure helpers (browser-safe): the chat link and the suggested message text.
import { wristbandFor } from "./email/event-reminder-content";
import { AGE_GROUP_SHORT } from "./format";

/**
 * wa.me link for a stored WhatsApp number, or null when the country is unknown.
 * "+31 6 1234 5678" / "0031..." -> international; "06xxxxxxxx" (10 digits) = Dutch mobile -> 316...;
 * any other number starting with 0 has no country code, so no link (panitia dial it by hand).
 */
export function whatsappLink(raw: string | null | undefined, text?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("06") && digits.length === 10) digits = `31${digits.slice(1)}`;
  else if (digits.startsWith("0")) return null;
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export interface ShareTicket {
  position: number;
  full_name: string;
  age_group: string;
}

export interface ShareEvent {
  title: string;
  speaker: string | null;
  /** Already formatted for display (Europe/Amsterdam). */
  dateLong: string;
  opens: string;
  programmeStart: string;
  place: string | null;
}

/** One line per ticket, in the same order as the images: "1. Siti Aminah (Dewasa), gelang biru". */
export function ticketLine(t: ShareTicket): string {
  const band = wristbandFor(t.age_group);
  return `${t.position}. ${t.full_name} (${AGE_GROUP_SHORT[t.age_group] ?? t.age_group})${band ? `, gelang ${band.name}` : ""}`;
}

/** Suggested WhatsApp text that goes with the QR images. WhatsApp formatting: *bold*. */
export function whatsappQrMessage(a: {
  registrantName: string;
  event: ShareEvent;
  tickets: ShareTicket[];
  contact: string;
  emailProblem: boolean;
}): string {
  const e = a.event;
  // "dr. Aisah Dahlan, MKM., CCHt., CI." -> "dr. Aisah Dahlan" (same as the email subjects).
  const speaker = (e.speaker ?? "").split(",")[0].trim();
  const what = speaker ? `Kajian bersama ${speaker}` : e.title;
  const lines = [
    `Assalamu'alaikum warahmatullahi wabarakatuh, Bapak/Ibu ${a.registrantName}.`,
    "",
    a.emailProblem
      ? `Email kami tidak dapat terkirim ke alamat email Bapak/Ibu, sehingga kode QR untuk *${what}* kami kirimkan melalui WhatsApp.`
      : `Berikut kode QR untuk *${what}*.`,
    "",
    `📅 ${e.dateLong}`,
    `🕗 Registrasi mulai ${e.opens}, acara dimulai ${e.programmeStart} CET`,
    ...(e.place ? [`📍 ${e.place}`] : []),
    "",
    `*Kode QR (${a.tickets.length} gambar, 1 per peserta):*`,
    ...a.tickets.map(ticketLine),
    "",
    "Mohon simpan gambar-gambar ini dan tunjukkan di meja registrasi. Setiap kode QR hanya berlaku untuk satu peserta.",
    "",
    `Jika ada pertanyaan, silakan hubungi panitia di ${a.contact}.`,
    "",
    "Panitia Kajian PPME Den Haag",
  ];
  return lines.join("\n");
}

/** Download name for one QR image: "QR-1-Siti-Aminah.png" (ASCII only, safe in every OS and in WhatsApp). */
export function qrFileName(t: { position: number; full_name: string }): string {
  const name = t.full_name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `QR-${t.position}${name ? `-${name}` : ""}.png`;
}

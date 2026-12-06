// Invitation to the anonymous post-event feedback (umpan balik), Dec 2026. Sent ONLY to registrations that ticked
// "informasi kegiatan berikutnya" (marketing_opt_in = 1) and attended; that consent is about future activities, so the
// email also says that PPME will announce its next activities.
//
// ANONYMITY: every recipient gets the SAME link. The five rating buttons link to `?nilai=1..5` (the same five URLs for
// everyone), which only preselects that score on the form. Nothing in a link identifies the recipient; the salutation
// with their name exists only inside their own email.
//
// Mobile first like every email here (.claude/skills/email-templates): inline styles = phone layout, tables only, every
// text element styled inline, no images except our own logo. The hero is a solid brand-blue table cell (bgcolor), so it
// renders in Outlook too.

import { FEEDBACK_RATINGS, speakerShort } from "../feedback";
import { formatHijriDate, formatLongDate } from "../format";
import { BRAND, BRAND_DARK, FONT, buttonLink, emailShell, escapeHtml, para } from "./layout";

export interface FeedbackInviteArgs {
  event: { title: string; speaker: string | null; theme: string | null; starts_at: string };
  registrantName: string;
  /** Absolute URL of the public feedback page (the same for every recipient). */
  feedbackUrl: string;
  contact: string;
  origin?: string;
  /** Origin the face/thumb PNGs are loaded from (default `origin`; EMAIL_ASSET_URL in production, as for the reminder). */
  assetOrigin?: string;
}

export function feedbackInviteSubject(event: FeedbackInviteArgs["event"]) {
  return `Bagaimana kesan Anda tentang kajian bersama ${speakerShort(event.speaker)}?`;
}

const PREHEADER =
  "Dua menit saja: beri penilaian, masukan untuk panitia, dan pesan untuk pemateri. Anonim, tanpa nama atau email.";

const BLUE_BG = "#F0F5FC";
const BLUE_LINE = "#C7D8F0";

const table = (rows: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${style}">${rows}</table>`;

const withRating = (url: string, rating: number) => `${url}${url.includes("?") ? "&" : "?"}nilai=${rating}`;

/** Solid brand band between the logo row and the title: event, date, theme and speaker. */
function hero(a: FeedbackInviteArgs) {
  const hijri = formatHijriDate(a.event.starts_at);
  const date = `${formatLongDate(a.event.starts_at)}${hijri ? ` &middot; ${escapeHtml(hijri)}` : ""}`;
  const theme = a.event.theme?.trim();
  return table(
    `<tr><td class="px" bgcolor="${BRAND}" style="padding:28px 20px 26px 20px;background-color:${BRAND};">` +
      `<p style="margin:0 0 12px 0;font-family:${FONT};font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#BFD3EE;">${escapeHtml(a.event.title)}</p>` +
      (theme
        ? `<p style="margin:0 0 14px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:30px;font-style:italic;color:#FFFFFF;">&ldquo;${escapeHtml(theme)}&rdquo;</p>`
        : "") +
      `<p style="margin:0;font-family:${FONT};font-size:14px;line-height:22px;font-weight:600;color:#FFFFFF;">${escapeHtml(a.event.speaker ?? "")}</p>` +
      `<p style="margin:2px 0 0 0;font-family:${FONT};font-size:13px;line-height:20px;color:#BFD3EE;">${date}</p>` +
      `</td></tr>`,
    `background-color:${BRAND};border-bottom:3px solid ${BRAND_DARK};`,
  );
}

/**
 * Scale line above the faces (design T2): thumbs-down "Kurang" on the left, thumbs-up "Baik" on the right, a thin line
 * between. Without an image origin the thumbs are left out and the words remain.
 */
function scaleLine(img: string | null) {
  const thumb = (name: string) =>
    img ? `<img src="${escapeHtml(`${img}/email/${name}.png`)}" width="18" height="18" alt="" style="display:inline-block;width:18px;height:18px;border:0;vertical-align:middle;">` : "";
  const word = (text: string, color: string) =>
    `<span style="font-family:${FONT};font-size:12px;line-height:18px;font-weight:600;color:${color};vertical-align:middle;">${text}</span>`;
  return table(
    `<tr>` +
      `<td style="white-space:nowrap;padding:0 8px 0 0;">${thumb("thumb-down")}${img ? "&nbsp;" : ""}${word("Kurang", "#64748B")}</td>` +
      `<td width="100%" style="padding:0;">${table(`<tr><td height="2" style="height:2px;line-height:2px;font-size:0;background-color:#B3CAE3;">&nbsp;</td></tr>`)}</td>` +
      `<td style="white-space:nowrap;padding:0 0 0 8px;">${word("Baik", BRAND_DARK)}${img ? "&nbsp;" : ""}${thumb("thumb-up")}</td>` +
      `</tr>`,
    "margin:0 0 10px 0;",
  );
}

/**
 * Five tappable face buttons (PNG copies of the web form's faces, public/email/rating-N.png); each opens the form with
 * that score already selected. The label stays as text and the image alt carries the score, so the row still works
 * when images are blocked. Without an image origin it falls back to the numbers.
 */
function ratingRow(url: string, img: string | null) {
  const cells = FEEDBACK_RATINGS.map(
    (r, i) =>
      `<td width="20%" align="center" valign="top" style="padding:0 ${i === FEEDBACK_RATINGS.length - 1 ? 0 : 3}px 0 ${i === 0 ? 0 : 3}px;">` +
      `<a href="${escapeHtml(withRating(url, r.value))}" target="_blank" style="display:block;padding:12px 2px 10px 2px;background-color:#FFFFFF;border:1px solid ${BLUE_LINE};text-decoration:none;">` +
      (img
        ? `<img src="${escapeHtml(`${img}/email/rating-${r.value}.png`)}" width="44" height="44" alt="${r.value}" style="display:block;margin:0 auto;width:44px;height:44px;border:0;font-family:${FONT};font-size:20px;line-height:44px;font-weight:700;color:${BRAND_DARK};text-align:center;">`
        : `<span style="display:block;font-family:${FONT};font-size:22px;line-height:28px;font-weight:700;color:${BRAND_DARK};">${r.value}</span>`) +
      `<span style="display:block;margin-top:6px;font-family:${FONT};font-size:12px;line-height:15px;color:#475569;">${escapeHtml(r.label)}</span>` +
      `</a></td>`,
  ).join("");
  return table(
    `<tr><td style="padding:18px 14px 16px 14px;">` +
      `<p style="margin:0 0 14px 0;font-family:${FONT};font-size:15px;line-height:22px;font-weight:700;color:#0F172A;text-align:center;">Secara keseluruhan, bagaimana kesan Anda?</p>` +
      scaleLine(img) +
      table(`<tr>${cells}</tr>`, "table-layout:fixed;") +
      `<p style="margin:12px 0 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:#64748B;text-align:center;">Ketuk salah satu wajah untuk membuka formulir.</p>` +
      `</td></tr>`,
    `margin:20px 0 6px 0;background-color:${BLUE_BG};border:1px solid ${BLUE_LINE};`,
  );
}

/** What the form asks: three numbered rows. */
function questions(speaker: string) {
  const items = [
    ["Kesan Anda", "Penilaian dari 1 (sangat kurang) sampai 5 (sangat baik)."],
    ["Masukan untuk panitia", "Apa yang sudah baik, dan apa yang sebaiknya kami perbaiki. Opsional."],
    [`Pesan untuk ${speaker}`, "Ungkapan terima kasih, kesan, atau harapan Anda; akan kami sampaikan kepada beliau. Opsional."],
  ];
  return table(
    items
      .map(
        ([title, text], i) =>
          `<tr>` +
          `<td width="40" valign="top" style="padding:${i === 0 ? 0 : 14}px 0 0 0;">` +
          table(
            `<tr><td align="center" width="28" height="28" bgcolor="${BRAND}" style="width:28px;height:28px;background-color:${BRAND};font-family:${FONT};font-size:13px;line-height:28px;font-weight:700;color:#FFFFFF;">${i + 1}</td></tr>`,
            "width:28px;",
          ) +
          `</td>` +
          `<td valign="top" style="padding:${i === 0 ? 0 : 14}px 0 0 0;font-family:${FONT};">` +
          `<p style="margin:3px 0 2px 0;font-family:${FONT};font-size:14px;line-height:22px;font-weight:700;color:#0F172A;">${escapeHtml(title)}</p>` +
          `<p style="margin:0;font-family:${FONT};font-size:14px;line-height:22px;color:#475569;">${escapeHtml(text)}</p>` +
          `</td></tr>`,
      )
      .join(""),
    "margin:4px 0 18px 0;",
  );
}

/** Neutral note: the survey is anonymous. */
function anonymityNote() {
  return table(
    `<tr><td style="padding:14px 16px;font-family:${FONT};">` +
      `<p style="margin:0 0 4px 0;font-family:${FONT};font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#475569;">Anonim</p>` +
      `<p style="margin:0;font-family:${FONT};font-size:13px;line-height:21px;color:#334155;">Formulir tidak menanyakan nama atau email, dan jawaban Anda tidak dihubungkan dengan pendaftaran. Tautan ini sama untuk semua peserta. Mohon tidak menuliskan nama atau data pribadi di kolom isian.</p>` +
      `</td></tr>`,
    "margin:6px 0 18px 0;background-color:#F8FAFC;border-left:3px solid #94A3B8;",
  );
}

/** The small print under the card: why this email arrived and how to stop further emails. */
function whyNote(contact: string) {
  return (
    `Anda menerima email ini karena saat mendaftar Anda bersedia menerima informasi kegiatan PPME Den Haag. ` +
    `Tidak ingin menerima email lagi? Balas email ini dengan kata &ldquo;berhenti&rdquo; atau kirim email ke ` +
    `<a href="mailto:${escapeHtml(contact)}" style="color:#475569;text-decoration:underline;">${escapeHtml(contact)}</a>.`
  );
}

export function feedbackInviteEmail(a: FeedbackInviteArgs): { subject: string; html: string; text: string } {
  const speaker = speakerShort(a.event.speaker);
  const subject = feedbackInviteSubject(a.event);
  const body =
    para(`Yth. Bapak/Ibu ${escapeHtml(a.registrantName)},`, "0 0 12px 0") +
    para(
      `Terima kasih telah hadir bersama keluarga pada <strong style="color:#0F172A;">${escapeHtml(a.event.title)}</strong> ` +
        `bersama ${escapeHtml(speaker)}. Semoga ilmu yang kita terima bersama menjadi berkah dan bermanfaat bagi keluarga Anda.`,
    ) +
    para(
      `Agar kegiatan berikutnya lebih baik lagi, kami ingin mendengar kesan Anda. Mengisinya hanya sekitar <strong style="color:#0F172A;">dua menit</strong>.`,
    ) +
    ratingRow(a.feedbackUrl, (a.assetOrigin ?? a.origin)?.replace(/\/$/, "") || null) +
    table(`<tr><td align="center" style="padding:14px 0 4px 0;">${buttonLink("Isi formulir umpan balik", a.feedbackUrl)}</td></tr>`) +
    `<p style="margin:22px 0 10px 0;font-family:${FONT};font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#64748B;">Yang kami tanyakan</p>` +
    questions(speaker) +
    anonymityNote() +
    para(
      `Insya Allah kami akan mengabarkan kegiatan PPME Den Haag berikutnya kepada Anda. Jazakumullahu khairan atas kehadiran dan masukan Anda.`,
      "0 0 4px 0",
    );
  const html = emailShell({
    subject,
    label: "Umpan balik",
    eyebrow: "Terima kasih telah hadir",
    title: "Bagaimana kesan Anda?",
    preheader: PREHEADER,
    body,
    origin: a.origin,
    contact: a.contact,
    hero: hero(a),
    footerNote: whyNote(a.contact),
  });
  return { subject, html, text: feedbackInvitePlainText(a) };
}

function feedbackInvitePlainText(a: FeedbackInviteArgs): string {
  const speaker = speakerShort(a.event.speaker);
  return [
    "Assalamu'alaikum warahmatullahi wabarakatuh,",
    "",
    `Yth. Bapak/Ibu ${a.registrantName},`,
    "",
    `Terima kasih telah hadir bersama keluarga pada ${a.event.title} bersama ${speaker}. Semoga ilmu yang kita terima bersama menjadi berkah dan bermanfaat bagi keluarga Anda.`,
    "",
    "Agar kegiatan berikutnya lebih baik lagi, kami ingin mendengar kesan Anda. Mengisinya hanya sekitar dua menit:",
    a.feedbackUrl,
    "",
    "YANG KAMI TANYAKAN",
    "1. Kesan Anda: penilaian dari 1 (sangat kurang) sampai 5 (sangat baik).",
    "2. Masukan untuk panitia (opsional).",
    `3. Pesan untuk ${speaker} (opsional); akan kami sampaikan kepada beliau.`,
    "",
    "Anonim: formulir tidak menanyakan nama atau email, dan jawaban Anda tidak dihubungkan dengan pendaftaran. Tautan ini sama untuk semua peserta.",
    "",
    "Insya Allah kami akan mengabarkan kegiatan PPME Den Haag berikutnya kepada Anda. Jazakumullahu khairan atas kehadiran dan masukan Anda.",
    "",
    "Wassalamu'alaikum warahmatullahi wabarakatuh,",
    "Panitia Kajian PPME Den Haag",
    "",
    "--",
    `Anda menerima email ini karena saat mendaftar Anda bersedia menerima informasi kegiatan PPME Den Haag. Tidak ingin menerima email lagi? Balas email ini dengan kata "berhenti" atau kirim email ke ${a.contact}.`,
  ].join("\n");
}

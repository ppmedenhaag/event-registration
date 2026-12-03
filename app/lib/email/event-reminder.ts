// Final reminder email ("pengingat akhir", 5 Dec 2026): three test designs over ONE text (event-reminder-content.ts).
//   A  "Ringkas & visual"            checklist, date block, timeline, numbered steps, grouped rules (recommended)
//   B  "Utuh sesuai draft"            the committee's draft as one continuous block, QR codes after it
//   C  "Tiket dulu + tanya jawab"     an e-ticket per participant first, then the details as questions and answers
// Mobile first like every email here (.claude/skills/email-templates): the inline styles are the phone layout, tables
// only, every text element styled inline, QR codes as CID images, poster/map/logo from our own domain (or CID when
// the images are attached for local test sends).

import { EVENT_TZ, formatHijriDate, formatTime } from "../format";
import { GUEST, REMINDER, plain, rich, wristbandFor, type Wristband } from "./event-reminder-content";
import { locationText } from "./calendar";
import { BRAND, BRAND_DARK, FONT, emailShell, escapeHtml, heading, para } from "./layout";
import { infaqSection } from "./templates";

export const REMINDER_VARIANTS = ["a", "b", "c"] as const;
export type ReminderVariant = (typeof REMINDER_VARIANTS)[number];
export const isReminderVariant = (v: unknown): v is ReminderVariant => REMINDER_VARIANTS.includes(v as ReminderVariant);
/** Designs offered on the admin page (preview, test sends, approval). B switched off 2 Dec; its layout code stays. */
export const ENABLED_VARIANTS: readonly ReminderVariant[] = ["a", "c"];
export const VARIANT_LABEL: Record<ReminderVariant, string> = {
  a: "A · Ringkas & visual",
  b: "B · Utuh sesuai draft",
  c: "C · Tiket dulu + tanya jawab",
};

export interface ReminderEvent {
  title: string;
  speaker: string | null;
  theme: string | null;
  starts_at: string;
  ends_at: string;
  info_url?: string | null;
  location_name?: string | null;
  location_address?: string | null;
  location_map_url?: string | null;
  infaq_url?: string | null;
}

export interface ReminderParticipant {
  name: string;
  /** Code: balita | anak | remaja | dewasa. */
  ageGroup: string;
  /** Content-ID of the attached QR image. */
  cid: string;
}

/** Image sources (absolute URL or "cid:..."); null = left out. */
export interface ReminderImages {
  poster: string | null;
  map: string | null;
  /** Link target for "full size" (a web URL; omitted when the map is only attached). */
  mapFull: string | null;
  logo?: string;
}

export interface ReminderArgs {
  variant: ReminderVariant;
  event: ReminderEvent;
  registrantName: string;
  participants: ReminderParticipant[];
  calendar?: { google: string; outlook: string };
  contact: string;
  origin?: string;
  images: ReminderImages;
  /** Test send: yellow banner at the top and "[TES X v·xxxx]" in front of the subject. */
  test?: { version: string };
}

const AGE_LABEL: Record<string, string> = { balita: "Balita", anak: "Anak", remaja: "Remaja", dewasa: "Dewasa" };

interface MapText {
  title: string;
  alt: string;
  caption: string;
  fullSize: string;
}
/** The map section is optional: with `map` commented out in event-reminder-content.ts, no design shows it (nor its image). */
export const MAP_TEXT: MapText | undefined = (REMINDER as { map?: MapText }).map;

interface MediaText {
  title: string;
  lead: string;
  text: string;
  question: string;
}
/** Documentation / live stream notice; optional the same way as the map. */
export const MEDIA_TEXT: MediaText | undefined = (REMINDER as { media?: MediaText }).media;

// ------------------------------------------------------------------------------------------------ text helpers

const weekday = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeZone: EVENT_TZ, weekday: "long" }).format(new Date(iso));
const dayMonthYear = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", { timeZone: EVENT_TZ, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", { timeZone: EVENT_TZ, day: "numeric", month: "long" }).format(new Date(iso));

/** "dr. Aisah Dahlan, MKM., CCHt., CI." -> "dr. Aisah Dahlan". */
const shortName = (speaker: string | null) => (speaker ?? "").split(",")[0].trim();

type Vars = Record<string, string>;
/** Fill {placeholders} in already-escaped HTML with escaped values. */
const fillHtml = (html: string, vars: Vars) => html.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? escapeHtml(vars[k]) : m));
const fillText = (text: string, vars: Vars) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
/** Content string -> HTML (bold/italic markers, placeholders). */
const r = (text: string, vars: Vars) => fillHtml(rich(text), vars);
/** Content string -> plain text. */
const t = (text: string, vars: Vars) => fillText(plain(text), vars);

// ------------------------------------------------------------------------------------------------ building blocks

const MUTED = "#475569";
const INK = "#0F172A";
const LINE = "#E2E8F0";
const BLUE_LINE = "#C7D8F0";
const BLUE_BG = "#F0F5FC";

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${style ? ` style="${style}"` : ""}>${inner}</table>`;

const text = (html: string, size = 15, line = 24, color = "#334155", extra = "") =>
  `font-family:${FONT};font-size:${size}px;line-height:${line}px;color:${color};${extra}`;

/** Section title with a small blue label above (A and C) or the plain heading (B). */
const sectionTitle = (title: string) =>
  `<p style="margin:34px 0 4px 0;${text("", 11, 16, BRAND, "font-weight:700;letter-spacing:1.6px;text-transform:uppercase;")}">${escapeHtml(title)}</p>` +
  `<div style="height:2px;line-height:2px;font-size:2px;width:32px;background-color:${BRAND};margin:0 0 14px 0;">&nbsp;</div>`;

/** Theme quote with the blue bar. */
const quote = (html: string) =>
  table(
    `<tr><td style="padding:6px 0 6px 14px;border-left:3px solid ${BRAND};${text("", 18, 26, INK, "font-weight:700;")}">${html}</td></tr>`,
    "margin:6px 0 16px 0;",
  );

/** Light-blue box with ✓ rows. */
const checklistBox = (title: string, items: string[]) =>
  table(
    `<tr><td style="padding:16px 16px 6px 16px;">` +
      `<p style="margin:0 0 10px 0;${text("", 11, 16, BRAND_DARK, "font-weight:700;letter-spacing:1.4px;text-transform:uppercase;")}">${escapeHtml(title)}</p>` +
      table(
        items
          .map(
            (i) =>
              `<tr><td width="24" valign="top" style="padding:0 0 10px 0;${text("", 15, 22, BRAND, "font-weight:700;")}">&#10003;</td>` +
              `<td valign="top" style="padding:0 0 10px 0;${text("", 15, 22, "#1E3A5F")}">${i}</td></tr>`,
          )
          .join(""),
      ) +
      `</td></tr>`,
    `margin:20px 0 8px 0;background-color:${BLUE_BG};border:1px solid ${BLUE_LINE};`,
  );

/** Full-width bulletproof button (the table cell carries the colour, so Outlook shows it too). */
const fullButton = (label: string, href: string) =>
  table(
    `<tr><td align="center" bgcolor="${BRAND}" style="background-color:${BRAND};border:1px solid ${BRAND_DARK};">` +
      `<a href="${escapeHtml(href)}" target="_blank" style="display:block;padding:14px 16px;${text("", 15, 20, "#FFFFFF", "font-weight:700;text-decoration:none;")}">${escapeHtml(label)}</a>` +
      `</td></tr>`,
    "margin:14px 0 10px 0;",
  );

/** Two outlined buttons side by side (each half the width, also on a 320 px screen). */
const twoButtons = (a: [string, string], b: [string, string]) => {
  const cell = ([label, href]: [string, string]) =>
    `<td width="50%" align="center" style="border:1px solid ${BLUE_LINE};background-color:#FFFFFF;">` +
    `<a href="${escapeHtml(href)}" target="_blank" style="display:block;padding:12px 6px;${text("", 14, 20, BRAND, "font-weight:700;text-decoration:none;")}">${escapeHtml(label)}</a></td>`;
  return table(`<tr>${cell(a)}<td width="8" style="font-size:0;line-height:0;">&nbsp;</td>${cell(b)}</tr>`, "margin:0 0 6px 0;");
};

const smallNote = (html: string, margin = "0 0 14px 0") =>
  `<p style="margin:${margin};${text("", 12, 19, "#64748B")}">${html}</p>`;

/** Inline colour swatch for a wristband. */
/** Inline colour square, centred on the text line (used inside a sentence, e.g. on the QR cards). */
const swatch = (w: Wristband) =>
  `<span style="display:inline-block;width:12px;height:12px;line-height:12px;font-size:1px;background-color:${w.color};border:1px solid rgba(15,23,42,0.15);vertical-align:middle;margin:-2px 6px 0 0;">&nbsp;</span>`;

/**
 * Colour square in its own table cell, centred on the FIRST line of the text next to it (stays aligned when the
 * text wraps on a narrow phone). Table cell + fixed padding renders the same in every client, unlike inline alignment.
 */
const swatchRow = (w: Wristband, html: string, size = 14, line = 22) =>
  `<tr><td width="20" valign="top" style="padding:${6 + (line - 12) / 2}px 0 0 0;font-size:0;line-height:0;">` +
  `<div style="width:12px;height:12px;font-size:1px;line-height:1px;background-color:${w.color};border:1px solid rgba(15,23,42,0.15);">&nbsp;</div></td>` +
  `<td valign="top" style="padding:6px 0 0 0;${text("", size, line, "#334155")}">${html}</td></tr>`;

const wristbandLine = (w: Wristband) => `${swatch(w)}<strong style="color:${INK};">Gelang ${escapeHtml(w.name)}</strong>`;

/** Numbered steps: blue square with the number, text next to it. */
const steps = (items: string[]) =>
  table(
    items
      .map(
        (html, i) =>
          `<tr><td width="38" valign="top" style="padding:0 0 14px 0;">` +
          `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="26" height="26" align="center" valign="middle" bgcolor="${BRAND}" style="width:26px;height:26px;background-color:${BRAND};${text("", 13, 26, "#FFFFFF", "font-weight:700;")}">${i + 1}</td></tr></table>` +
          `</td><td valign="top" style="padding:2px 0 14px 0;${text("", 15, 24)}">${html}</td></tr>`,
      )
      .join(""),
    "margin:4px 0 4px 0;",
  );

/** Simple bullet rows (no <ul>: tighter and identical in every client). */
const dots = (items: string[], size = 14, line = 22) =>
  table(
    items
      .map(
        (html) =>
          `<tr><td width="16" valign="top" style="padding:0 0 6px 0;${text("", size, line, BRAND, "font-weight:700;")}">&bull;</td>` +
          `<td valign="top" style="padding:0 0 6px 0;${text("", size, line)}">${html}</td></tr>`,
      )
      .join(""),
  );

/** Label above value (like detailTable), value as trusted HTML. */
const stacked = (rows: [string, string][]) =>
  table(
    rows
      .map(
        ([label, html], i) =>
          `<tr><td style="padding:10px 0;${i === rows.length - 1 ? "" : `border-bottom:1px solid ${LINE};`}">` +
          `<span style="display:block;${text("", 12, 18, "#64748B")}">${escapeHtml(label)}</span>` +
          `<span style="display:block;${text("", 15, 22, INK, "font-weight:600;")}">${html}</span></td></tr>`,
      )
      .join(""),
  );

// ------------------------------------------------------------------------------------------------ sections

interface Ctx {
  a: ReminderArgs;
  vars: Vars;
  opens: string;
  ends: string;
  dateLong: string;
  hijri: string;
  place: string;
}

function intro(c: Ctx) {
  const { a, vars } = c;
  return (
    para(r(REMINDER.greeting, vars), "0 0 12px 0") +
    para(r(REMINDER.intro, vars)) +
    (a.event.theme ? quote(`“${escapeHtml(a.event.theme)}”`) : "") +
    para(r(REMINDER.introAfter, vars))
  );
}

/** A/C: weekday label, big date, Hijri date, three time rows, venue, map button, calendar buttons. */
function timePlaceVisual(c: Ctx) {
  const { a } = c;
  const timeRow = (time: string, label: string, last = false) =>
    `<tr><td width="64" valign="top" style="padding:7px 0;${last ? "" : `border-bottom:1px solid ${LINE};`}${text("", 15, 22, BRAND, "font-weight:700;")}">${escapeHtml(time)}</td>` +
    `<td valign="top" style="padding:7px 0;${last ? "" : `border-bottom:1px solid ${LINE};`}${text("", 15, 22, INK)}">${escapeHtml(label)}</td></tr>`;
  const date =
    table(
      `<tr><td style="padding:2px 0 2px 14px;border-left:3px solid ${BRAND};">` +
        `<p style="margin:0;${text("", 12, 18, BRAND, "font-weight:700;letter-spacing:1.4px;text-transform:uppercase;")}">${escapeHtml(weekday(a.event.starts_at))}</p>` +
        `<p style="margin:0;${text("", 26, 34, INK, "font-weight:800;")}">${escapeHtml(c.dateLong)}</p>` +
        (c.hijri ? `<p style="margin:0;${text("", 14, 22, MUTED)}">${escapeHtml(c.hijri)}</p>` : "") +
        `</td></tr>`,
      "margin:0 0 14px 0;",
    ) +
    table(
      timeRow(c.opens, "Registrasi dibuka") + timeRow(REMINDER.programmeStart, "Acara dimulai") + timeRow(c.ends, "Acara selesai", true),
      "margin:0 0 4px 0;",
    ) +
    smallNote("Semua waktu dalam waktu Belanda (CET).", "0 0 16px 0");
  const venue = c.place
    ? `<p style="margin:0;${text("", 12, 18, "#64748B")}">Lokasi</p>` +
      `<p style="margin:0;${text("", 16, 24, INK, "font-weight:700;")}">${escapeHtml(a.event.location_name ?? "")}</p>` +
      `<p style="margin:0;${text("", 14, 22, MUTED)}">${escapeHtml(a.event.location_address ?? "")}</p>` +
      (a.event.location_map_url ? fullButton("Buka di Google Maps", a.event.location_map_url) : "")
    : "";
  const cal = a.calendar
    ? twoButtons(["+ Google Kalender", a.calendar.google], ["+ Outlook.com", a.calendar.outlook]) +
      smallNote("Apple Calendar / Outlook di komputer: buka lampiran <strong>kajian-ppme-den-haag.ics</strong>.", "4px 0 0 0")
    : "";
  return sectionTitle("Waktu & Tempat") + date + venue + cal;
}

/** B: the draft's own bullet list. */
function timePlaceList(c: Ctx) {
  const { a } = c;
  const map = a.event.location_map_url
    ? ` <a href="${escapeHtml(a.event.location_map_url)}" target="_blank" style="color:${BRAND};font-weight:700;">(Google Maps)</a>`
    : "";
  return (
    heading("Waktu dan Tempat") +
    dots(
      [
        `<strong>Hari/Tanggal:</strong> ${escapeHtml(weekday(a.event.starts_at))}, ${c.hijri ? `${escapeHtml(c.hijri)} / ` : ""}${escapeHtml(c.dateLong)}`,
        `<strong>Waktu:</strong> ${escapeHtml(c.opens)}–${escapeHtml(c.ends)} CET (registrasi mulai ${escapeHtml(c.opens)}, acara mulai ${escapeHtml(REMINDER.programmeStart)})`,
        ...(a.event.location_name ? [`<strong>Lokasi:</strong> ${escapeHtml(a.event.location_name)}`] : []),
        ...(a.event.location_address ? [`<strong>Alamat:</strong> ${escapeHtml(a.event.location_address)}${map}`] : []),
      ],
      15,
      24,
    )
  );
}

function transport(c: Ctx, style: "visual" | "list") {
  const items = REMINDER.transport.map((x) => `<strong style="color:${INK};">${escapeHtml(x.lead)}:</strong> ${r(x.text, c.vars)}`);
  return style === "visual" ? sectionTitle("Transportasi & Parkir") + dots(items, 15, 24) : heading("Transportasi dan Parkir") + dots(items, 15, 24);
}

function wristbandItems(c: Ctx, intro: string = REMINDER.checkin.wristbandIntro) {
  const ck = REMINDER.checkin;
  const bands = [wristbandFor("anak")!, wristbandFor("dewasa")!];
  return (
    `${r(intro, c.vars)}` +
    table(
      bands.map((w) => swatchRow(w, `<strong style="color:${INK};">${escapeHtml(w.name)}</strong> untuk ${escapeHtml(w.who)}`)).join(""),
      "margin:2px 0 6px 0;",
    ) +
    `<span style="display:block;${text("", 14, 22, "#334155")}">${r(ck.wristbandRule, c.vars)}</span>`
  );
}

function checkinSection(
  c: Ctx,
  style: "visual" | "list",
  stepTexts: readonly string[] = REMINDER.checkin.steps,
  wristbandIntro: string = REMINDER.checkin.wristbandIntro,
) {
  const ck = { ...REMINDER.checkin, steps: stepTexts };
  const received = dots([
    wristbandItems(c, wristbandIntro),
    r(ck.coupon, c.vars),
    `${r(ck.shoes, c.vars)}<br>&ndash; ${r(ck.shoesWomen, c.vars)}<br>&ndash; ${r(ck.shoesMen, c.vars)}`,
  ]);
  const items = [r(ck.steps[0], c.vars), r(ck.steps[1], c.vars), r(ck.steps[2], c.vars) + `<div style="height:8px;line-height:8px;font-size:8px;">&nbsp;</div>` + received];
  if (style === "visual") return sectionTitle("Teknis Daftar Ulang") + steps(items);
  return (
    heading("Teknis Daftar Ulang") +
    `<ol style="margin:0 0 14px 0;padding:0 0 0 22px;${text("", 15, 24)}">${items.map((i) => `<li style="margin:0 0 8px 0;">${i}</li>`).join("")}</ol>`
  );
}

function mapSection(c: Ctx, style: "visual" | "list") {
  const img = c.a.images.map;
  const m = MAP_TEXT;
  if (!img || !m) return "";
  const picture =
    `<img src="${escapeHtml(img)}" width="520" alt="${escapeHtml(m.alt)}" style="display:block;width:100%;max-width:520px;height:auto;border:1px solid ${LINE};">`;
  const linked = c.a.images.mapFull ? `<a href="${escapeHtml(c.a.images.mapFull)}" target="_blank">${picture}</a>` : picture;
  return (
    (style === "visual" ? sectionTitle(m.title) : heading(m.title)) +
    linked +
    `<p style="margin:10px 0 4px 0;${text("", 14, 22, "#334155")}">${r(m.caption, c.vars)}</p>` +
    (c.a.images.mapFull
      ? smallNote(`<a href="${escapeHtml(c.a.images.mapFull)}" target="_blank" style="color:${BRAND};font-weight:700;">${escapeHtml(m.fullSize)}</a>`)
      : "")
  );
}

const ruleHtml = (rule: { lead: string; text: string }, vars: Vars) =>
  `<strong style="color:${INK};">${r(rule.lead, vars)}</strong> ${r(rule.text, vars)}`;

type Rule = { group: "before" | "during"; lead: string; text: string };

function rulesSection(c: Ctx, style: "grouped" | "numbered", rules: readonly Rule[] = REMINDER.rules) {
  if (style === "numbered") {
    return (
      heading("Tata Tertib Peserta") +
      `<ol style="margin:0 0 14px 0;padding:0 0 0 22px;${text("", 15, 24)}">${rules
        .map((x) => `<li style="margin:0 0 8px 0;">${ruleHtml(x, c.vars)}</li>`)
        .join("")}</ol>`
    );
  }
  const group = (label: string, g: "before" | "during") =>
    `<p style="margin:6px 0 8px 0;${text("", 14, 20, INK, "font-weight:700;")}">${escapeHtml(label)}</p>` +
    dots(rules.filter((x) => x.group === g).map((x) => ruleHtml(x, c.vars)), 14, 22);
  return sectionTitle("Tata Tertib") + group("Sebelum datang", "before") + `<div style="height:8px;line-height:8px;font-size:8px;">&nbsp;</div>` + group("Selama acara", "during");
}

function scheduleSection(c: Ctx, style: "timeline" | "rows", withTitle = true) {
  const rows = REMINDER.schedule.map((s, i) => {
    const last = i === REMINDER.schedule.length - 1;
    const acts =
      s.items.length === 1
        ? `<p style="margin:0;${text("", 15, 22, INK, "font-weight:600;")}">${r(s.items[0], c.vars)}</p>`
        : dots(s.items.map((x) => r(x, c.vars)), 14, 21);
    if (style === "timeline") {
      return (
        `<tr><td style="padding:0 0 ${last ? 2 : 16}px 16px;border-left:3px solid ${BLUE_LINE};">` +
        `<p style="margin:0 0 4px 0;${text("", 13, 18, BRAND, "font-weight:700;letter-spacing:0.4px;")}">${escapeHtml(s.time)}</p>${acts}</td></tr>`
      );
    }
    return (
      `<tr><td style="padding:10px 0;${last ? "" : `border-bottom:1px solid ${LINE};`}">` +
      `<p style="margin:0 0 4px 0;${text("", 13, 18, "#64748B", "font-weight:700;")}">${escapeHtml(s.time)} CET</p>${acts}</td></tr>`
    );
  });
  const title = !withTitle ? "" : style === "timeline" ? sectionTitle("Susunan Acara") : heading("Susunan Acara");
  return title + table(rows.join(""), "margin:0 0 6px 0;");
}

/** The QR card (as in the confirmation email) plus the wristband colour of that person. */
function qrCards(c: Ctx, style: "visual" | "list") {
  const n = c.a.participants.length;
  const cards = c.a.participants
    .map((p, i) => {
      const band = wristbandFor(p.ageGroup);
      return table(
        `<tr><td class="qr" style="padding:14px 16px;">` +
          `<p style="margin:0 0 2px 0;${text("", 11, 16, BRAND, "font-weight:700;letter-spacing:1.6px;text-transform:uppercase;")}">Peserta ${i + 1} dari ${n}</p>` +
          `<p style="margin:0 0 4px 0;${text("", 17, 24, INK, "font-weight:700;")}">${escapeHtml(p.name)}</p>` +
          `<p style="margin:0 0 12px 0;${text("", 13, 20, MUTED)}">${escapeHtml(AGE_LABEL[p.ageGroup] ?? p.ageGroup)}${band ? ` &middot; ${wristbandLine(band)}` : ""}</p>` +
          `<img src="cid:${escapeHtml(p.cid)}" width="200" height="200" alt="Kode QR peserta ${i + 1}" style="display:block;width:200px;height:200px;border:1px solid ${LINE};">` +
          `</td></tr>`,
        `margin:0 0 14px 0;border:1px solid ${LINE};`,
      );
    })
    .join("");
  return (
    (style === "visual" ? sectionTitle(REMINDER.qr.title) : heading(REMINDER.qr.title)) +
    para(r(REMINDER.qr.intro, c.vars), "0 0 14px 0") +
    cards +
    smallNote(r(REMINDER.qr.tip, c.vars))
  );
}

/** C: an e-ticket per participant (blue band with date/time/place, dashed tear line, name, wristband, QR). */
function ticketCards(c: Ctx) {
  const { a } = c;
  const n = a.participants.length;
  const when = `${weekday(a.event.starts_at)}, ${c.dateLong}${c.hijri ? ` / ${c.hijri}` : ""} · ${c.opens}–${c.ends} CET`;
  return a.participants
    .map((p, i) => {
      const band = wristbandFor(p.ageGroup);
      return table(
        `<tr><td bgcolor="${BRAND}" style="background-color:${BRAND};padding:14px 16px;">` +
          `<p style="margin:0 0 4px 0;${text("", 11, 16, "#BFD3F2", "font-weight:700;letter-spacing:1.6px;text-transform:uppercase;")}">E-tiket &middot; Peserta ${i + 1} dari ${n}</p>` +
          `<p style="margin:0 0 2px 0;${text("", 16, 22, "#FFFFFF", "font-weight:700;")}">${escapeHtml(a.event.title)}</p>` +
          `<p style="margin:0;${text("", 13, 20, "#E6EEFA")}">${escapeHtml(when)}${c.place ? `<br>${escapeHtml(a.event.location_name ?? c.place)}` : ""}</p>` +
          `</td></tr>` +
          `<tr><td style="padding:0;border-top:2px dashed ${BLUE_LINE};font-size:0;line-height:0;">&nbsp;</td></tr>` +
          `<tr><td align="center" class="qr" style="padding:16px 16px 18px 16px;">` +
          `<p style="margin:0 0 2px 0;${text("", 18, 26, INK, "font-weight:700;")}">${escapeHtml(p.name)}</p>` +
          `<p style="margin:0 0 14px 0;${text("", 13, 20, MUTED)}">${escapeHtml(AGE_LABEL[p.ageGroup] ?? p.ageGroup)}${band ? ` &middot; ${wristbandLine(band)}` : ""}</p>` +
          `<img src="cid:${escapeHtml(p.cid)}" width="200" height="200" alt="Kode QR peserta ${i + 1}" style="display:block;width:200px;height:200px;margin:0 auto;border:1px solid ${LINE};">` +
          `<p style="margin:10px 0 0 0;${text("", 12, 18, "#64748B")}">Tunjukkan di meja registrasi</p>` +
          `</td></tr>`,
        `margin:0 0 16px 0;border:1px solid ${BLUE_LINE};`,
      );
    })
    .join("");
}

/** C: question + short answer blocks. */
const qa = (q: string, answerHtml: string) =>
  table(
    `<tr><td style="padding:16px 0 4px 0;border-top:1px solid ${LINE};">` +
      `<p style="margin:0 0 6px 0;${text("", 16, 24, INK, "font-weight:700;")}">${escapeHtml(q)}</p>` +
      `<div style="${text("", 15, 24)}">${answerHtml}</div></td></tr>`,
  );

function closing(c: Ctx, template: string = REMINDER.closing) {
  const mail = `<a href="mailto:${escapeHtml(c.a.contact)}" style="color:${BRAND};font-weight:700;">${escapeHtml(c.a.contact)}</a>`;
  return para(rich(template).replace("{contact}", mail), "24px 0 0 0");
}

/** Documentation + live stream notice: highlighted box (A), plain section (B). Design C asks it as a question. */
function mediaSection(c: Ctx, style: "visual" | "list", textOverride?: string) {
  const m = MEDIA_TEXT;
  if (!m) return "";
  const body = `<strong style="color:${INK};">${r(m.lead, c.vars)}</strong> ${r(textOverride ?? m.text, c.vars)}`;
  if (style === "list") return heading(m.title) + para(body);
  return table(
    `<tr><td style="padding:14px 16px;">` +
      `<p style="margin:0 0 6px 0;${text("", 11, 16, BRAND_DARK, "font-weight:700;letter-spacing:1.4px;text-transform:uppercase;")}">${escapeHtml(m.title)}</p>` +
      `<p style="margin:0;${text("", 14, 22, "#1E3A5F")}">${body}</p>` +
      `</td></tr>`,
    `margin:24px 0 8px 0;background-color:${BLUE_BG};border-left:3px solid ${BRAND};`,
  );
}

function testBanner(c: Ctx) {
  if (!c.a.test) return "";
  return table(
    `<tr><td style="padding:12px 14px;${text("", 13, 20, "#78350F")}">` +
      `<strong>TES &middot; Desain ${escapeHtml(VARIANT_LABEL[c.a.variant])} &middot; versi ${escapeHtml(c.a.test.version)}</strong><br>` +
      `Contoh dengan data rekaan dan kode QR latihan. Mohon balas dengan: HP + aplikasi email, desain favorit (${ENABLED_VARIANTS.map((v) => v.toUpperCase()).join(" atau ")}), dan apa yang kurang rapi.` +
      `</td></tr>`,
    "margin:0 0 20px 0;background-color:#FFFBEB;border-left:3px solid #D97706;",
  );
}

// ------------------------------------------------------------------------------------------------ the three designs

function designA(c: Ctx) {
  const n = String(c.a.participants.length);
  return (
    intro(c) +
    checklistBox(REMINDER.prepare.title, REMINDER.prepare.items.map((i) => r(i, { ...c.vars, n }))) +
    timePlaceVisual(c) +
    scheduleSection(c, "timeline") +
    checkinSection(c, "visual") +
    mapSection(c, "visual") +
    qrCards(c, "visual") +
    rulesSection(c, "grouped") +
    mediaSection(c, "visual") +
    transport(c, "visual") +
    infaqSection(c.a.event.infaq_url) +
    closing(c)
  );
}

function designB(c: Ctx) {
  const toQr = smallNote("Kode QR untuk setiap peserta ada di bagian bawah email ini.", "0 0 8px 0");
  const cal = c.a.calendar
    ? heading("Simpan di Kalender") +
      twoButtons(["+ Google Kalender", c.a.calendar.google], ["+ Outlook.com", c.a.calendar.outlook]) +
      smallNote("Apple Calendar / Outlook di komputer: buka lampiran <strong>kajian-ppme-den-haag.ics</strong>.", "4px 0 0 0")
    : "";
  return (
    intro(c) +
    toQr +
    timePlaceList(c) +
    transport(c, "list") +
    checkinSection(c, "list") +
    mapSection(c, "list") +
    rulesSection(c, "numbered") +
    mediaSection(c, "list") +
    scheduleSection(c, "rows") +
    qrCards(c, "list") +
    cal +
    infaqSection(c.a.event.infaq_url) +
    closing(c)
  );
}

function designC(c: Ctx) {
  const { a, vars } = c;
  const rule = (i: number) => ruleHtml(REMINDER.rules[i], vars);
  const ck = REMINDER.checkin;
  const n = a.participants.length;
  const map =
    a.images.map && MAP_TEXT
      ? `<img src="${escapeHtml(a.images.map)}" width="520" alt="${escapeHtml(MAP_TEXT.alt)}" style="display:block;width:100%;max-width:520px;height:auto;margin:10px 0 8px 0;border:1px solid ${LINE};">` +
        `<p style="margin:0 0 6px 0;${text("", 14, 22)}">${r(MAP_TEXT.caption, vars)}</p>` +
        (a.images.mapFull
          ? smallNote(`<a href="${escapeHtml(a.images.mapFull)}" target="_blank" style="color:${BRAND};font-weight:700;">${escapeHtml(MAP_TEXT.fullSize)}</a>`)
          : "")
      : "";
  const venue = [a.event.location_name, a.event.location_address].filter(Boolean).map((x) => escapeHtml(x)).join(", ");
  const cal = a.calendar
    ? twoButtons(["+ Google Kalender", a.calendar.google], ["+ Outlook.com", a.calendar.outlook]) +
      smallNote("Apple Calendar / Outlook di komputer: buka lampiran <strong>kajian-ppme-den-haag.ics</strong>.", "4px 0 0 0")
    : "";
  return (
    para(r(REMINDER.greeting, vars), "0 0 12px 0") +
    para(r(REMINDER.intro, vars)) +
    (a.event.theme ? quote(`“${escapeHtml(a.event.theme)}”`) : "") +
    para(`Berikut tiket untuk <strong>${n} peserta</strong>, diikuti informasi penting tentang acara.`) +
    sectionTitle("Tiket Anda") +
    ticketCards(c) +
    smallNote(r(REMINDER.qr.tip, vars)) +
    sectionTitle("Yang perlu Anda ketahui") +
    qa(
      "Jam berapa saya harus datang?",
      para(
        `<strong>${escapeHtml(weekday(a.event.starts_at))}, ${c.hijri ? `${escapeHtml(c.hijri)} / ` : ""}${escapeHtml(c.dateLong)}</strong>. ` +
          `Registrasi dibuka pukul <strong>${escapeHtml(c.opens)} CET</strong> dan acara dimulai pukul <strong>${escapeHtml(REMINDER.programmeStart)} CET</strong> (selesai ${escapeHtml(c.ends)}). Mohon hadir tepat waktu.`,
        "0 0 10px 0",
      ),
    ) +
    qa(
      "Di mana lokasinya dan bagaimana ke sana?",
      para(`<strong>${venue}</strong>`, "0 0 6px 0") +
        (a.event.location_map_url ? fullButton("Buka di Google Maps", a.event.location_map_url) : "") +
        dots(REMINDER.transport.map((x) => `<strong style="color:${INK};">${escapeHtml(x.lead)}:</strong> ${r(x.text, vars)}`), 14, 22),
    ) +
    qa(
      "Bagaimana alur daftar ulang?",
      dots([r(ck.steps[0], vars), r(ck.steps[1], vars), r(ck.steps[2], vars)], 14, 22) +
        `<div style="padding:0 0 0 16px;">` +
        dots([wristbandItems(c), r(ck.coupon, vars), `${r(ck.shoes, vars)}<br>&ndash; ${r(ck.shoesWomen, vars)}<br>&ndash; ${r(ck.shoesMen, vars)}`], 14, 22) +
        `</div>` +
        map,
    ) +
    qa("Bagaimana dengan anak dan balita?", dots([rule(2), rule(3)], 14, 22)) +
    qa("Apakah ada makan siang?", para(`${rule(4)}`, "0 0 10px 0")) +
    qa("Di mana saya berwudhu?", para(`${rule(7)}`, "0 0 10px 0")) +
    (MEDIA_TEXT
      ? qa(MEDIA_TEXT.question, para(`<strong style="color:${INK};">${r(MEDIA_TEXT.lead, vars)}</strong> ${r(MEDIA_TEXT.text, vars)}`, "0 0 10px 0"))
      : "") +
    qa("Hal lain yang perlu diperhatikan", dots([rule(1), rule(5), rule(6), rule(8), rule(9)], 14, 22)) +
    sectionTitle("Susunan Acara") +
    scheduleSection(c, "rows", false) +
    sectionTitle("Simpan di Kalender") +
    cal +
    infaqSection(a.event.infaq_url) +
    closing(c)
  );
}

// ------------------------------------------------------------------------------------------------ entry point

export function reminderSubject(event: ReminderEvent) {
  const who = shortName(event.speaker);
  return `Pengingat: Kajian${who ? ` bersama ${who}` : ""} – ${weekday(event.starts_at)}, ${dayMonthYear(event.starts_at)} (Informasi Penting & Kode QR)`;
}

export function eventReminderEmail(a: ReminderArgs): { subject: string; html: string; text: string } {
  const opens = formatTime(a.event.starts_at);
  const ends = formatTime(a.event.ends_at);
  const vars: Vars = {
    name: a.registrantName,
    speaker: a.event.speaker ?? "",
    speakerShort: shortName(a.event.speaker),
    opens,
    start: REMINDER.programmeStart,
    contact: a.contact,
  };
  const c: Ctx = {
    a,
    vars,
    opens,
    ends,
    dateLong: dayMonthYear(a.event.starts_at),
    hijri: formatHijriDate(a.event.starts_at),
    place: locationText(a.event),
  };
  const body = testBanner(c) + (a.variant === "a" ? designA(c) : a.variant === "b" ? designB(c) : designC(c));
  const base = reminderSubject(a.event);
  const subject = a.test ? `[TES ${a.variant.toUpperCase()} v·${a.test.version}] ${base}` : base;
  const hero = a.images.poster
    ? (a.event.info_url ? `<a href="${escapeHtml(a.event.info_url)}" target="_blank">` : "") +
      `<img src="${escapeHtml(a.images.poster)}" width="600" alt="${escapeHtml(posterAlt(c))}" style="display:block;width:100%;max-width:600px;height:auto;border:0;">` +
      (a.event.info_url ? "</a>" : "")
    : undefined;
  const html = emailShell({
    subject,
    label: "Pengingat Acara",
    eyebrow: "Informasi penting",
    title: `Kajian dr. Aisah Dahlan`,
    preheader: `Waktu, lokasi, ${MAP_TEXT ? "peta, " : ""}susunan acara dan kode QR untuk ${a.participants.length} peserta.`,
    body,
    origin: a.origin,
    contact: a.contact,
    logoSrc: a.images.logo,
    hero,
  });
  return { subject, html, text: plainText(c) };
}

const posterAlt = (c: Ctx) =>
  `Poster ${c.a.event.title}${c.a.event.speaker ? ` bersama ${c.a.event.speaker}` : ""}, ${weekday(c.a.event.starts_at)} ${c.dateLong}, ${c.place}`;

/** Plain-text alternative (same for every design). */
function plainText(c: Ctx): string {
  const { a, vars } = c;
  const L: string[] = [];
  const h = (s: string) => L.push("", s.toUpperCase(), "-".repeat(s.length));
  if (a.test) L.push(`[TES desain ${VARIANT_LABEL[a.variant]}, versi ${a.test.version}]`, "");
  L.push("Assalamu'alaikum warahmatullahi wabarakatuh,", "", t(REMINDER.greeting, vars), "", t(REMINDER.intro, vars));
  if (a.event.theme) L.push(`"${a.event.theme}"`);
  L.push("", t(REMINDER.introAfter, vars));
  h("Waktu dan Tempat");
  L.push(
    `Hari/Tanggal: ${weekday(a.event.starts_at)}, ${c.hijri ? `${c.hijri} / ` : ""}${c.dateLong}`,
    `Waktu: ${c.opens}-${c.ends} CET (registrasi mulai ${c.opens}, acara mulai ${REMINDER.programmeStart})`,
  );
  if (c.place) L.push(`Lokasi: ${c.place}`);
  if (a.event.location_map_url) L.push(`Peta: ${a.event.location_map_url}`);
  h("Transportasi dan Parkir");
  for (const x of REMINDER.transport) L.push(`- ${x.lead}: ${t(x.text, vars)}`);
  h("Teknis Daftar Ulang");
  const ck = REMINDER.checkin;
  ck.steps.forEach((s, i) => L.push(`${i + 1}. ${t(s, vars)}`));
  L.push(
    `   - ${t(ck.wristbandIntro, vars)} oranye untuk ${wristbandFor("anak")!.who}, biru untuk ${wristbandFor("dewasa")!.who}. ${t(ck.wristbandRule, vars)}`,
    `   - ${t(ck.coupon, vars)}`,
    `   - ${t(ck.shoes, vars)} ${t(ck.shoesWomen, vars)} ${t(ck.shoesMen, vars)}`,
  );
  if (a.images.mapFull && MAP_TEXT) {
    h(MAP_TEXT.title);
    L.push(t(MAP_TEXT.caption, vars), a.images.mapFull);
  }
  h("Tata Tertib Peserta");
  REMINDER.rules.forEach((x, i) => L.push(`${i + 1}. ${t(x.lead, vars)} ${t(x.text, vars)}`));
  if (MEDIA_TEXT) {
    h(MEDIA_TEXT.title);
    L.push(`${t(MEDIA_TEXT.lead, vars)} ${t(MEDIA_TEXT.text, vars)}`);
  }
  h("Susunan Acara");
  for (const s of REMINDER.schedule) L.push(`${s.time}: ${s.items.map((x) => t(x, vars)).join("; ")}`);
  h("Kode QR Peserta");
  L.push("Kode QR setiap peserta ada di versi HTML email ini:");
  a.participants.forEach((p, i) => {
    const band = wristbandFor(p.ageGroup);
    L.push(`${i + 1}. ${p.name} (${AGE_LABEL[p.ageGroup] ?? p.ageGroup}${band ? `, gelang ${band.name}` : ""})`);
  });
  L.push("", t(REMINDER.closing, vars), "", "Wassalamu'alaikum warahmatullahi wabarakatuh,", "Panitia Kajian PPME Den Haag");
  return L.join("\n");
}

// ------------------------------------------------------------------------------------------------ invited guests

export interface GuestEmailArgs {
  event: ReminderEvent;
  calendar?: { google: string; outlook: string };
  contact: string;
  origin?: string;
  images: ReminderImages;
}

/** Light-blue note for the organisation's representative (forward to the group, name changes to the panitia). */
function forwardBox(c: Ctx) {
  return table(
    `<tr><td style="padding:14px 16px;">` +
      `<p style="margin:0 0 6px 0;${text("", 11, 16, BRAND_DARK, "font-weight:700;letter-spacing:1.4px;text-transform:uppercase;")}">${escapeHtml(GUEST.forward.title)}</p>` +
      GUEST.forward.paragraphs
        .map(
          (p, i, all) =>
            `<p style="margin:0 0 ${i === all.length - 1 ? 0 : 10}px 0;${text("", 14, 22, "#1E3A5F")}">${r(p, c.vars)}</p>`,
        )
        .join("") +
      `</td></tr>`,
    `margin:16px 0 8px 0;background-color:${BLUE_BG};border-left:3px solid ${BRAND};`,
  );
}

/** Tata tertib for guests: the QR rule is replaced by the "say your name and organisation" rule. */
const guestRules = (): Rule[] => {
  const rules: Rule[] = [];
  for (const rule of REMINDER.rules) {
    if (rule.onlyWithQr) rules.push(GUEST.nameRule);
    else rules.push(rule);
  }
  return rules;
};

function guestCtx(a: GuestEmailArgs): Ctx {
  const opens = formatTime(a.event.starts_at);
  return {
    a: { variant: "a", event: a.event, registrantName: "", participants: [], calendar: a.calendar, contact: a.contact, origin: a.origin, images: a.images },
    vars: {
      name: "",
      speaker: a.event.speaker ?? "",
      speakerShort: shortName(a.event.speaker),
      opens,
      start: REMINDER.programmeStart,
      contact: a.contact,
    },
    opens,
    ends: formatTime(a.event.ends_at),
    dateLong: dayMonthYear(a.event.starts_at),
    hijri: formatHijriDate(a.event.starts_at),
    place: locationText(a.event),
  };
}

export const guestSubject = (event: ReminderEvent) =>
  `${fillText(plain(GUEST.subject), { speakerShort: shortName(event.speaker) })} – ${weekday(event.starts_at)}, ${dayMonthYear(event.starts_at)}`;

/**
 * Generic email for invited guests (tamu undangan / VIP): same look as design A, but no name, no personal data and
 * no QR code; guests give their name and organisation at the desk. Sent only to a few panitia, who forward it.
 */
export function guestInvitationEmail(a: GuestEmailArgs): { subject: string; html: string; text: string } {
  const c = guestCtx(a);
  const { vars } = c;
  const body =
    para(r(GUEST.greeting, vars), "0 0 12px 0") +
    para(r(GUEST.intro, vars)) +
    (a.event.theme ? quote(`“${escapeHtml(a.event.theme)}”`) : "") +
    para(r(GUEST.introAfter, vars)) +
    forwardBox(c) +
    checklistBox(GUEST.prepare.title, GUEST.prepare.items.map((i) => r(i, vars))) +
    timePlaceVisual(c) +
    scheduleSection(c, "timeline") +
    checkinSection(c, "visual", GUEST.checkinSteps, GUEST.wristbandIntro) +
    rulesSection(c, "grouped", guestRules()) +
    mediaSection(c, "visual", GUEST.mediaText) +
    transport(c, "visual") +
    closing(c, GUEST.closing);
  const subject = guestSubject(a.event);
  const hero = a.images.poster
    ? (a.event.info_url ? `<a href="${escapeHtml(a.event.info_url)}" target="_blank">` : "") +
      `<img src="${escapeHtml(a.images.poster)}" width="600" alt="${escapeHtml(posterAlt(c))}" style="display:block;width:100%;max-width:600px;height:auto;border:0;">` +
      (a.event.info_url ? "</a>" : "")
    : undefined;
  const html = emailShell({
    subject,
    label: GUEST.label,
    eyebrow: GUEST.eyebrow,
    title: `Kajian dr. Aisah Dahlan`,
    preheader: GUEST.preheader,
    body,
    origin: a.origin,
    contact: a.contact,
    logoSrc: a.images.logo,
    hero,
  });
  return { subject, html, text: guestPlainText(c) };
}

function guestPlainText(c: Ctx): string {
  const { a, vars } = c;
  const L: string[] = [];
  const h = (s: string) => L.push("", s.toUpperCase(), "-".repeat(s.length));
  L.push("Assalamu'alaikum warahmatullahi wabarakatuh,", "", t(GUEST.greeting, vars), "", t(GUEST.intro, vars));
  if (a.event.theme) L.push(`"${a.event.theme}"`);
  L.push("", t(GUEST.introAfter, vars));
  h(GUEST.forward.title);
  for (const p of GUEST.forward.paragraphs) L.push(t(p, vars));
  h("Waktu dan Tempat");
  L.push(
    `Hari/Tanggal: ${weekday(a.event.starts_at)}, ${c.hijri ? `${c.hijri} / ` : ""}${c.dateLong}`,
    `Waktu: ${c.opens}-${c.ends} CET (registrasi mulai ${c.opens}, acara mulai ${REMINDER.programmeStart})`,
  );
  if (c.place) L.push(`Lokasi: ${c.place}`);
  if (a.event.location_map_url) L.push(`Peta: ${a.event.location_map_url}`);
  h("Susunan Acara");
  for (const s of REMINDER.schedule) L.push(`${s.time}: ${s.items.map((x) => t(x, vars)).join("; ")}`);
  h("Teknis Daftar Ulang");
  const ck = REMINDER.checkin;
  GUEST.checkinSteps.forEach((s, i) => L.push(`${i + 1}. ${t(s, vars)}`));
  L.push(
    `   - ${t(GUEST.wristbandIntro, vars)} oranye untuk ${wristbandFor("anak")!.who}, biru untuk ${wristbandFor("dewasa")!.who}. ${t(ck.wristbandRule, vars)}`,
    `   - ${t(ck.coupon, vars)}`,
    `   - ${t(ck.shoes, vars)} ${t(ck.shoesWomen, vars)} ${t(ck.shoesMen, vars)}`,
  );
  h("Tata Tertib");
  guestRules().forEach((x, i) => L.push(`${i + 1}. ${t(x.lead, vars)} ${t(x.text, vars)}`));
  if (MEDIA_TEXT) {
    h(MEDIA_TEXT.title);
    L.push(`${t(MEDIA_TEXT.lead, vars)} ${t(GUEST.mediaText, vars)}`);
  }
  h("Transportasi dan Parkir");
  for (const x of REMINDER.transport) L.push(`- ${x.lead}: ${t(x.text, vars)}`);
  L.push("", t(GUEST.closing, vars), "", "Wassalamu'alaikum warahmatullahi wabarakatuh,", "Panitia Kajian PPME Den Haag");
  return L.join("\n");
}

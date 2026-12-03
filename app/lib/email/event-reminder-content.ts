// Text of the final reminder email ("pengingat akhir"), shared by the three test designs (A, B, C) in event-reminder.ts.
// Source: draft-email/email-pengingat.md (committee text, cleaned). Edit the wording HERE; the designs only lay it out.
// Date, Hijri date, times, venue, speaker and theme come from the events row, never from this file.
//
// Inline markup in the strings: **bold** and *italic* (converted by `rich()`); everything else is escaped.

import { escapeHtml } from "./layout";

/** "**a** *b*" -> escaped HTML with <strong>/<em>. */
export function rich(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");
}

/** Plain text version of a `rich` string (markers removed). */
export const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/\*(.+?)\*/g, "$1");

export type AgeGroup = "balita" | "anak" | "remaja" | "dewasa";

export interface Wristband {
  name: string;
  /** Swatch colour in the email (approximation of the real wristband). */
  color: string;
  who: string;
}

/** Committee rule (2 Dec): oranye = anak (5 – <12, the registration form's group), biru = remaja + dewasa; balita: nothing said. */
export const WRISTBANDS: Record<"oranye" | "biru", Wristband> = {
  oranye: { name: "oranye", color: "#F97316", who: "anak (5–11 tahun)" },
  biru: { name: "biru", color: "#2563EB", who: "remaja dan dewasa (12 tahun ke atas)" },
};

export function wristbandFor(ageGroup: string): Wristband | null {
  if (ageGroup === "anak") return WRISTBANDS.oranye;
  if (ageGroup === "remaja" || ageGroup === "dewasa") return WRISTBANDS.biru;
  return null;
}

export const REMINDER = {
  /** Shown after the shell's salam; {name} is replaced by the registrant's name. */
  greeting: "Yth. {name},",
  /** {speaker} = events.speaker. */
  intro: "Terima kasih atas antusiasme Bapak/Ibu untuk mengikuti kajian bersama **Ibu {speaker}** dengan tema:",
  introAfter:
    "Izinkan kami sebagai panitia menyampaikan beberapa informasi terkait acara, demi kenyamanan dan kelancaran acara bersama.",

  /** Start of the programme (registration opens at events.starts_at). */
  programmeStart: "09.00",

  prepare: {
    title: "Persiapkan sebelum berangkat",
    /** {n} = number of QR codes in this email. */
    items: [
      "**Kode QR** untuk {n} peserta (ada di email ini)",
      "**Berwudhu dari rumah**, tempat wudhu terbatas",
      "Datang mulai **{opens}**, acara dimulai pukul **{start}**",
    ],
  },

  transport: [
    {
      lead: "Transportasi umum",
      text: "Dari stasiun Den Haag Centraal, Den Haag HS, atau Den Haag Moerwijk, naik **tram 16 arah Wateringen** dan turun di halte **Heeswijkplein**.",
    },
    {
      lead: "Kendaraan pribadi",
      text: "Parkir di jalan sekitar masjid, gratis sampai pukul 18.00 CET. Masjid tidak memiliki lahan parkir khusus.",
    },
  ],

  checkin: {
    steps: [
      "Ikuti arahan petugas keamanan dengan tertib.",
      "Datang ke meja registrasi dan tunjukkan kode QR. **Satu kode QR berlaku untuk satu peserta.**",
      "Setelah kode QR berhasil diverifikasi, peserta mendapatkan:",
    ],
    wristbandIntro: "**Gelang akses**, sesuai kelompok usia saat pendaftaran:",
    wristbandRule: "**Akses masuk hanya diberikan kepada jamaah yang memakai gelang biru atau oranye.**",
    coupon: "**Kupon** untuk ditukarkan dengan snack.",
    shoes: "**Tas plastik** untuk alas kaki:",
    shoesWomen: "Jamaah wanita: alas kaki disimpan di dekat pintu utama.",
    shoesMen: "Jamaah pria: alas kaki disimpan di dekat tangga belakang.",
  },

  // "Peta Alur Daftar Ulang" is switched OFF (2 Dec): no map section and no map image in any design.
  // To bring it back: move draft-email/peta-alur.jpg to public/email/peta-alur.jpg (kept out of the public site while
  // off), remove the // in front of the block below, and deploy the public Worker.
  // map: {
  //   title: "Peta Alur Daftar Ulang",
  //   alt: "Peta alur daftar ulang di Masjid Al Hikmah: jalur oranye untuk jamaah wanita, jalur biru untuk jamaah pria",
  //   caption:
  //     "Jalur **oranye** untuk jamaah wanita, jalur **biru** untuk jamaah pria. Warna jalur pada peta tidak berkaitan dengan warna gelang. Setelah pemeriksaan di titik **Check Awal**, ikuti jalur menuju pintu masuk masing-masing.",
  //   fullSize: "Lihat peta ukuran penuh",
  // },

  /** `group` is used by design A ("Sebelum datang" / "Selama acara"); B and C keep the committee's order. */
  rules: [
    { group: "before", lead: "Hadir tepat waktu.", text: "Registrasi dibuka pukul {opens} CET dan acara dimulai pukul {start} CET." },
    {
      group: "before",
      /** Only for registrants with a QR code: left out of the invited-guest email. */
      onlyWithQr: true,
      lead: "Siapkan kode QR masing-masing peserta",
      text: "untuk daftar ulang. Peserta yang tidak dapat menunjukkan kode QR tidak diperbolehkan masuk ke lokasi acara. Simpan email ini, atau simpan tangkapan layar / cetakan kode QR.",
    },
    {
      group: "during",
      lead: "Anak menjadi tanggung jawab orang tua.",
      text: "Mohon menjaga ketertiban anak saat memasuki masjid, selama kajian berlangsung, dan saat shalat berjamaah.",
    },
    {
      group: "before",
      lead: "Ruang balita (kapasitas terbatas)",
      text: "tersedia bagi orang tua yang datang bersama balita. Mohon siapkan sendiri kebutuhan balita (misalnya makanan, minuman, snack, popok).",
    },
    { group: "during", lead: "Snack disediakan,", text: "tetapi tidak termasuk makan siang." },
    {
      group: "during",
      lead: "Barang pribadi",
      text: "menjadi tanggung jawab masing-masing peserta. Panitia tidak bertanggung jawab atas kehilangan barang.",
    },
    {
      group: "during",
      lead: "Ruang sesepuh (kapasitas terbatas)",
      text: "tersedia bagi sesepuh dan jamaah yang memerlukan kursi atau tidak dapat duduk di lantai. Mohon menghubungi panitia saat memasuki masjid.",
    },
    { group: "before", lead: "Berwudhu dari rumah", text: "dan jaga wudhu sebisa mungkin, karena tempat wudhu terbatas." },
    { group: "during", lead: "Atur ponsel ke mode senyap atau getar", text: "selama acara berlangsung." },
    { group: "during", lead: "Jaga kebersihan dan ketertiban", text: "selama dan setelah acara." },
  ] as { group: "before" | "during"; lead: string; text: string; onlyWithQr?: boolean }[],

  /**
   * Documentation + live stream notice, same promise as the registration form (media consent) and lib/rules.ts.
   * {contact} = EMAIL_REPLY_TO. Comment the block out to leave it out of every design (like `map`).
   */
  media: {
    title: "Dokumentasi & Siaran Langsung",
    lead: "Acara ini didokumentasikan (foto/video) dan disiarkan langsung (*live streaming*).",
    text: "Dokumentasi dapat dipublikasikan di kanal PPME Den Haag. Bila Bapak/Ibu atau peserta lain yang didaftarkan (termasuk anak-anak) tidak ingin tampil, mohon beri tahu panitia di lokasi atau melalui {contact}.",
    /** Question used by design C. */
    question: "Apakah acara ini direkam atau disiarkan?",
  },

  /** Times are programme content (not stored on the event). */
  schedule: [
    { time: "08.00 – 09.00", items: ["Registrasi dan *inloop*"] },
    {
      time: "09.00 – 12.00",
      items: [
        "Pembukaan",
        "Tilawah dan sari tilawah",
        "Doa pembukaan",
        "Sambutan Ketua PPME Den Haag, Bapak Eddy Sandino",
        "Kajian bersama Ibu {speakerShort}",
        "Tanya jawab dan diskusi",
        "Pemberian cendera mata dan penutupan",
      ],
    },
    { time: "12.40", items: ["Shalat Dzuhur berjamaah"] },
  ],

  qr: {
    title: "Kode QR Peserta",
    intro: "Tunjukkan kode QR masing-masing peserta di meja registrasi:",
    tip: "Simpan email ini, atau simpan tangkapan layar / cetakan kode QR. Kode QR hanya berisi kode tiket acak, bukan data pribadi.",
  },

  /** {contact} = EMAIL_REPLY_TO (event@ppmedenhaag.nl). */
  closing: "Terima kasih atas perhatian Bapak/Ibu. Jika ada pertanyaan, silakan hubungi panitia di {contact}.",
} as const;

/**
 * Email for INVITED GUESTS (tamu undangan / VIP), same look as design A. Generic: no name, no personal data, no QR code.
 * Sent only to a few panitia from /admin/email-pengingat, who forward it to the organisations' representatives.
 * At the desk a guest says their name and organisation, checked against the guest list (/admin/tamu, scanner
 * "Tamu undangan" screen). Time/place, schedule, transport, wristbands, the other rules and the documentation notice
 * are shared with REMINDER above, so a change there shows in both emails.
 */
export const GUEST = {
  label: "Tamu Undangan",
  eyebrow: "Informasi tamu undangan",
  /** Subject: "<subject> – <weekday, date>". */
  subject: "Informasi Tamu Undangan: Kajian bersama {speakerShort}",
  preheader: "Waktu, lokasi, susunan acara dan cara daftar ulang untuk tamu undangan.",
  greeting: "Yth. Bapak/Ibu tamu undangan,",
  intro: "Terima kasih atas kesediaan Bapak/Ibu untuk hadir sebagai tamu undangan dalam kajian bersama **Ibu {speaker}** dengan tema:",
  introAfter:
    "Izinkan kami sebagai panitia menyampaikan beberapa informasi terkait acara, demi kenyamanan dan kelancaran acara bersama.",

  forward: {
    title: "Untuk perwakilan organisasi",
    /** One paragraph per entry. Capacity is almost full: names may change, the number may go down, never up. */
    paragraphs: [
      "Mohon teruskan email ini kepada seluruh anggota rombongan dan pastikan nama setiap anggota sudah tercantum dalam daftar tamu undangan.",
      "Mengingat kapasitas tempat yang sudah hampir penuh, kami mohon pengertian Bapak/Ibu: **penggantian nama** atau **pengurangan jumlah tamu** masih dapat kami bantu, namun mohon maaf, kami belum dapat menerima **penambahan jumlah tamu** di luar alokasi yang telah disampaikan.",
      "Perubahan mohon dikabarkan kepada panitia di {contact} sebelum hari acara, agar daftar di meja registrasi sudah diperbarui.",
    ],
  },

  prepare: {
    title: "Persiapkan sebelum berangkat",
    items: [
      "Sebutkan **nama lengkap dan nama organisasi** di meja registrasi (tanpa kode QR)",
      "**Berwudhu dari rumah**, tempat wudhu terbatas",
      "Datang mulai **{opens}**, acara dimulai pukul **{start}**",
    ],
  },

  /** Replaces the three daftar ulang steps; wristband, kupon and shoe bag come from REMINDER.checkin. */
  checkinSteps: [
    "Ikuti arahan petugas keamanan dengan tertib.",
    "Datang ke meja registrasi dan sebutkan **nama lengkap serta nama organisasi** Bapak/Ibu. Panitia akan mencocokkannya dengan daftar tamu undangan. **Tamu undangan tidak memerlukan kode QR.**",
    "Setelah nama ditemukan dalam daftar, setiap tamu mendapatkan:",
  ],
  /** Replaces REMINDER.checkin.wristbandIntro (guests did not register themselves). */
  wristbandIntro: "**Gelang akses**, sesuai usia:",

  /** Takes the place of the QR rule in tata tertib. */
  nameRule: {
    group: "before" as const,
    lead: "Sebutkan nama lengkap dan nama organisasi",
    text: "di meja registrasi agar panitia dapat mencocokkannya dengan daftar tamu undangan.",
  },

  /** Documentation notice: REMINDER.media lead + this text. {contact} = EMAIL_REPLY_TO. */
  mediaText:
    "Dokumentasi dapat dipublikasikan di kanal PPME Den Haag. Bila Bapak/Ibu atau anggota rombongan (termasuk anak-anak) tidak ingin tampil, mohon beri tahu panitia di lokasi atau melalui {contact}.",

  /** Check-in line in the calendar entry (.ics and Google/Outlook links). */
  calendarNote: "Tamu undangan: sebutkan nama lengkap dan nama organisasi di meja registrasi (tanpa kode QR).",

  closing: "Terima kasih atas perhatian Bapak/Ibu. Jika ada pertanyaan, silakan hubungi panitia di {contact}.",
} as const;

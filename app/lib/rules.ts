// "Ketentuan pendaftaran": one source for the public form (HeaderSection) and the registration emails.
import { formatEuro } from "./format";

/** A rule is a list of text parts; `{ b }` parts are emphasised (bold). */
export type RulePart = string | { b: string };

export type RuleKey = "group" | "quota" | "children" | "closed" | "fee" | "membership" | "qr" | "email" | "once" | "media";

/** Bump when the documentation / live stream wording changes; stored with each acknowledgement. */
export const MEDIA_NOTICE_VERSION = "2026-11-v1";

/** Shown on the public pages once no balita/anak place is left (text given by the committee, use it literally). */
export const CHILD_QUOTA_FULL = "Kuota balita + anak sudah penuh, registrasi hanya memungkinkan untuk remaja dan dewasa";

/** Why a registration (or a self-service edit, `adding`) with `wanted` balita/anak was refused while `left` places remain. */
export function childQuotaMessage(left: number, wanted: number, adding = false): string {
  if (left <= 0) return CHILD_QUOTA_FULL;
  if (left >= wanted) return "Sisa kuota balita + anak baru saja berubah. Silakan kirim ulang."; // a place was freed meanwhile
  return `Kuota balita + anak tersisa ${left}, ${adding ? "Anda menambah" : "pendaftaran Anda berisi"} ${wanted}. Kurangi jumlah balita/anak, atau daftarkan remaja dan dewasa saja.`;
}

export interface RegistrationRule {
  key: RuleKey;
  parts: RulePart[];
}

export interface RuleEventInfo {
  maxFamily: number;
  priceCents: number;
  payWindowHours: number;
  /** The event limits the number of balita + anak (`events.quota_children`). */
  childLimited: boolean;
}

export function registrationRules(e: RuleEventInfo): RegistrationRule[] {
  return [
    { key: "group", parts: [`Pendaftaran perorangan atau keluarga, maksimal ${e.maxFamily} orang termasuk pendaftar.`] },
    {
      key: "quota",
      parts: [
        "Kuota dihitung per orang untuk peserta ",
        { b: "remaja dan dewasa" },
        " (balita dan anak tidak dihitung). Pendaftaran ditolak bila kuota tidak mencukupi untuk seluruh peserta yang didaftarkan.",
      ],
    },
    ...(e.childLimited
      ? [
          {
            key: "children" as const,
            parts: [
              { b: "Demi kenyamanan balita, anak, dan jamaah masjid, jumlah balita dan anak dibatasi tersendiri." },
              " Bila kuotanya sudah penuh, pendaftaran hanya untuk remaja dan dewasa.",
            ],
          },
        ]
      : []),
    {
      key: "closed",
      parts: [
        { b: "Pendaftaran ditutup otomatis apabila kuota peserta sudah terpenuhi." },
        " Setelah kuota dinyatakan penuh, panitia tidak melayani telepon maupun email, dan tidak menerima keluhan dari calon peserta (jamaah) yang sudah mendaftar tetapi belum menerima konfirmasi atau QR Code.",
      ],
    },
    {
      key: "fee",
      parts:
        e.priceCents === 0
          ? [{ b: "Acara ini gratis, baik untuk anggota maupun non-anggota PPME Den Haag." }]
          : [
              { b: "Anggota PPME Den Haag gratis. Non-anggota: " },
              { b: `${formatEuro(e.priceCents)} per orang` },
              " untuk remaja dan dewasa (balita dan anak gratis), dibayar dalam ",
              { b: `${e.payWindowHours} jam` },
              " setelah mendaftar.",
            ],
    },
    {
      key: "membership",
      parts: [
        "Keanggotaan PPME Den Haag akan divalidasi oleh panitia ",
        { b: "sebelum QR Code dikirim" },
        ". ",
        {
          b: "Apabila keanggotaan tidak dapat dipastikan, panitia/pengurus PPME Den Haag berhak membatalkan pendaftaran.",
        },
        " Dalam hal ini Bapak/Ibu tetap dapat mendaftar kembali sebagai non-anggota selama kuota masih tersedia. Mohon pengertian Bapak/Ibu.",
      ],
    },
    {
      key: "qr",
      parts: [
        e.priceCents === 0
          ? "QR Code dikirim lewat email dalam beberapa menit setelah Anda mendaftar (non-anggota) atau setelah keanggotaan Anda divalidasi panitia (anggota)."
          : "QR Code dikirim lewat email setelah pembayaran dikonfirmasi (non-anggota) atau keanggotaan Anda divalidasi panitia (anggota).",
      ],
    },
    { key: "email", parts: [{ b: "Pastikan alamat email Anda benar, dan periksa juga folder spam." }] },
    { key: "once", parts: ["Setiap QR Code hanya dapat digunakan satu kali saat check-in."] },
    {
      key: "media",
      parts: [
        { b: "Acara ini didokumentasikan (foto/video) dan disiarkan langsung (live streaming)." },
        " Dokumentasi dapat dipublikasikan di kanal PPME Den Haag. Bila Anda tidak ingin tampil, beri tahu panitia di lokasi atau melalui event@ppmedenhaag.nl.",
      ],
    },
  ];
}

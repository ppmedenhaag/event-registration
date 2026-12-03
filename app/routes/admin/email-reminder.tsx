import { Field, Label, Textarea } from "@headlessui/react";
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  MagnifyingGlassIcon,
  ArrowTopRightOnSquareIcon,
  BeakerIcon,
  ChartBarIcon,
  CheckBadgeIcon,
  ComputerDesktopIcon,
  DevicePhoneMobileIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  PaperAirplaneIcon,
  PauseIcon,
  PlayIcon,
  StarIcon,
  StopIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import { Link, useFetcher, useRevalidator } from "react-router";

import type { Route } from "./+types/email-reminder";
import { ActionButton, Notice, PageHeader, Panel, Stat, StatGroup } from "~/components/admin";
import { TextField, inputClass } from "~/components/forms";
import { Callout, Spinner, buttonClass } from "~/components/ui";
import { adminEmailContext } from "~/lib/admin-context";
import {
  PILOT_SIZE,
  approveCampaign,
  campaignDeliveryList,
  campaignOverview,
  queueWave,
  reminderVersions,
  retryFailed,
  saveTestRecipients,
  sendGuestEmails,
  sendNext,
  sendTestEmails,
  setCampaignPaused,
} from "~/lib/campaigns.server";
import { emailConfig } from "~/lib/config.server";
import { getEventBySlug } from "~/lib/db.server";
import { REMINDER_STATE, reminderNeedsAttention, shortDeliveryDetail, type ReminderState } from "~/lib/delivery-text";
import { ENABLED_VARIANTS, MAP_TEXT, VARIANT_LABEL, type ReminderVariant } from "~/lib/email/event-reminder";
import { getAppEnv } from "~/lib/env.server";
import { formatDateTime, formatLongDate, formatTime } from "~/lib/format";

export function meta() {
  return [{ title: "Email pengingat – PPME Den Haag" }, { name: "robots", content: "noindex" }];
}

async function currentEvent() {
  const env = getAppEnv();
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw new Response("Acara tidak ditemukan.", { status: 404 });
  return { env, event, cfg: emailConfig(env) };
}

export async function loader() {
  const { env, event, cfg } = await currentEvent();
  const overview = await campaignOverview(env.DB);
  if (!overview) throw new Response("Kampanye belum ada: jalankan migrasi 0025.", { status: 500 });
  const versions = await reminderVersions(event, cfg.replyTo);
  const now = new Date();
  // attention = the email did not (verifiably) arrive: same rule as the WhatsApp QR panel and the scanner name list.
  const deliveries = (await campaignDeliveryList(env.DB)).map((d) => ({ ...d, attention: reminderNeedsAttention(d.state, d.sent_at, now) }));
  return {
    overview,
    deliveries,
    updatedAt: formatTime(now.toISOString()),
    versions,
    pilotSize: PILOT_SIZE,
    event: {
      when: `${formatLongDate(event.starts_at)}, ${formatTime(event.starts_at)}–${formatTime(event.ends_at)}`,
      ends: formatTime(event.ends_at),
    },
    mode: {
      live: cfg.mode,
      test: cfg.testMode ?? cfg.mode,
      inlineImages: !!cfg.inlineImages,
      assets: cfg.assetUrl ?? cfg.publicUrl ?? null,
    },
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env, event, cfg } = await currentEvent();
  const actor = context.get(adminEmailContext);
  const form = await request.formData();
  const text = (k: string) => String(form.get(k) ?? "");
  switch (text("intent")) {
    case "save-testers":
      return saveTestRecipients(env.DB, actor, text("addresses"));
    case "send-tests":
      return sendTestEmails(env.DB, cfg, event, actor, text("variants").split(",").filter((v): v is ReminderVariant => ENABLED_VARIANTS.includes(v as ReminderVariant)));
    case "approve":
      if (!ENABLED_VARIANTS.includes(text("variant") as ReminderVariant)) return { ok: false, message: "Desain ini tidak tersedia." };
      return approveCampaign(env.DB, cfg, event, actor, text("variant"), text("version"));
    case "queue": {
      const wave = text("wave");
      if (wave !== "pilot" && wave !== "member" && wave !== "non_member" && wave !== "missing") return { ok: false, message: "Gelombang tidak dikenal." };
      return queueWave(env.DB, actor, wave);
    }
    case "send-next":
      return sendNext(env.DB, cfg);
    case "pause":
      return setCampaignPaused(env.DB, actor, true);
    case "resume":
      return setCampaignPaused(env.DB, actor, false);
    case "retry-failed":
      return retryFailed(env.DB, actor);
    case "send-guest":
      return sendGuestEmails(env.DB, cfg, event, actor, text("addresses"));
    default:
      return { ok: false, message: "Aksi tidak dikenal." };
  }
}

/** Which images the email carries: the map only while its text block is switched on (event-reminder-content.ts). */
const IMAGES_LABEL = MAP_TEXT ? "Poster, peta dan logo" : "Poster dan logo";

const STATUS_LABEL: Record<string, { label: string; className: string }> = {
  draft: { label: "Draf: belum disetujui", className: "bg-slate-100 text-slate-700" },
  approved: { label: "Disetujui, belum dikirim", className: "bg-brand-50 text-brand-dark" },
  sending: { label: "Mengirim", className: "bg-emerald-50 text-emerald-800" },
  paused: { label: "Dihentikan sementara", className: "bg-amber-50 text-amber-800" },
  done: { label: "Selesai", className: "bg-slate-100 text-slate-700" },
};

// ---------------------------------------------------------------------------------------------- preview

function PreviewPanel({ versions }: { versions: Record<ReminderVariant, string> }) {
  const [variant, setVariant] = useState<ReminderVariant>("a");
  const [width, setWidth] = useState<"phone" | "desktop">("phone");
  const [banner, setBanner] = useState(false);
  const src = `/admin/email-pengingat/preview?v=${variant}${banner ? "&test=1" : ""}`;
  return (
    <Panel
      title="Pratinjau (data rekaan)"
      icon={EyeIcon}
      actions={
        <a href={src} target="_blank" rel="noreferrer" className={buttonClass("ghost", "sm")}>
          <ArrowTopRightOnSquareIcon className="size-4" aria-hidden="true" />
          Tab baru
        </a>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Desain" className="inline-flex flex-wrap gap-1">
          {ENABLED_VARIANTS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={variant === v}
              onClick={() => setVariant(v)}
              className={buttonClass(variant === v ? "primary" : "secondary", "sm")}
            >
              {VARIANT_LABEL[v]}
              <span className="font-mono text-[11px] opacity-75">v·{versions[v]}</span>
            </button>
          ))}
        </div>
        <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true" />
        <div role="group" aria-label="Lebar" className="inline-flex gap-1">
          <button type="button" aria-pressed={width === "phone"} onClick={() => setWidth("phone")} className={buttonClass(width === "phone" ? "primary" : "secondary", "sm")}>
            <DevicePhoneMobileIcon className="size-4" aria-hidden="true" />
            Ponsel
          </button>
          <button type="button" aria-pressed={width === "desktop"} onClick={() => setWidth("desktop")} className={buttonClass(width === "desktop" ? "primary" : "secondary", "sm")}>
            <ComputerDesktopIcon className="size-4" aria-hidden="true" />
            Desktop
          </button>
          <button type="button" aria-pressed={banner} onClick={() => setBanner((b) => !b)} className={buttonClass(banner ? "primary" : "secondary", "sm")}>
            <BeakerIcon className="size-4" aria-hidden="true" />
            Banner tes
          </button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
        <iframe
          key={src}
          title="Pratinjau email pengingat"
          src={src}
          sandbox=""
          className="mx-auto block h-[75vh] max-w-full border-0 bg-white shadow-sm"
          style={{ width: width === "phone" ? 375 : 700 }}
        />
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------- tests

function TestPanel({
  recipients,
  tests,
  mode,
}: {
  recipients: string;
  tests: Route.ComponentProps["loaderData"]["overview"]["tests"];
  mode: Route.ComponentProps["loaderData"]["mode"];
}) {
  const save = useFetcher<{ ok: boolean; message: string }>();
  const [chosen, setChosen] = useState<ReminderVariant[]>([...ENABLED_VARIANTS]);
  const toggle = (v: ReminderVariant) => setChosen((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v].sort()));
  const count = recipients.split("\n").filter(Boolean).length;
  return (
    <Panel title="Kirim tes ke panitia" icon={BeakerIcon}>
      <div className="grid gap-6 lg:grid-cols-2">
        <save.Form method="post" className="space-y-3">
          <input type="hidden" name="intent" value="save-testers" />
          <Field>
            <Label className="mb-1.5 block text-sm font-medium text-slate-700">Alamat penguji</Label>
            <Textarea name="addresses" rows={6} defaultValue={recipients} className={`${inputClass} font-mono text-[13px] leading-relaxed`} />
            <p className="mt-1.5 text-xs text-slate-500">Satu alamat per baris (maks. 10). Email tes memakai keluarga rekaan dan kode QR latihan, bukan data peserta.</p>
          </Field>
          <button type="submit" disabled={save.state !== "idle"} className={buttonClass("secondary", "sm")}>
            {save.state !== "idle" ? <Spinner /> : null}
            Simpan alamat
          </button>
          <Notice result={save.data} />
        </save.Form>

        <div className="space-y-3">
          <p className="text-sm text-slate-700">Desain yang dikirim (setiap penguji menerima satu email per desain):</p>
          <div role="group" aria-label="Desain untuk tes" className="flex flex-wrap gap-1">
            {ENABLED_VARIANTS.map((v) => (
              <button key={v} type="button" aria-pressed={chosen.includes(v)} onClick={() => toggle(v)} className={buttonClass(chosen.includes(v) ? "primary" : "secondary", "sm")}>
                {VARIANT_LABEL[v]}
              </button>
            ))}
          </div>
          <ul className="space-y-1 text-xs text-slate-500">
            <li>
              {mode.test === "resend" ? (
                <>
                  Email tes <strong className="text-slate-700">dikirim sungguhan</strong> lewat Resend ke alamat penguji.
                </>
              ) : (
                <>
                  Email tes <strong className="text-slate-700">tidak dikirim</strong>, hanya disimpan di{" "}
                  <Link to="/admin/outbox" className="font-medium text-brand hover:text-brand-dark">
                    Outbox email
                  </Link>{" "}
                  (atur <code>EMAIL_TEST_MODE=resend</code> untuk mengirim sungguhan).
                </>
              )}
            </li>
            <li>
              {mode.inlineImages
                ? `${IMAGES_LABEL} ikut dilampirkan di dalam email (penguji tidak bisa membuka localhost).`
                : mode.assets
                  ? `${IMAGES_LABEL} dimuat dari ${mode.assets}.`
                  : `${IMAGES_LABEL} tidak ditampilkan (alamat gambar belum diatur).`}
            </li>
          </ul>
          <ActionButton
            intent="send-tests"
            label={`Kirim tes (${chosen.length * count} email)`}
            icon={PaperAirplaneIcon}
            size="md"
            disabled={chosen.length === 0 || count === 0}
            extra={{ variants: chosen.join(",") }}
            confirm={{
              title: "Kirim email tes",
              description: (
                <>
                  {chosen.length} desain ke {count} penguji = <strong>{chosen.length * count} email</strong>
                  {mode.test === "resend" ? " (email nyata lewat Resend, dihitung dalam kuota harian)." : " (mode log, tidak terkirim)."}
                </>
              ),
              confirmLabel: "Kirim",
              tone: "info",
              icon: EnvelopeIcon,
            }}
          />
        </div>
      </div>
      {tests.length ? (
        <div className="mt-6 overflow-x-auto border-t border-slate-100 pt-4">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Penguji</th>
                <th className="py-1.5 pr-3 font-medium">Desain</th>
                <th className="py-1.5 pr-3 font-medium">Versi</th>
                <th className="py-1.5 pr-3 font-medium">Status</th>
                <th className="py-1.5 font-medium">Waktu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tests.map((t, i) => (
                <tr key={i}>
                  <td className="py-1.5 pr-3 break-all">{t.test_address}</td>
                  <td className="py-1.5 pr-3 uppercase">{t.variant}</td>
                  <td className="py-1.5 pr-3 font-mono text-xs">{t.version}</td>
                  <td
                    title={t.delivery_detail ?? t.last_error ?? undefined}
                    className={`py-1.5 pr-3 ${
                      t.delivery_status === "bounced" || t.delivery_status === "complained" || t.status === "failed"
                        ? "text-red-600"
                        : t.status === "sent"
                          ? "text-emerald-700"
                          : "text-amber-700"
                    }`}
                  >
                    {t.status === "sent" ? `terkirim${t.send_count > 1 ? ` ${t.send_count}x` : ""}` : t.status === "failed" ? `gagal: ${t.last_error}` : t.status}
                    {t.status === "sent" && t.delivery_status
                      ? ` · ${
                          t.delivery_status === "delivered"
                            ? "sampai"
                            : t.delivery_status === "delayed"
                              ? "tertunda"
                              : t.delivery_status === "complained"
                                ? "ditandai spam"
                                : `bounce (${shortDeliveryDetail(t.delivery_detail)})`
                        }`
                      : ""}
                  </td>
                  <td className="py-1.5 tabular-nums text-slate-500">{formatDateTime(t.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------- approval

function ApprovePanel({
  campaign,
  versions,
}: {
  campaign: Route.ComponentProps["loaderData"]["overview"]["campaign"];
  versions: Record<ReminderVariant, string>;
}) {
  const [variant, setVariant] = useState<ReminderVariant>(campaign.approved_variant && ENABLED_VARIANTS.includes(campaign.approved_variant) ? campaign.approved_variant : ENABLED_VARIANTS[0]);
  const stale = campaign.approved_variant && versions[campaign.approved_variant] !== campaign.approved_version;
  return (
    <Panel title="Persetujuan desain" icon={CheckBadgeIcon}>
      {campaign.approved_variant ? (
        <p className="mb-3 text-sm text-slate-700">
          Disetujui: <strong>{VARIANT_LABEL[campaign.approved_variant]}</strong>, versi{" "}
          <span className="font-mono">{campaign.approved_version}</span> oleh {campaign.approved_by} ({formatDateTime(campaign.approved_at)}).
        </p>
      ) : (
        <p className="mb-3 text-sm text-slate-600">Belum ada desain yang disetujui. Email ke peserta hanya bisa dikirim setelah satu desain disetujui.</p>
      )}
      {stale ? (
        <Callout tone="warning" icon={ExclamationTriangleIcon} className="mb-3">
          Isi email berubah sejak disetujui (sekarang versi <span className="font-mono">{versions[campaign.approved_variant!]}</span>). Pengiriman
          berhenti sampai desain disetujui ulang.
        </Callout>
      ) : null}
      <div role="radiogroup" aria-label="Desain yang dikirim" className="mb-3 grid gap-2 sm:grid-cols-2">
        {ENABLED_VARIANTS.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={variant === v}
            onClick={() => setVariant(v)}
            className={`rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
              variant === v ? "border-brand bg-brand-50/70 text-brand-dark" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
            }`}
          >
            <span className="block font-semibold">{VARIANT_LABEL[v]}</span>
            <span className="font-mono text-xs opacity-75">versi {versions[v]}</span>
          </button>
        ))}
      </div>
      <ActionButton
        intent="approve"
        label={`Setujui desain ${variant.toUpperCase()} (versi ${versions[variant]})`}
        icon={CheckBadgeIcon}
        size="md"
        extra={{ variant, version: versions[variant] }}
        confirm={{
          title: "Setujui desain",
          description: (
            <>
              Desain <strong>{VARIANT_LABEL[variant]}</strong>, versi <span className="font-mono">{versions[variant]}</span>, akan dipakai untuk semua email ke
              peserta. Perubahan teks, desain atau pengaturan acara setelah ini membutuhkan persetujuan ulang.
            </>
          ),
          confirmLabel: "Setujui",
          tone: "info",
          icon: CheckBadgeIcon,
        }}
      />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------- sending

type SendResult = { ok: boolean; message: string; remaining?: number; sent?: boolean; stop?: boolean };

/** Failures in a row after which the speed-up stops (Resend down, quota used up); single failures are skipped. */
const MAX_FAIL_STREAK = 3;

/**
 * Sends one family per request while running. A single failed email does not stop it (it is retried later and shows
 * under "Perlu diperiksa"); it stops when the server says so (paused, content changed, nothing sendable now), after
 * MAX_FAIL_STREAK failures in a row, or on the Stop button.
 */
function SendLoop({ enabled, remaining }: { enabled: boolean; remaining: number }) {
  const fetcher = useFetcher<SendResult>();
  const revalidator = useRevalidator();
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [failed, setFailed] = useState(0);
  const [last, setLast] = useState<SendResult | null>(null);
  const handled = useRef<SendResult | undefined>(undefined);
  const failStreak = useRef(0);

  useEffect(() => {
    if (!running || fetcher.state !== "idle") return;
    const d = fetcher.data;
    if (d && d !== handled.current) {
      handled.current = d;
      if (d.sent) setSent((n) => n + 1);
      failStreak.current = d.ok ? 0 : failStreak.current + 1;
      if (!d.ok) setFailed((n) => n + 1);
      const tooManyFailures = failStreak.current >= MAX_FAIL_STREAK;
      setLast(
        tooManyFailures
          ? { ok: false, message: `Dihentikan: ${MAX_FAIL_STREAK} email berturut-turut gagal (${d.message}). Periksa dasbor Resend, lalu coba lagi.` }
          : d,
      );
      if (d.stop || d.remaining === 0 || tooManyFailures) {
        setRunning(false);
        revalidator.revalidate();
        return;
      }
    }
    const t = setTimeout(() => fetcher.submit({ intent: "send-next" }, { method: "post" }), d ? 700 : 0);
    return () => clearTimeout(t);
  }, [running, fetcher.state, fetcher.data, fetcher, revalidator]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {running ? (
          <button type="button" onClick={() => setRunning(false)} className={buttonClass("danger", "md")}>
            <StopIcon className="size-4" aria-hidden="true" />
            Berhenti mempercepat
          </button>
        ) : (
          <button
            type="button"
            disabled={!enabled || remaining === 0}
            onClick={() => {
              handled.current = fetcher.data;
              failStreak.current = 0;
              setSent(0);
              setFailed(0);
              setLast(null);
              setRunning(true);
            }}
            className={buttonClass("success", "md")}
          >
            <PlayIcon className="size-4" aria-hidden="true" />
            Percepat pengiriman ({remaining})
          </button>
        )}
        {running ? (
          <span className="inline-flex items-center gap-2 text-sm text-slate-700">
            <Spinner /> {sent} terkirim{failed ? `, ${failed} gagal` : ""} · sisa {last?.remaining ?? remaining}
          </span>
        ) : sent || failed ? (
          <span className="text-sm text-slate-700">
            {sent} terkirim{failed ? `, ${failed} gagal (dicoba lagi otomatis, lihat "Perlu diperiksa")` : ""}.
          </span>
        ) : null}
      </div>
      {last ? <Notice result={last} /> : null}
      <p className="text-xs text-slate-500">
        Email tetap terkirim otomatis setiap 5 menit, halaman ini boleh ditutup. Tombol ini hanya mempercepat selama halaman terbuka.
      </p>
    </div>
  );
}

function SendPanel({ data }: { data: Route.ComponentProps["loaderData"] }) {
  const { campaign, stats, remaining } = data.overview;
  const approved = !!campaign.approved_version && !(campaign.approved_variant && data.versions[campaign.approved_variant] !== campaign.approved_version);
  const status = STATUS_LABEL[campaign.status] ?? STATUS_LABEL.draft;
  const member = stats.find((s) => s.group === "member")!;
  const nonMember = stats.find((s) => s.group === "non_member")!;
  const gate = (
    <ul className="mt-2 list-disc space-y-1 pl-5">
      <li>
        <strong>Paket Resend Pro ($20) sudah dibeli?</strong> Paket gratis hanya ~100 email per hari.
      </li>
      <li>
        Jam acara di pengaturan: <strong>{data.event.when}</strong>. Selesai harus 13.00.
      </li>
      <li>Panitia sudah memilih satu desain dan menyetujui teksnya.</li>
    </ul>
  );
  const queueButton = (wave: "pilot" | "member" | "non_member" | "missing", label: string, n: number, extraText: string) => (
    <ActionButton
      intent="queue"
      label={label}
      icon={UserGroupIcon}
      tone={wave === "missing" ? "neutral" : "primary"}
      disabled={!approved || n === 0}
      extra={{ wave }}
      confirm={{
        title: label,
        description: (
          <>
            {extraText}
            {wave === "missing" ? null : gate}
          </>
        ),
        confirmLabel: "Kirim bertahap",
        tone: "info",
        icon: PaperAirplaneIcon,
      }}
    />
  );
  // The per-group numbers live in "Laporan pengiriman"; the pre-send checklist (gate) is still in every confirm dialog.
  return (
    <Panel
      title="Kontrol pengiriman"
      icon={PaperAirplaneIcon}
      actions={<span className={`rounded px-2 py-0.5 text-xs font-medium ${status.className}`}>{status.label}</span>}
    >
      <div className="flex flex-wrap gap-2">
        {queueButton("pilot", `Kirim bertahap: pilot ${data.pilotSize} anggota`, member.notQueued, `${data.pilotSize} pendaftaran anggota pertama akan dikirim bertahap. Periksa hasilnya (dasbor Resend, balasan) sebelum mengirim ke yang lain.`)}
        {queueButton("member", `Kirim bertahap semua anggota (${member.notQueued})`, member.notQueued, `${member.notQueued} pendaftaran anggota akan dikirim bertahap.`)}
        {queueButton("non_member", `Kirim bertahap semua non-anggota (${nonMember.notQueued})`, nonMember.notQueued, `${nonMember.notQueued} pendaftaran non-anggota akan dikirim bertahap.`)}
        {queueButton(
          "missing",
          "Kirim bertahap yang belum menerima",
          1,
          "Pendaftaran yang belum pernah dijadwalkan, dan email terkirim yang belum memuat semua QR terbaru (peserta ditambah setelahnya), akan dikirim bertahap.",
        )}
      </div>
      <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 lg:grid-cols-[1fr_auto]">
        <SendLoop enabled={approved && campaign.status === "sending"} remaining={remaining} />
        <div className="flex flex-wrap items-start gap-2">
          {campaign.status === "paused" ? (
            <ActionButton intent="resume" label="Lanjutkan pengiriman" icon={PlayIcon} tone="success" disabled={!approved} />
          ) : (
            <ActionButton intent="pause" label="Hentikan sementara" icon={PauseIcon} tone="neutral" disabled={campaign.status !== "sending"} />
          )}
        </div>
      </div>
    </Panel>
  );
}

/**
 * Generic email for invited guests (tamu undangan / VIP): preview + send to a few panitia, who forward it.
 * No name, no QR code, not tracked in the campaign tables (only an audit line with counts).
 */
function GuestPanel({ recipients, mode }: { recipients: string; mode: Route.ComponentProps["loaderData"]["mode"] }) {
  const [width, setWidth] = useState<"phone" | "desktop">("phone");
  const [addresses, setAddresses] = useState(recipients);
  const count = addresses.split(/[\s,;]+/).filter((s) => s.includes("@")).length;
  const src = "/admin/email-pengingat/preview?v=guest";
  return (
    <Panel
      title="Email tamu undangan"
      icon={StarIcon}
      actions={
        <a href={src} target="_blank" rel="noreferrer" className={buttonClass("ghost", "sm")}>
          <ArrowTopRightOnSquareIcon className="size-4" aria-hidden="true" />
          Tab baru
        </a>
      }
    >
      <p className="mb-4 text-sm text-slate-700">
        Email umum untuk tamu undangan / VIP: tanpa nama, tanpa data pribadi dan tanpa kode QR. Tamu menyebutkan nama dan organisasi di meja
        registrasi untuk dicocokkan dengan daftar tamu undangan. Kirim ke beberapa panitia, lalu panitia meneruskannya ke perwakilan
        organisasi.
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div>
          <div role="group" aria-label="Lebar" className="mb-3 inline-flex gap-1">
            <button type="button" aria-pressed={width === "phone"} onClick={() => setWidth("phone")} className={buttonClass(width === "phone" ? "primary" : "secondary", "sm")}>
              <DevicePhoneMobileIcon className="size-4" aria-hidden="true" />
              Ponsel
            </button>
            <button type="button" aria-pressed={width === "desktop"} onClick={() => setWidth("desktop")} className={buttonClass(width === "desktop" ? "primary" : "secondary", "sm")}>
              <ComputerDesktopIcon className="size-4" aria-hidden="true" />
              Desktop
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
            <iframe
              title="Pratinjau email tamu undangan"
              src={src}
              sandbox=""
              className="mx-auto block h-[75vh] max-w-full border-0 bg-white shadow-sm"
              style={{ width: width === "phone" ? 375 : 700 }}
            />
          </div>
        </div>
        <div className="space-y-3">
          <Field>
            <Label className="mb-1.5 block text-sm font-medium text-slate-700">Kirim ke (panitia)</Label>
            <Textarea
              rows={6}
              value={addresses}
              onChange={(e) => setAddresses(e.target.value)}
              className={`${inputClass} font-mono text-[13px] leading-relaxed`}
            />
            <p className="mt-1.5 text-xs text-slate-500">Satu alamat per baris (maks. 10). Terisi dari daftar penguji; boleh diubah, tidak disimpan.</p>
          </Field>
          <p className="text-xs text-slate-500">
            {mode.test === "resend" ? (
              <>
                Email <strong className="text-slate-700">dikirim sungguhan</strong> lewat Resend, tanpa banner tes.
              </>
            ) : (
              <>
                Email <strong className="text-slate-700">tidak dikirim</strong>, hanya disimpan di Outbox email.
              </>
            )}
          </p>
          <ActionButton
            intent="send-guest"
            label={`Kirim email tamu undangan (${count})`}
            icon={PaperAirplaneIcon}
            size="md"
            disabled={count === 0}
            extra={{ addresses }}
            confirm={{
              title: "Kirim email tamu undangan",
              description: (
                <>
                  Email umum untuk tamu undangan dikirim ke <strong>{count} alamat</strong> panitia untuk diteruskan. Isinya sama untuk semua, tanpa nama dan
                  tanpa kode QR.
                </>
              ),
              confirmLabel: "Kirim",
              tone: "info",
              icon: EnvelopeIcon,
            }}
          />
        </div>
      </div>
    </Panel>
  );
}

const TONE_CLASS = { ok: "text-emerald-700", wait: "text-amber-700", bad: "text-red-600", none: "text-slate-500" } as const;

type DeliveryRow = Route.ComponentProps["loaderData"]["deliveries"][number];

/** Order of the states in the report (most important first). */
const REPORT_STATES: ReminderState[] = ["sampai", "terkirim", "tertunda", "bounce", "spam", "gagal", "macet", "menunggu", "belum", "dilewati"];

/** Sent / delivered / issues at a glance, per group, with a manual refresh. */
function ReportPanel({ rows, updatedAt, status }: { rows: DeliveryRow[]; updatedAt: string; status: string }) {
  const revalidator = useRevalidator();
  const st = STATUS_LABEL[status] ?? STATUS_LABEL.draft;
  const cols = [
    { label: "Semua", rows },
    { label: "Anggota", rows: rows.filter((r) => r.is_member === 1) },
    { label: "Non-anggota", rows: rows.filter((r) => r.is_member !== 1) },
  ];
  const count = (list: DeliveryRow[], state: ReminderState) => list.filter((r) => r.state === state).length;
  const sentStates: ReminderState[] = ["sampai", "terkirim", "tertunda", "bounce", "spam"];
  const sent = rows.filter((r) => sentStates.includes(r.state)).length;
  const attention = rows.filter((r) => r.attention).length;
  const waiting = rows.filter((r) => r.state === "menunggu" || r.state === "belum").length;
  const tickets = rows.reduce((n, r) => n + r.tickets, 0);
  const states = REPORT_STATES.filter((s) => count(rows, s) > 0);
  return (
    <Panel
      title="Laporan pengiriman"
      icon={ChartBarIcon}
      actions={
        <>
          <span className={`rounded px-2 py-0.5 text-xs font-medium ${st.className}`}>{st.label}</span>
          <button type="button" onClick={() => revalidator.revalidate()} disabled={revalidator.state !== "idle"} className={buttonClass("ghost", "sm")}>
            {revalidator.state !== "idle" ? <Spinner /> : <ArrowPathIcon className="size-4" aria-hidden="true" />}
            {updatedAt}
          </button>
        </>
      }
    >
      <StatGroup>
        <Stat label="Pendaftaran" value={rows.length} sub={`${tickets} kode QR`} />
        <Stat label="Terkirim" value={sent} sub={`${count(rows, "sampai")} sampai di server penerima`} />
        <Stat label="Perlu perhatian" value={attention} sub={attention ? "bounce, tertunda, gagal atau tanpa laporan" : "tidak ada"} />
        <Stat label="Belum terkirim" value={waiting} sub={count(rows, "belum") ? `${count(rows, "belum")} belum dijadwalkan` : undefined} />
      </StatGroup>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-120 text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-2 pr-3 font-medium">Status</th>
              {cols.map((c) => (
                <th key={c.label} className="py-2 pr-3 text-right font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {states.map((s) => (
              <tr key={s}>
                <td className={`py-2 pr-3 ${TONE_CLASS[REMINDER_STATE[s].tone]}`}>{REMINDER_STATE[s].label}</td>
                {cols.map((c) => (
                  <td key={c.label} className="py-2 pr-3 text-right tabular-nums text-slate-700">
                    {count(c.rows, s) || "–"}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-semibold text-slate-900">
              <td className="py-2 pr-3">Total pendaftaran</td>
              {cols.map((c) => (
                <td key={c.label} className="py-2 pr-3 text-right tabular-nums">
                  {c.rows.length}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        "Sampai" = server email penerima sudah menerima (laporan Resend). "Terkirim (belum ada laporan)" lebih dari 1 jam juga dihitung
        perlu perhatian.
      </p>
    </Panel>
  );
}

/** Registrations whose email did not (verifiably) arrive: open one for the QR codes to send by WhatsApp. */
function AttentionPanel({ rows }: { rows: DeliveryRow[] }) {
  const list = rows.filter((r) => r.attention);
  const retryable = list.some((r) => r.state === "gagal" || r.state === "macet");
  return (
    <Panel
      title={`Perlu perhatian (${list.length})`}
      icon={ExclamationTriangleIcon}
      actions={retryable ? <ActionButton intent="retry-failed" label="Coba lagi yang gagal" icon={ArrowPathIcon} tone="neutral" /> : undefined}
      flush
    >
      {list.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 sm:px-5">Tidak ada: semua email yang terkirim sudah sampai.</p>
      ) : (
        <>
          <p className="border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500 sm:px-5">
            Buka pendaftaran untuk menampilkan kode QR dan mengirimnya lewat WhatsApp. Nama-nama ini juga muncul di aplikasi check-in
            (Daftar nama, tanpa QR).
          </p>
          <ul className="divide-y divide-slate-100 text-sm">
            {list.map((r) => {
              const st = REMINDER_STATE[r.state];
              const note =
                r.state === "bounce" || r.state === "spam"
                  ? shortDeliveryDetail(r.delivery_detail)
                  : r.state === "gagal" || r.state === "macet"
                    ? r.last_error
                    : r.state === "terkirim"
                      ? "tidak ada laporan sampai"
                      : r.state === "tertunda"
                        ? "server penerima belum menerima"
                        : null;
              return (
                <li key={r.registration_id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5">
                  <span className="min-w-0">
                    <Link to={`/admin/registrations/${r.registration_id}`} className="font-medium text-brand hover:text-brand-dark">
                      {r.registrant_name}
                    </Link>
                    <span className="ml-2 text-xs break-all text-slate-500">{r.email}</span>
                  </span>
                  <span className={`text-xs ${TONE_CLASS[st.tone]}`} title={r.delivery_detail ?? r.last_error ?? undefined}>
                    {st.label}
                    {note ? `: ${note}` : ""}
                    {r.sent_at ? ` · ${formatDateTime(r.sent_at)}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------- delivery list

const LIST_FILTERS: { key: string; label: string; states?: ReminderState[]; attention?: boolean }[] = [
  { key: "all", label: "Semua" },
  { key: "sampai", label: "Sampai", states: ["sampai"] },
  { key: "terkirim", label: "Terkirim, belum ada laporan", states: ["terkirim", "tertunda"] },
  { key: "perhatian", label: "Perlu perhatian", attention: true },
  { key: "masalah", label: "Bounce / spam / gagal", states: ["bounce", "spam", "gagal", "macet"] },
  { key: "menunggu", label: "Menunggu dikirim", states: ["menunggu"] },
  { key: "belum", label: "Belum dijadwalkan", states: ["belum"] },
  { key: "dilewati", label: "Dilewati", states: ["dilewati"] },
];

/** Every registration that should get the reminder, with the state of its email; filter, search, CSV. */
function DeliveryListPanel({ rows }: { rows: Route.ComponentProps["loaderData"]["deliveries"] }) {
  const [filter, setFilter] = useState("all");
  const [group, setGroup] = useState<"all" | "member" | "non_member">("all");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const inGroup = rows.filter((r) => group === "all" || (group === "member") === (r.is_member === 1));
  const matches = (f: (typeof LIST_FILTERS)[number], r: (typeof rows)[number]) =>
    f.attention ? r.attention : !f.states || f.states.includes(r.state);
  const count = (f: (typeof LIST_FILTERS)[number]) => inGroup.filter((r) => matches(f, r)).length;
  const active = LIST_FILTERS.find((f) => f.key === filter) ?? LIST_FILTERS[0];
  const shown = inGroup.filter(
    (r) =>
      matches(active, r) &&
      (!q || r.registrant_name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)),
  );
  return (
    <Panel
      title={`Daftar pengiriman (${rows.length})`}
      icon={UserGroupIcon}
      actions={
        <a href="/admin/email-pengingat/export" className={buttonClass("secondary", "sm")} download>
          <ArrowDownTrayIcon className="size-4" aria-hidden="true" />
          Unduh CSV
        </a>
      }
      flush
    >
      <div className="space-y-3 border-b border-slate-100 px-4 py-3 sm:px-5">
        <div role="group" aria-label="Kelompok" className="flex flex-wrap gap-1">
          {(
            [
              ["all", "Semua kelompok"],
              ["member", "Anggota"],
              ["non_member", "Non-anggota"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)} className={buttonClass(group === key ? "primary" : "secondary", "sm")}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Status" className="flex flex-wrap gap-1">
          {LIST_FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={buttonClass(filter === f.key ? "primary" : "secondary", "sm")}>
              {f.label}
              <span className="tabular-nums opacity-75">{count(f)}</span>
            </button>
          ))}
        </div>
        <TextField
          label="Cari nama atau email"
          hideLabel
          type="search"
          placeholder="Cari nama atau email"
          icon={MagnifyingGlassIcon}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="max-w-sm"
        />
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 sm:px-5">Tidak ada pendaftaran untuk pilihan ini.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="border-b border-slate-100">
                <th className="px-4 py-2 font-medium sm:px-5">Pendaftar</th>
                <th className="py-2 pr-3 font-medium">Kelompok</th>
                <th className="py-2 pr-3 font-medium">QR</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-4 font-medium sm:pr-5">Terkirim</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => {
                const st = REMINDER_STATE[r.state];
                const note =
                  r.state === "bounce" || r.state === "spam"
                    ? shortDeliveryDetail(r.delivery_detail)
                    : r.state === "gagal" || r.state === "dilewati"
                      ? r.last_error
                      : r.status === "sent" && r.tickets_sent < r.tickets
                        ? "QR peserta baru belum terkirim"
                        : null;
                return (
                  <tr key={r.registration_id} className="align-top">
                    <td className="px-4 py-2 sm:px-5">
                      <Link to={`/admin/registrations/${r.registration_id}`} className="font-medium text-brand hover:text-brand-dark">
                        {r.registrant_name}
                      </Link>
                      <div className="text-xs break-all text-slate-500">{r.email}</div>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{r.is_member ? "Anggota" : "Non-anggota"}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-700">{r.status === "sent" ? `${r.tickets_sent}/${r.tickets}` : r.tickets}</td>
                    <td className={`py-2 pr-3 ${TONE_CLASS[st.tone]}`} title={r.delivery_detail ?? r.last_error ?? undefined}>
                      {st.label}
                      {note ? <div className="text-xs">{note}</div> : null}
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-slate-500 sm:pr-5">
                      {r.sent_at ? formatDateTime(r.sent_at) : "–"}
                      {(r.send_count ?? 0) > 1 ? <div className="text-xs">{r.send_count}x dikirim</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export default function EmailReminder({ loaderData }: Route.ComponentProps) {
  const { overview, versions, mode, event } = loaderData;
  const { campaign } = overview;
  // Design choice, test sends and the guest email are done (3 Dec 2026): hidden. The approval panel comes back only
  // when sending is blocked (nothing approved yet, or the content changed since the approval).
  const approvalNeeded = !campaign.approved_version || (!!campaign.approved_variant && versions[campaign.approved_variant] !== campaign.approved_version);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Email ke semua peserta"
        title="Email pengingat akhir"
        description={
          <>
            Laporan pengiriman pengingat terakhir sebelum acara ({event.when}). Mode email: <strong>{mode.live}</strong>.
          </>
        }
      />
      {approvalNeeded ? <ApprovePanel campaign={campaign} versions={versions} /> : null}
      <ReportPanel rows={loaderData.deliveries} updatedAt={loaderData.updatedAt} status={campaign.status} />
      <AttentionPanel rows={loaderData.deliveries} />
      <DeliveryListPanel rows={loaderData.deliveries} />
      <SendPanel data={loaderData} />
    </div>
  );
}

import { useState } from "react";
import { Switch } from "@headlessui/react";
import { useFetcher } from "react-router";
import {
  ArrowTopRightOnSquareIcon,
  ChartBarIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  DocumentArrowDownIcon,
  EnvelopeIcon,
  EyeSlashIcon,
  InboxIcon,
  PaperAirplaneIcon,
  InformationCircleIcon,
  MicrophoneIcon,
  StarIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";

import type { Route } from "./+types/feedback";
import { RatingFace } from "~/components/feedback/RatingFace";
import { ActionButton, EmptyState, Notice, PageHeader, Panel, Stat, StatGroup } from "~/components/admin";
import { buttonClass } from "~/components/ui";
import { adminEmailContext } from "~/lib/admin-context";
import { emailConfig } from "~/lib/config.server";
import { getEventBySlug } from "~/lib/db.server";
import { getAppEnv } from "~/lib/env.server";
import { FEEDBACK_RATINGS, INVITES_NOW, feedbackPath, ratingLabel, speakerNoteLabel } from "~/lib/feedback";
import {
  clearFeedbackNote,
  feedbackInviteStats,
  feedbackIsOpen,
  feedbackSummary,
  queueFeedbackInvites,
  sendFeedbackInvites,
  sendFeedbackInviteTest,
  type InviteStats,
  updateFeedbackOpen,
  type FeedbackNote,
  type FeedbackNoteField,
} from "~/lib/feedback.server";

export function meta() {
  return [{ title: "Umpan balik – PPME Den Haag" }, { name: "robots", content: "noindex" }];
}

async function currentEvent() {
  const env = getAppEnv();
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw new Response("Acara tidak ditemukan.", { status: 404 });
  return { env, event };
}

export async function loader({ context }: Route.LoaderArgs) {
  const { env, event } = await currentEvent();
  // The public page lives on the public Worker's origin, so the link must be absolute (relative in local dev).
  const base = env.PUBLIC_APP_URL?.trim().replace(/\/$/, "") ?? "";
  return {
    open: feedbackIsOpen(event),
    publicUrl: `${base}${feedbackPath(event.slug)}`,
    speakerLabel: speakerNoteLabel(event.speaker),
    summary: await feedbackSummary(env.DB, event.id),
    invites: await feedbackInviteStats(env.DB, event.id),
    actor: context.get(adminEmailContext),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env, event } = await currentEvent();
  const actor = context.get(adminEmailContext);
  const form = await request.formData();
  switch (String(form.get("intent") ?? "")) {
    case "save-feedback-open":
      return updateFeedbackOpen(env.DB, actor, event.id, form.get("open") === "1");
    case "clear-feedback-note":
      return clearFeedbackNote(
        env.DB,
        actor,
        event.id,
        String(form.get("responseId") ?? ""),
        String(form.get("field") ?? "") as FeedbackNoteField,
      );
    case "test-feedback-invite":
      return sendFeedbackInviteTest(env.DB, emailConfig(env), actor, event);
    case "queue-feedback-invites": {
      const queued = await queueFeedbackInvites(env.DB, actor, event.id);
      if (!queued.ok) return queued;
      // A first batch right away (paced), so the admin sees it working; the 5-minute job sends the rest.
      const sent = await sendFeedbackInvites(env.DB, emailConfig(env), INVITES_NOW);
      const stats = await feedbackInviteStats(env.DB, event.id);
      const rest = stats.queued - stats.sent - stats.failed;
      return {
        ok: sent.failed === 0,
        message:
          `${queued.message} ${sent.sent} terkirim sekarang${sent.failed ? `, ${sent.failed} gagal (dicoba lagi otomatis)` : ""}.` +
          (rest > 0 ? ` Sisanya (${rest}) dikirim otomatis dalam beberapa menit.` : ""),
      };
    }
    default:
      return { ok: false, message: "Aksi tidak dikenal." };
  }
}

export default function FeedbackAdmin({ loaderData }: Route.ComponentProps) {
  const { open, publicUrl, speakerLabel, summary, invites, actor } = loaderData;
  return (
    <>
      <PageHeader
        eyebrow="Setelah acara"
        title="Umpan balik peserta"
        description="Jawaban anonim dari formulir umpan balik: tanpa nama, email, alamat IP, atau jam pengiriman."
        actions={
          <>
            <a href={publicUrl} target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
              <ArrowTopRightOnSquareIcon className="size-4" aria-hidden="true" />
              Buka formulir
            </a>
            <a href="/admin/feedback/email" target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
              <EnvelopeIcon className="size-4" aria-hidden="true" />
              Lihat email undangan
            </a>
            <a href="/admin/feedback/export" className={buttonClass("secondary", "sm")} download>
              <DocumentArrowDownIcon className="size-4" aria-hidden="true" />
              Unduh CSV
            </a>
          </>
        }
      />

      <Panel title="Formulir umpan balik" icon={InboxIcon}>
        <OpenToggle open={open} publicUrl={publicUrl} />
      </Panel>

      <Panel title="Undangan email" icon={PaperAirplaneIcon} className="mt-6">
        <InvitePanel open={open} invites={invites} actor={actor} />
      </Panel>

      <div className="mt-6">
        <StatGroup>
          <Stat label="Jawaban" value={summary.total} icon={InboxIcon} />
          <Stat
            label="Rata-rata kesan"
            value={summary.average === null ? "–" : summary.average.toLocaleString("id-ID", { minimumFractionDigits: 1 })}
            sub="skala 1 (sangat kurang) – 5 (sangat baik)"
            icon={StarIcon}
          />
          <Stat label="Masukan untuk panitia" value={summary.organizerNotes.length} icon={ChatBubbleLeftRightIcon} />
          <Stat label="Pesan untuk pemateri" value={summary.speakerNotes.length} icon={MicrophoneIcon} />
        </StatGroup>
      </div>

      <Panel title="Kesan peserta" icon={ChartBarIcon} className="mt-6">
        <RatingBars counts={summary.counts} total={summary.total} />
      </Panel>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Masukan untuk panitia" icon={ChatBubbleLeftRightIcon} flush>
          <NoteList notes={summary.organizerNotes} field="organizer" empty="Belum ada masukan untuk panitia." />
        </Panel>
        <Panel
          title={speakerLabel}
          icon={MicrophoneIcon}
          flush
          actions={summary.speakerNotes.length ? <CopyAllButton notes={summary.speakerNotes} /> : null}
        >
          <NoteList notes={summary.speakerNotes} field="speaker" empty="Belum ada pesan untuk pemateri." />
        </Panel>
      </div>
    </>
  );
}

function InvitePanel({ open, invites, actor }: { open: boolean; invites: InviteStats; actor: string }) {
  const left = invites.eligible - invites.queued;
  const waiting = invites.queued - invites.sent - invites.failed;
  return (
    <>
      <p className="text-sm text-slate-600">
        Dikirim hanya ke pendaftar yang <span className="font-semibold text-slate-900">bersedia menerima informasi kegiatan</span>{" "}
        dan <span className="font-semibold text-slate-900">hadir</span> (minimal satu peserta check-in). Semua penerima
        mendapat tautan yang sama.
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200/80 bg-slate-200/80 sm:grid-cols-4">
        {[
          ["Penerima", invites.eligible],
          ["Terkirim", invites.sent],
          ["Menunggu", waiting],
          ["Gagal", invites.failed],
        ].map(([label, value]) => (
          <div key={label} className="bg-white/90 px-4 py-3">
            <dt className="text-xs font-medium text-slate-500">{label}</dt>
            <dd className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <ActionButton
          intent="test-feedback-invite"
          label="Kirim email uji ke saya"
          tone="neutral"
          icon={EnvelopeIcon}
          size="md"
        />
        <ActionButton
          intent="queue-feedback-invites"
          label={left > 0 ? `Kirim undangan ke ${left} peserta` : invites.eligible === 0 ? "Belum ada penerima" : "Semua undangan sudah diantrekan"}
          icon={PaperAirplaneIcon}
          size="md"
          disabled={!open || left <= 0}
          confirm={{
            title: `Kirim undangan ke ${left} peserta?`,
            description: `Email "Bagaimana kesan Anda?" dikirim ke ${left} pendaftar yang hadir dan bersedia menerima informasi kegiatan. Setiap orang hanya menerimanya sekali; tidak dapat dibatalkan.`,
            confirmLabel: "Kirim sekarang",
            tone: "info",
            icon: PaperAirplaneIcon,
          }}
        />
      </div>
      <ul className="mt-6 space-y-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
        <li className="flex items-start gap-2">
          <InformationCircleIcon className="mt-px size-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>
            Email uji memakai nama contoh dan dikirim ke {actor}. Undangan hanya bisa dikirim saat formulir dibuka.
            {INVITES_NOW} email pertama langsung dikirim; sisanya dikirim otomatis setiap 5 menit.
          </span>
        </li>
      </ul>
    </>
  );
}

function OpenToggle({ open, publicUrl }: { open: boolean; publicUrl: string }) {
  const fetcher = useFetcher<{ ok: boolean; message: string }>();
  const pending = fetcher.formData ? fetcher.formData.get("open") === "1" : null;
  const on = pending ?? open;
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">
            {on ? "Formulir dibuka: peserta dapat mengirim umpan balik" : "Formulir ditutup: tidak menerima jawaban"}
          </p>
          <p className="mt-1 text-sm break-all text-slate-600">{publicUrl}</p>
        </div>
        <Switch
          checked={on}
          disabled={fetcher.state !== "idle"}
          onChange={(v) => fetcher.submit({ intent: "save-feedback-open", open: v ? "1" : "0" }, { method: "post" })}
          aria-label="Buka formulir umpan balik"
          className="group relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border border-slate-300 bg-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60 data-checked:border-brand data-checked:bg-brand"
        >
          <span className="pointer-events-none inline-block size-5 translate-x-0.5 translate-y-px rounded-full bg-white shadow transition-transform group-data-checked:translate-x-5" />
        </Switch>
      </div>
      <Notice result={fetcher.data} className="mt-4" />
      <ul className="mt-6 space-y-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
        <li className="flex items-start gap-2">
          <EyeSlashIcon className="mt-px size-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>
            Anonim: satu tautan yang sama untuk semua orang, tanpa kode per orang. Yang disimpan hanya tanggal, penilaian, dan dua
            pesan. Satu orang bisa mengisi lebih dari sekali (misalnya untuk anggota keluarga lain); pemeriksaan keamanan
            Turnstile mencegah bot.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <InformationCircleIcon className="mt-px size-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Setiap perubahan dicatat di audit log dan berlaku seketika.</span>
        </li>
      </ul>
    </>
  );
}

function RatingBars({ counts, total }: { counts: number[]; total: number }) {
  const max = Math.max(1, ...counts);
  return (
    <ul className="space-y-3">
      {[...FEEDBACK_RATINGS].reverse().map((r) => {
        const n = counts[r.value - 1] ?? 0;
        const pct = total ? Math.round((n / total) * 100) : 0;
        return (
          <li key={r.value} className="grid grid-cols-[7.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_6rem]">
            <span className="flex items-center gap-2 text-slate-700">
              <RatingFace rating={r.value} className="size-7" />
              <span className="truncate">{r.label}</span>
            </span>
            <span className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
              <span className="block h-full rounded-full bg-brand transition-all" style={{ width: `${(n / max) * 100}%` }} />
            </span>
            <span className="text-right text-slate-600 tabular-nums">
              <span className="font-semibold text-slate-900">{n}</span> · {pct}%
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function NoteList({ notes, field, empty }: { notes: FeedbackNote[]; field: FeedbackNoteField; empty: string }) {
  if (!notes.length) return <EmptyState icon={ChatBubbleLeftRightIcon}>{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-slate-100">
      {notes.map((note) => (
        <li key={note.id} className="flex items-start gap-3 px-4 py-4 sm:px-5">
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-relaxed whitespace-pre-line break-words text-slate-800">{note.text}</p>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>{formatDay(note.day)}</span>
              <span className="inline-flex items-center gap-1">
                <StarIcon className="size-3.5 text-slate-400" aria-hidden="true" />
                Kesan {note.rating} – {ratingLabel(note.rating)}
              </span>
            </p>
          </div>
          <ActionButton
            intent="clear-feedback-note"
            extra={{ responseId: note.id, field }}
            label="Hapus pesan ini"
            icon={TrashIcon}
            iconOnly
            confirm={{
              title: "Hapus pesan ini?",
              description:
                "Gunakan ini bila pesan memuat nama, data pribadi, atau kata-kata yang tidak pantas. Penilaiannya tetap dihitung. Tidak dapat dibatalkan.",
              confirmLabel: "Hapus pesan",
              tone: "danger",
              icon: TrashIcon,
            }}
          />
        </li>
      ))}
    </ul>
  );
}

/** Copies every message for the speaker as plain text, ready to paste into an email or WhatsApp. */
function CopyAllButton({ notes }: { notes: FeedbackNote[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(notes.map((n) => n.text).join("\n\n---\n\n"));
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2500);
        } catch {
          setCopied(false);
        }
      }}
      className={buttonClass("ghost", "sm", "-my-1")}
    >
      {copied ? <CheckIcon className="size-4" aria-hidden="true" /> : <ClipboardDocumentIcon className="size-4" aria-hidden="true" />}
      {copied ? "Disalin" : "Salin semua"}
    </button>
  );
}

const DAY_FORMAT = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** "2026-12-07" -> "7 Desember 2026" (a calendar day without time, so UTC keeps it unchanged). */
const formatDay = (day: string) => DAY_FORMAT.format(new Date(`${day}T00:00:00Z`));

import { ArrowPathIcon, CalendarDaysIcon, CheckCircleIcon, EyeSlashIcon, LockClosedIcon, MicrophoneIcon } from "@heroicons/react/24/outline";
import { Link, data, useNavigation } from "react-router";

import type { Route } from "./+types/feedback";
import { FeedbackForm, type FeedbackFailure } from "~/components/feedback/FeedbackForm";
import { PageShell } from "~/components/register/PageShell";
import { Callout, Eyebrow, Logo, buttonClass } from "~/components/ui";
import { isSameOrigin, isSecureRequest, readCookie, serializeCookie } from "~/lib/auth.server";
import { featureEnabled } from "~/lib/config.server";
import { getEventBySlug } from "~/lib/db.server";
import { getAppEnv } from "~/lib/env.server";
import { feedbackPath, parseFeedback } from "~/lib/feedback";
import { feedbackIsOpen, submitFeedback } from "~/lib/feedback.server";
import { formatLongDate } from "~/lib/format";
import { verifyTurnstile } from "~/lib/turnstile.server";

// Public, ANONYMOUS post-event feedback (migration 0026). Privacy rules for this route:
// - Turnstile is verified WITHOUT the visitor's IP (remoteip is optional), and nothing about the answers is logged.
// - The only cookie says "this browser already answered" (value "1", path = this page): it is not an id and the server
//   stores nothing about it. It only switches the page to the thank-you view; "Isi lagi" is always possible.

/** Page title (user wording, 6 Dec 2026). */
const FEEDBACK_TITLE = "Kesan dan Pesan Pasca Acara";

const DONE_COOKIE = "ppme_feedback";
const DONE_MAX_AGE = 120 * 24 * 60 * 60;

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData ? `${FEEDBACK_TITLE} – ${loaderData.event.title}` : FEEDBACK_TITLE },
    { name: "robots", content: "noindex" },
  ];
}

async function loadEvent(slug: string) {
  const env = getAppEnv();
  if (!featureEnabled(env, "public")) throw data("Tidak ditemukan.", { status: 404 });
  const event = await getEventBySlug(env.DB, slug);
  if (!event) throw data("Acara tidak ditemukan.", { status: 404 });
  return { env, event };
}

export async function loader({ request, params, url }: Route.LoaderArgs) {
  const { env, event } = await loadEvent(params.slug);
  return {
    event: {
      slug: event.slug,
      title: event.title,
      speaker: event.speaker,
      date: formatLongDate(event.starts_at), // formatted on the server so SSR and browser agree
    },
    open: feedbackIsOpen(event),
    alreadySent: readCookie(request, DONE_COOKIE) === "1" && !url.searchParams.has("lagi"),
    // The invitation email links its five score buttons to ?nilai=1..5 (the same URLs for everyone): preselect it.
    initialRating: initialRating(url.searchParams.get("nilai")),
    siteKey: env.TURNSTILE_SITE_KEY?.trim() ?? "",
  };
}

function initialRating(raw: string | null): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

type ActionData = { ok: true } | ({ ok: false } & FeedbackFailure);

export async function action({ request, params }: Route.ActionArgs) {
  const { env, event } = await loadEvent(params.slug);
  if (!isSameOrigin(request)) throw data("Permintaan ditolak.", { status: 403 });
  const form = await request.formData();

  // No remoteip on purpose: the visitor's IP address is never passed on (anonymous by design).
  const turnstile = await verifyTurnstile(env.TURNSTILE_SECRET, form.get("cf-turnstile-response")?.toString() ?? null, null);
  if (!turnstile.success) {
    console.error("feedback turnstile failed:", turnstile.errorCodes.join(",") || "unknown");
    return data<ActionData>(
      { ok: false, errors: {}, message: "Verifikasi keamanan gagal atau kedaluwarsa. Silakan selesaikan verifikasi lalu kirim ulang." },
      { status: 400 },
    );
  }

  const parsed = parseFeedback(form);
  if (!parsed.ok) {
    return data<ActionData>({ ok: false, errors: parsed.errors, message: "Periksa kembali isian yang ditandai." }, { status: 400 });
  }

  const res = await submitFeedback(env.DB, event.id, parsed.value);
  if (!res.ok) {
    return data<ActionData>(
      {
        ok: false,
        errors: {},
        message:
          res.reason === "closed"
            ? "Formulir umpan balik sudah ditutup. Terima kasih atas perhatian Anda."
            : "Formulir umpan balik tidak dapat menerima jawaban lagi. Silakan hubungi panitia.",
      },
      { status: 409 },
    );
  }
  const cookie = serializeCookie(DONE_COOKIE, "1", {
    maxAge: DONE_MAX_AGE,
    secure: isSecureRequest(request),
    path: feedbackPath(event.slug),
  });
  return data<ActionData>({ ok: true }, { headers: { "Set-Cookie": cookie } });
}

export default function FeedbackPage({ loaderData, actionData }: Route.ComponentProps) {
  const { event, open, alreadySent, siteKey, initialRating } = loaderData;
  const result = actionData as ActionData | undefined;
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting";
  // Coming from a score button in the email means "answer now", even when this browser answered before.
  const thanks = result?.ok || (alreadySent && !result && initialRating === null);

  return (
    <PageShell>
      <header className="px-5 pt-7 pb-6 sm:px-8 sm:pt-10 lg:px-10 lg:pt-12">
        <div className="flex items-start justify-between gap-4 sm:gap-8">
          <div className="min-w-0">
            <Eyebrow className="flex items-center gap-2 text-brand">
              <span className="inline-block size-1.5 rounded-full bg-brand" aria-hidden="true" />
              Umpan balik
            </Eyebrow>
            <h1 className="text-gradient-brand mt-3 text-[1.75rem] leading-[1.12] font-bold tracking-tight text-balance sm:text-4xl">
              {thanks ? "Terima kasih atas kesan dan pesan Anda" : FEEDBACK_TITLE}
            </h1>
            <p className="mt-3 text-[15px] font-medium text-slate-700">{event.title}</p>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-500">
              <li className="flex items-center gap-1.5">
                <CalendarDaysIcon className="size-4 text-brand" aria-hidden="true" />
                {event.date}
              </li>
              {event.speaker ? (
                <li className="flex items-center gap-1.5">
                  <MicrophoneIcon className="size-4 text-brand" aria-hidden="true" />
                  {event.speaker}
                </li>
              ) : null}
            </ul>
          </div>
          <Logo className="h-11 w-auto sm:h-14 lg:h-16" />
        </div>
      </header>

      {thanks ? (
        <ThankYou slug={event.slug} canRepeat={open} />
      ) : !open ? (
        <div className="border-t border-slate-200/80 px-5 py-10 sm:px-8 lg:px-10">
          <Callout tone="neutral" role="status" icon={LockClosedIcon} title="Formulir umpan balik sedang ditutup">
            <p>Saat ini formulir umpan balik tidak menerima jawaban. Terima kasih atas perhatian Anda.</p>
          </Callout>
        </div>
      ) : (
        <>
          <AnonymityBar />
          <FeedbackForm
            speaker={event.speaker}
            initialRating={initialRating}
            siteKey={siteKey}
            failure={result && !result.ok ? result : undefined}
            submitting={submitting}
          />
        </>
      )}
    </PageShell>
  );
}

function AnonymityBar() {
  return (
    <div className="flex items-start gap-3 border-t border-slate-200/80 bg-slate-50/70 px-5 py-4 text-sm leading-relaxed text-slate-600 sm:px-8 lg:px-10">
      <EyeSlashIcon className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
      <p>
        <span className="font-semibold text-slate-900">Masukan akan dikirim secara anonim.</span> Kami tidak mencatat nama, email, atau
        alamat IP Anda, dan jawaban tidak dihubungkan dengan pendaftaran. Mohon tidak menuliskan nama atau data pribadi di
        kolom isian.
      </p>
    </div>
  );
}

function ThankYou({ slug, canRepeat }: { slug: string; canRepeat: boolean }) {
  return (
    <div className="border-t border-slate-200/80 px-5 py-10 sm:px-8 lg:px-10 lg:py-12">
      <div className="flex max-w-2xl gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm shadow-emerald-700/20">
          <CheckCircleIcon className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 space-y-3 text-[15px] leading-relaxed text-slate-600">
          <p className="text-lg font-semibold text-slate-900">Jazakumullahu khairan.</p>
          <p>
            Umpan balik Anda sudah kami terima. Masukan Anda membantu kami menyiapkan kajian berikutnya dengan lebih baik, dan
            pesan untuk pemateri akan kami sampaikan.
          </p>
        </div>
      </div>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:pl-15">
        {canRepeat ? (
          <Link to={`${feedbackPath(slug)}?lagi`} reloadDocument className={buttonClass("secondary", "md")}>
            <ArrowPathIcon className="size-4" aria-hidden="true" />
            Isi lagi untuk anggota keluarga lain
          </Link>
        ) : null}
        <a href="https://www.ppmedenhaag.nl/" className={buttonClass("ghost", "md")}>
          Ke situs PPME Den Haag
        </a>
      </div>
    </div>
  );
}

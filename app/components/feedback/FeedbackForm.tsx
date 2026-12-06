import { useId, useState, type ReactNode } from "react";
import { Field, Label, Radio, RadioGroup } from "@headlessui/react";
import {
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  FaceSmileIcon,
  HandThumbDownIcon,
  HandThumbUpIcon,
  MicrophoneIcon,
  PaperAirplaneIcon,
} from "@heroicons/react/24/outline";
import { Form } from "react-router";

import { Turnstile } from "~/components/Turnstile";
import { RatingFace } from "~/components/feedback/RatingFace";
import { FieldError } from "~/components/register/controls";
import { Callout, Spinner, buttonClass, type IconComponent } from "~/components/ui";
import { FEEDBACK_NOTE_MAX, FEEDBACK_RATINGS, speakerNoteLabel, type FeedbackErrors } from "~/lib/feedback";

export interface FeedbackFailure {
  message: string;
  errors: FeedbackErrors;
}

/**
 * The anonymous feedback form: one required rating and two optional texts. Same section layout, tiles and footer bar
 * as the registration form. No field asks for anything that identifies the sender.
 */
export function FeedbackForm({
  speaker,
  initialRating,
  siteKey,
  failure,
  submitting,
}: {
  speaker: string | null;
  /** Score preselected from the email link (?nilai=), null = none. */
  initialRating: number | null;
  siteKey: string;
  failure?: FeedbackFailure;
  submitting: boolean;
}) {
  const [rating, setRating] = useState<number | null>(initialRating);
  const [tried, setTried] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [organizerFilled, setOrganizerFilled] = useState(false);
  const [speakerFilled, setSpeakerFilled] = useState(false);
  const ratingError = (tried && rating === null ? "Pilih salah satu penilaian." : undefined) ?? failure?.errors.rating;
  const speakerLabel = speakerNoteLabel(speaker);
  // Live progress over the three questions (SSR-safe: the first render only depends on initialRating).
  const steps: ProgressStep[] = [
    { id: "pertanyaan-1", label: "Kesan", done: rating !== null },
    { id: "pertanyaan-2", label: "Masukan", done: organizerFilled },
    { id: "pertanyaan-3", label: "Pesan", done: speakerFilled },
  ];

  return (
    <Form
      method="post"
      noValidate
      onSubmit={(e) => {
        // Headless RadioGroup has no native `required`: check it here, the server check stays authoritative.
        if (rating === null) {
          e.preventDefault();
          setTried(true);
        }
      }}
    >
      <ProgressStrip steps={steps} />
      <div className="divide-y divide-slate-200/80 border-t border-slate-200/80">
        <FeedbackSection
          id={steps[0].id}
          done={steps[0].done}
          icon={FaceSmileIcon}
          title="Kesan Anda"
          description="Secara keseluruhan, bagaimana kesan Anda terhadap kajian ini?"
        >
          <RatingField value={rating} onChange={setRating} error={ratingError} />
        </FeedbackSection>

        <FeedbackSection
          id={steps[1].id}
          done={steps[1].done}
          icon={ChatBubbleLeftRightIcon}
          title="Masukan untuk panitia"
          description="Apa yang sudah baik, dan apa yang sebaiknya kami perbaiki untuk kegiatan berikutnya?"
        >
          <NoteField
            name="organizerNote"
            label="Tulis masukan Anda"
            placeholder="Misalnya tentang tempat, waktu, pendaftaran, check-in, atau konsumsi."
            error={failure?.errors.organizerNote}
            onFilledChange={setOrganizerFilled}
          />
        </FeedbackSection>

        <FeedbackSection
          id={steps[2].id}
          done={steps[2].done}
          icon={MicrophoneIcon}
          title={speakerLabel}
          description="Ungkapan terima kasih, kesan, atau harapan Anda. Panitia akan menyampaikannya kepada pemateri."
        >
          <NoteField
            name="speakerNote"
            label="Tulis pesan Anda"
            placeholder="Tulis pesan Anda di sini."
            error={failure?.errors.speakerNote}
            onFilledChange={setSpeakerFilled}
          />
        </FeedbackSection>
      </div>

      <div className="border-t border-slate-200/80 bg-slate-50/70 px-5 py-6 sm:px-8 lg:px-10">
        {failure ? (
          <Callout tone="danger" role="alert" icon={ExclamationCircleIcon} className="mb-5">
            <p>{failure.message}</p>
          </Callout>
        ) : null}
        <ProgressSummary steps={steps} />
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          {siteKey ? (
            <Turnstile siteKey={siteKey} resetKey={failure} onToken={setToken} />
          ) : (
            <Callout tone="danger" icon={ExclamationTriangleIcon} className="text-[13px]">
              Verifikasi keamanan belum dikonfigurasi di server ini, sehingga umpan balik tidak dapat dikirim.
            </Callout>
          )}
          <button
            type="submit"
            disabled={submitting || !token}
            className={buttonClass("primary", "lg", "w-full md:w-auto md:min-w-64")}
          >
            {submitting ? <Spinner /> : null}
            {submitting ? "Mengirim…" : "Kirim umpan balik"}
            {submitting ? null : <PaperAirplaneIcon className="size-5" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </Form>
  );
}

/** Two-column section (icon tile, heading and description on the left; field on the right), as in the registration form. */
function FeedbackSection({
  id,
  done,
  icon: Icon,
  title,
  description,
  children,
}: {
  id: string;
  done: boolean;
  icon: IconComponent;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="grid scroll-mt-24 gap-x-10 gap-y-5 px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:px-10 lg:py-10"
    >
      <div>
        <div className="flex items-center gap-3 lg:flex-col lg:items-start">
          <span className="relative flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-white shadow-sm shadow-brand/20">
            <Icon className="size-5" aria-hidden="true" />
            <DoneBadge done={done} className="absolute -top-1.5 -right-1.5" />
          </span>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl">{title}</h2>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/**
 * Five face tiles from "Sangat kurang" to "Sangat baik" (Headless UI RadioGroup, posts `rating`), under a scale line that
 * runs from a thumbs-down "Kurang" to a thumbs-up "Baik" (design T2, chosen 6 Dec 2026).
 */
function RatingField({
  value,
  onChange,
  error,
}: {
  value: number | null;
  onChange: (value: number) => void;
  error?: string;
}) {
  return (
    <Field>
      <Label className="mb-3 block text-sm font-medium text-slate-800">
        Penilaian Anda
        <span className="ml-0.5 text-red-600" aria-hidden="true">
          *
        </span>
      </Label>
      <div className="mb-2.5 flex items-center gap-2 text-xs font-medium text-slate-500" aria-hidden="true">
        <HandThumbDownIcon className="size-[18px] shrink-0 text-slate-500" />
        <span>Kurang</span>
        <span className="h-0.5 flex-1 rounded-full bg-gradient-to-r from-slate-300 via-brand-200 to-brand" />
        <span className="text-brand-dark">Baik</span>
        <HandThumbUpIcon className="size-[18px] shrink-0 text-brand" />
      </div>
      <RadioGroup
        name="rating"
        value={value ?? 0}
        onChange={onChange}
        aria-invalid={error ? true : undefined}
        className="grid grid-cols-5 gap-1.5 sm:gap-2"
      >
        {FEEDBACK_RATINGS.map((r) => (
          <Radio
            key={r.value}
            value={r.value}
            aria-label={`${r.value} – ${r.label}`}
            className={`group flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border bg-white px-1 py-3 text-center shadow-xs transition duration-150 select-none hover:border-slate-400 data-checked:border-brand data-checked:bg-brand-50/70 data-checked:shadow-[inset_0_0_0_1px_var(--color-brand)] data-focus:outline-none data-focus:ring-4 data-focus:ring-brand/15 sm:min-h-28 ${
              error ? "border-red-400" : "border-slate-300"
            }`}
          >
            <RatingFace rating={r.value} className="size-10 sm:size-12" />
            <span className="text-[11px] leading-tight font-medium text-slate-600 group-data-checked:text-brand-dark sm:text-[13px]">
              {r.label}
            </span>
          </Radio>
        ))}
      </RadioGroup>
      <FieldError>{error}</FieldError>
    </Field>
  );
}

/** Optional multi-line text with a live character counter. */
function NoteField({
  name,
  label,
  placeholder,
  error,
  onFilledChange,
}: {
  name: string;
  label: string;
  placeholder: string;
  error?: string;
  /** Called with true/false when the text goes from empty to filled and back (drives the progress strip). */
  onFilledChange?: (filled: boolean) => void;
}) {
  const id = useId();
  const [length, setLength] = useState(0);
  const near = length > FEEDBACK_NOTE_MAX * 0.9;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-800">
        {label} <span className="font-normal text-slate-500">(opsional)</span>
      </label>
      <textarea
        id={id}
        name={name}
        rows={5}
        maxLength={FEEDBACK_NOTE_MAX}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-count`}
        onChange={(e) => {
          setLength(e.target.value.length);
          onFilledChange?.(e.target.value.trim().length > 0);
        }}
        className={`block w-full resize-y rounded-lg border bg-white px-3.5 py-3 text-[15px] leading-relaxed text-slate-900 shadow-xs transition duration-150 placeholder:text-slate-400 focus:ring-4 focus:outline-none ${
          error
            ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
            : "border-slate-300 hover:border-slate-400 focus:border-brand focus:ring-brand/15"
        }`}
      />
      <div className="mt-1.5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <FieldError>{error}</FieldError>
        </div>
        <p id={`${id}-count`} className={`shrink-0 text-xs tabular-nums ${near ? "text-amber-700" : "text-slate-400"}`}>
          {length}/{FEEDBACK_NOTE_MAX}
        </p>
      </div>
    </div>
  );
}

interface ProgressStep {
  id: string;
  label: string;
  done: boolean;
}

const motion = "transition-all duration-500 ease-out motion-reduce:transition-none";

/** Small round check that pops in when a question is answered. */
function DoneBadge({ done, className = "" }: { done: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm ring-2 ring-white transition duration-300 ease-out motion-reduce:transition-none ${
        done ? "scale-100 opacity-100" : "scale-50 opacity-0"
      } ${className}`}
    >
      <CheckIcon strokeWidth={3} className="size-3" />
    </span>
  );
}

/**
 * Sticky strip at the top of the form: one segment per question that fills with a short animation as soon as the
 * question is answered, plus a counter. Each segment jumps to its question.
 */
function ProgressStrip({ steps }: { steps: ProgressStep[] }) {
  const done = steps.filter((s) => s.done).length;
  const complete = done === steps.length;
  return (
    <nav
      aria-label="Kemajuan pengisian"
      className="sticky top-0 z-20 border-t border-slate-200/80 bg-white/90 px-5 py-3 backdrop-blur-md sm:px-8 lg:px-10"
    >
      <div className="flex items-center gap-4">
        <ol className="grid flex-1 grid-cols-3 gap-2 sm:gap-3">
          {steps.map((step, i) => (
            <li key={step.id}>
              <a
                href={`#${step.id}`}
                className="group block rounded-md focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
              >
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span
                    className={`flex size-4 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums ${motion} ${
                      step.done ? "bg-brand text-white" : "bg-slate-200 text-slate-600 group-hover:bg-slate-300"
                    }`}
                  >
                    {step.done ? <CheckIcon strokeWidth={3.5} className="size-2.5" aria-hidden="true" /> : i + 1}
                  </span>
                  <span className={step.done ? "text-brand-dark" : "text-slate-500"}>{step.label}</span>
                  <span className="sr-only">{step.done ? "(sudah diisi)" : "(belum diisi)"}</span>
                </span>
                <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-200">
                  <span
                    className={`block h-full origin-left rounded-full bg-brand ${motion} ${step.done ? "scale-x-100" : "scale-x-0"}`}
                  />
                </span>
              </a>
            </li>
          ))}
        </ol>
        <p
          aria-live="polite"
          className={`flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums ${motion} ${complete ? "text-emerald-700" : "text-slate-700"}`}
        >
          {complete ? <CheckIcon strokeWidth={3} className="size-4" aria-hidden="true" /> : null}
          {done}/{steps.length}
          <span className="sr-only"> pertanyaan sudah diisi</span>
        </p>
      </div>
    </nav>
  );
}

/** One line above the send button: how many questions are answered, and that 2 and 3 are optional. */
function ProgressSummary({ steps }: { steps: ProgressStep[] }) {
  const done = steps.filter((s) => s.done).length;
  const text =
    done === steps.length
      ? "Lengkap! Ketiga pertanyaan sudah diisi. Terima kasih."
      : !steps[0].done
        ? "Pilih kesan Anda dulu; pertanyaan 2 dan 3 boleh dikosongkan."
        : `${done} dari ${steps.length} pertanyaan sudah diisi. Pertanyaan 2 dan 3 opsional.`;
  return (
    <div className="mb-5 flex items-center gap-3">
      <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
        <span
          className={`block h-full rounded-full ${motion} ${done === steps.length ? "bg-emerald-600" : "bg-brand"}`}
          style={{ width: `${(done / steps.length) * 100}%` }}
        />
      </span>
      <p className="text-sm text-slate-600">{text}</p>
    </div>
  );
}

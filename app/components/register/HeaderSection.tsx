import {
  ArrowUpRightIcon,
  BanknotesIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
  ClockIcon,
  EnvelopeIcon,
  FaceSmileIcon,
  MapPinIcon,
  IdentificationIcon,
  LockClosedIcon,
  MicrophoneIcon,
  NoSymbolIcon,
  QrCodeIcon,
  UserGroupIcon,
  UsersIcon,
  VideoCameraIcon,
} from "@heroicons/react/24/outline";

import { Eyebrow, Logo } from "~/components/ui";
import { formatEuro, formatLongDate, formatTime } from "~/lib/format";
import { registrationRules, type RuleKey } from "~/lib/rules";
import { EventDetailRow } from "./EventDetailRow";

export interface PublicEvent {
  slug: string;
  title: string;
  speaker: string | null;
  theme: string | null;
  infoUrl: string | null;
  locationName?: string | null;
  locationAddress?: string | null;
  locationMapUrl?: string | null;
  startsAt: string;
  /** Hijri date of the event day, computed on the server (e.g. "25 Jumadil Akhir 1448"). */
  startsAtHijri?: string;
  endsAt: string;
  registrationClosesAt: string | null;
  nonMemberOpensAt?: string | null;
  maxFamily: number;
  priceCents: number;
  payWindowHours: number;
  /** The event limits balita + anak: one extra line in the rules. */
  childLimited: boolean;
}

/** Title row (title + logo), greeting, event metadata grid and the registration rules. */
export function HeaderSection({ event }: { event: PublicEvent }) {
  return (
    <header>
      <div className="px-5 pt-7 sm:px-8 sm:pt-10 lg:px-10 lg:pt-12">
        <div className="flex items-start justify-between gap-4 sm:gap-8">
          <div className="min-w-0">
            <Eyebrow className="flex items-center gap-2 text-brand">
              <span className="inline-block size-1.5 rounded-full bg-brand" aria-hidden="true" />
              Pendaftaran peserta
            </Eyebrow>
            <h1 className="text-gradient-brand mt-3 text-[1.75rem] leading-[1.12] font-bold tracking-tight text-balance sm:text-4xl lg:text-[2.75rem]">
              {event.title}
            </h1>
          </div>
          <Logo className="h-11 w-auto sm:h-14 lg:h-16" />
        </div>

        <div className="mt-6 max-w-3xl space-y-2 text-[15px] leading-relaxed text-slate-600 sm:text-base">
          <p lang="ar" dir="rtl" className="font-arabic pt-1 text-right text-2xl leading-loose text-slate-900 sm:text-[1.75rem]">
            بِسْمِ ٱللَّٰهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
          </p>
          <p lang="ar" dir="rtl" className="font-arabic pb-1 text-right text-xl leading-loose text-slate-900 sm:text-2xl">
            اَلسَلامُ عَلَيْكُم وَرَحْمَةُ اَللهِ وَبَرَكاتُهُ
          </p>
          <p>
            Panitia Kajian PPME Den Haag membuka pendaftaran peserta kajian
            {event.speaker ? (
              <>
                {" "}
                bersama <span className="font-semibold text-slate-900">{event.speaker}</span>
              </>
            ) : null}
            {event.theme ? <> dengan tema “{event.theme}”</> : null}.
          </p>
          {event.infoUrl ? (
            <a
              href={event.infoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-1.5 rounded-sm pt-1 text-sm font-semibold text-brand hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Info lengkap acara
              <ArrowUpRightIcon
                className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                aria-hidden="true"
              />
            </a>
          ) : null}
        </div>
      </div>

      <dl className="mt-8 grid gap-px border-y border-slate-200/80 bg-slate-200/80 sm:grid-cols-2 lg:grid-cols-4">
        <EventDetailRow
          icon={CalendarDaysIcon}
          label="Tanggal"
          value={formatLongDate(event.startsAt)}
          sub={event.startsAtHijri || undefined}
        />
        <EventDetailRow
          icon={ClockIcon}
          label="Waktu"
          value={`${formatTime(event.startsAt)} – ${formatTime(event.endsAt)}`}
          sub="Waktu Belanda"
        />
        {event.speaker ? (
          <EventDetailRow icon={MicrophoneIcon} label="Pemateri" value={event.speaker} />
        ) : (
          <EventDetailRow icon={UserGroupIcon} label="Penyelenggara" value="PPME Den Haag" />
        )}
        {event.registrationClosesAt ? (
          <EventDetailRow
            icon={LockClosedIcon}
            label="Batas pendaftaran"
            value={formatLongDate(event.registrationClosesAt)}
            sub={`Pukul ${formatTime(event.registrationClosesAt)} waktu Belanda`}
          />
        ) : (
          <EventDetailRow
            icon={BanknotesIcon}
            label="Biaya"
            value={event.priceCents === 0 ? "Gratis" : "Anggota gratis"}
            sub={
              event.priceCents === 0
                ? "Untuk anggota maupun non-anggota"
                : `Non-anggota ${formatEuro(event.priceCents)} per orang (remaja & dewasa)`
            }
          />
        )}
        {event.locationName || event.locationAddress ? (
          <EventDetailRow
            icon={MapPinIcon}
            label="Lokasi"
            className="sm:col-span-2 lg:col-span-4 lg:pl-10"
            value={event.locationName ?? event.locationAddress}
            sub={
              <>
                {event.locationName ? event.locationAddress : null}
                {event.locationMapUrl ? (
                  <>
                    {event.locationName && event.locationAddress ? " · " : null}
                    <a
                      href={event.locationMapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-brand hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      Buka di Google Maps
                    </a>
                  </>
                ) : null}
              </>
            }
          />
        ) : null}
      </dl>

      <section aria-labelledby="ketentuan" className="px-5 py-8 sm:px-8 lg:px-10">
        <h2 id="ketentuan" className="text-sm font-semibold text-slate-900">
          Ketentuan pendaftaran
        </h2>
        <ul className="mt-3 grid gap-x-10 gap-y-2.5 text-sm leading-relaxed text-slate-600 lg:grid-cols-2">
          {registrationRules(event).map((rule) => (
            <Rule key={rule.key} icon={RULE_ICONS[rule.key]}>
              {rule.parts.map((part, i) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <span key={i} className="font-semibold text-slate-900">
                    {part.b}
                  </span>
                ),
              )}
            </Rule>
          ))}
        </ul>
      </section>
    </header>
  );
}

const RULE_ICONS: Record<RuleKey, typeof UsersIcon> = {
  group: UsersIcon,
  quota: UserGroupIcon,
  children: FaceSmileIcon,
  closed: NoSymbolIcon,
  fee: BanknotesIcon,
  membership: IdentificationIcon,
  qr: QrCodeIcon,
  email: EnvelopeIcon,
  once: CheckCircleIcon,
  media: VideoCameraIcon,
};

function Rule({ icon: Icon, children }: { icon: typeof UsersIcon; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

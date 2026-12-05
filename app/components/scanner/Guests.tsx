import { ArrowPathIcon, CheckIcon, ChevronRightIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Callout, Spinner } from "~/components/ui";
import type { ScannerGuestGroup } from "~/lib/checkin.server";
import { matchGuests } from "~/lib/guest-search";
import { api } from "~/lib/scanner-client";
import type { TextKey } from "~/lib/scanner-i18n";
import { ScreenFrame } from "./Info";
import { clock, useT } from "./lang";

/** Texts per list: invited guests, or registrants whose reminder email did not arrive (separate screens, user ruling 3 Dec 2026). */
const TEXTS = {
  guest: { op: "guests", title: "guestsTitle", intro: "guestsIntro", search: "guestsSearch", empty: "guestsEmpty", noMatch: "guestsNoMatch" },
  no_qr: { op: "noqr", title: "noQrTitle", intro: "noQrIntro", search: "noQrSearch", empty: "noQrEmpty", noMatch: "noQrNoMatch" },
  all: { op: "search", title: "searchTitle", intro: "searchIntro", search: "searchSearch", empty: "searchEmpty", noMatch: "searchNoMatch" },
} as const satisfies Record<ScannerGuestGroup["kind"], { op: string } & Record<"title" | "intro" | "search" | "empty" | "noMatch", TextKey>>;

/**
 * Invited guests have no QR code: the scanner searches the name, taps it and gets the normal verdict screen
 * (with the whole organisation as the group). Full names on purpose (user ruling 1 Dec 2026).
 * The same screen lists registrants without their QR email (kind "no_qr", group = registrant): the tap runs the ticket rules.
 * Kind "all" is the name search over everybody (status only); with onManual (team lead) each person who is not inside yet
 * gets a Check-in button, and a family gets "check in all" (whole family shown when one name matches).
 */
export function GuestList({
  kind = "guest",
  query,
  onQuery,
  onBack,
  onPick,
  onManual,
  refreshKey = 0,
}: {
  kind?: ScannerGuestGroup["kind"];
  query: string;
  onQuery: (q: string) => void;
  onBack: () => void;
  onPick?: (participantId: string) => void;
  /** Team lead only (kind "all"): check these people in by hand; resolves when done (the list then reloads). */
  onManual?: (participantIds: string[]) => Promise<void>;
  /** Bump to reload the list (after a manual check-in or an undo). */
  refreshKey?: number;
}) {
  const T = useT();
  const tx = TEXTS[kind];
  const searchAll = kind === "all";
  const [pending, setPending] = useState<string[]>([]);
  const [groups, setGroups] = useState<ScannerGuestGroup[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api<{ groups: ScannerGuestGroup[] }>(tx.op);
    setLoading(false);
    if (res.ok) {
      setGroups(res.data.groups);
      setError(false);
    } else if (res.kind === "session") window.location.href = "/scan/login";
    else setError(true);
  }, [tx.op]);

  useEffect(() => {
    void load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, [load, refreshKey]);

  // The search over everybody needs 2 letters (a list of ~400 names helps nobody), and shows the whole family of a match.
  const tooShort = searchAll && query.trim().length < 2;
  const shown = useMemo(() => {
    if (!groups || tooShort) return [];
    const hits = matchGuests(groups, query);
    if (!searchAll) return hits;
    const byMember = new Map(groups.flatMap((g) => g.members.map((m) => [m.id, g] as const)));
    return hits.map((h) => ({ ...h, members: byMember.get(h.members[0].id)?.members ?? h.members }));
  }, [groups, query, tooShort, searchAll]);

  async function manual(ids: string[]) {
    if (!onManual || ids.length === 0 || pending.length) return;
    setPending(ids);
    await onManual(ids);
    setPending([]);
    await load();
  }
  const all = groups?.flatMap((g) => g.members) ?? [];
  const inside = all.filter((m) => m.insideAt).length;

  return (
    <ScreenFrame title={T(tx.title)} onBack={onBack}>
      <div className="space-y-4">
        <p className="text-[15px] leading-relaxed text-slate-600">{T(searchAll && onManual ? "searchIntroLead" : tx.intro)}</p>

        <div className="flex items-center gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">{T(tx.search)}</span>
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder={T(tx.search)}
              autoFocus={searchAll}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="block min-h-12 w-full rounded-lg border border-slate-300 bg-white py-2 pr-10 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-4 focus:ring-brand/15 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => onQuery("")}
                aria-label={T("close")}
                className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <XMarkIcon className="size-5" aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label={T("guestsRefresh")}
            title={T("guestsRefresh")}
            className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
          >
            {loading ? <Spinner className="size-5" /> : <ArrowPathIcon className="size-5" aria-hidden="true" />}
          </button>
        </div>

        {groups && all.length > 0 ? (
          <p className="text-sm font-medium text-slate-700 tabular-nums">{T("guestsCount", { inside, total: all.length })}</p>
        ) : null}

        {error ? <Callout tone="danger">{T("errNetwork")}</Callout> : null}

        {groups === null && !error ? (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <Spinner className="size-4" />
            {T("loading")}
          </p>
        ) : null}

        {groups && all.length === 0 ? <p className="text-sm text-slate-500">{T(tx.empty)}</p> : null}
        {groups && all.length > 0 && tooShort ? <p className="text-sm text-slate-500">{T("searchTypeMore")}</p> : null}
        {groups && all.length > 0 && !tooShort && shown.length === 0 ? (
          <Callout tone="warning">{T(tx.noMatch)}</Callout>
        ) : null}

        <div className="space-y-6">
          {shown.map((g) => {
            const waiting = g.members.filter((m) => !m.insideAt).map((m) => m.id);
            if (searchAll) {
              return (
                <section key={g.members[0].id}>
                  <div className="flex items-center justify-between gap-3 border-b border-slate-300 pb-1.5">
                    <h2 className="min-w-0 truncate text-sm font-semibold tracking-wide text-brand-dark uppercase">{g.org}</h2>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-slate-500 tabular-nums">
                        {g.inside}/{g.total}
                      </span>
                      {onManual && waiting.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => void manual(waiting)}
                          disabled={pending.length > 0}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-brand-200 bg-white px-2.5 text-xs font-semibold text-brand-dark hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                        >
                          {T("manualCheckinAll", { n: waiting.length })}
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <ul className="divide-y divide-slate-200 border-b border-slate-200">
                    {g.members.map((m) => (
                      <li key={m.id} className="flex min-h-14 items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className={`text-base leading-snug break-words ${m.insideAt ? "text-slate-600" : "font-semibold text-slate-900"}`}>{m.name}</p>
                          <p className="text-xs text-slate-500">
                            {T(`age_${m.ageGroup}` as TextKey)}
                            {" · "}
                            {m.insideAt ? (
                              <span className="font-medium text-emerald-700">
                                {T("stateInside")} {clock(m.insideAt)}
                              </span>
                            ) : (
                              <span className="font-medium text-amber-700">{T("stateNotIn")}</span>
                            )}
                          </p>
                        </div>
                        {m.insideAt ? (
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 ring-inset" aria-hidden="true">
                            <CheckIcon className="size-4" />
                          </span>
                        ) : onManual ? (
                          <button
                            type="button"
                            onClick={() => void manual([m.id])}
                            disabled={pending.length > 0}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60"
                          >
                            {pending.includes(m.id) ? <Spinner className="size-4" /> : <CheckIcon className="size-4" aria-hidden="true" />}
                            {T("manualCheckin")}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            }
            return (
              <section key={g.members[0].id}>
                <div className="flex items-baseline justify-between gap-3 border-b border-slate-300 pb-1.5">
                  <h2 className="min-w-0 truncate text-sm font-semibold tracking-wide text-brand-dark uppercase">{g.org}</h2>
                  <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                    {g.inside}/{g.total}
                  </span>
                </div>
                <ul className="divide-y divide-slate-200 border-b border-slate-200">
                  {g.members.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => onPick?.(m.id)}
                        className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                      >
                        <div className="min-w-0 flex-1">
                          <p className={`text-base leading-snug break-words ${m.insideAt ? "text-slate-500" : "font-semibold text-slate-900"}`}>{m.name}</p>
                          <p className="text-xs text-slate-500">
                            {T(`age_${m.ageGroup}` as TextKey)}
                            {m.insideAt ? ` · ${T("stateInside")} ${clock(m.insideAt)}` : ""}
                          </p>
                        </div>
                        {m.insideAt ? (
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 ring-inset" aria-hidden="true">
                            <CheckIcon className="size-4" />
                          </span>
                        ) : (
                          <ChevronRightIcon className="size-5 shrink-0 text-slate-400" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </ScreenFrame>
  );
}

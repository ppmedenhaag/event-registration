import { Field, Label, Textarea } from "@headlessui/react";
import {
  CheckCircleIcon,
  PencilSquareIcon,
  PlusIcon,
  PrinterIcon,
  StarIcon,
  TrashIcon,
  UserGroupIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { Link, useFetcher } from "react-router";

import type { Route } from "./+types/guests";
import { ActionButton, EmptyState, Notice, PageHeader, Panel, Stat, StatGroup } from "~/components/admin";
import { TextField, inputClass } from "~/components/forms";
import { Spinner, buttonClass } from "~/components/ui";
import { adminEmailContext } from "~/lib/admin-context";
import { getEventBySlug } from "~/lib/db.server";
import { getAppEnv } from "~/lib/env.server";
import { AGE_GROUP_LABEL, formatTime } from "~/lib/format";
import { GUEST_MAX_PER_GROUP, formatGuestLines, type GuestGroup } from "~/lib/guests";
import { addGuestGroup, deleteGuestGroup, listGuestGroups, updateGuestGroup } from "~/lib/guests.server";

export function meta() {
  return [{ title: "Tamu undangan – PPME Den Haag" }, { name: "robots", content: "noindex" }];
}

async function currentEvent() {
  const env = getAppEnv();
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw new Response("Acara tidak ditemukan.", { status: 404 });
  return { env, event };
}

export async function loader() {
  const { env, event } = await currentEvent();
  const groups = await listGuestGroups(env.DB, event.id);
  return { groups };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env, event } = await currentEvent();
  const actor = context.get(adminEmailContext);
  const form = await request.formData();
  const text = (k: string) => String(form.get(k) ?? "");
  switch (text("intent")) {
    case "add-guest-group":
      return addGuestGroup(env.DB, event, actor, { org: text("org"), names: text("names") });
    case "update-guest-group":
      return updateGuestGroup(env.DB, event, actor, { registrationId: text("registrationId"), org: text("org"), names: text("names") });
    case "delete-guest-group":
      return deleteGuestGroup(env.DB, event, actor, text("registrationId"));
    default:
      return { ok: false, message: "Aksi tidak dikenal." };
  }
}

const NAMES_HINT = `Satu nama per baris, maksimal ${GUEST_MAX_PER_GROUP} orang per kelompok (bagi kelompok yang lebih besar menjadi "#1" dan "#2"). Usia standar dewasa; tulis "(remaja)", "(anak)" atau "(balita)" di belakang nama bila perlu.`;

function NamesField({ defaultValue, rows = 6 }: { defaultValue?: string; rows?: number }) {
  return (
    <Field>
      <Label className="mb-1.5 block text-sm font-medium text-slate-700">Nama tamu</Label>
      <Textarea name="names" required rows={rows} defaultValue={defaultValue} className={`${inputClass} font-normal leading-relaxed`} />
      <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{NAMES_HINT}</p>
    </Field>
  );
}

function AddGroupForm() {
  const fetcher = useFetcher<{ ok: boolean; message: string }>();
  const [formKey, setFormKey] = useState(0);
  const busy = fetcher.state !== "idle";
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) setFormKey((k) => k + 1);
  }, [fetcher.state, fetcher.data]);
  return (
    <fetcher.Form key={formKey} method="post" className="space-y-4">
      <input type="hidden" name="intent" value="add-guest-group" />
      <TextField label="Organisasi / kelompok" name="org" required maxLength={80} placeholder="mis. Nama Organisasi #1" />
      <NamesField />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={buttonClass("primary", "md")}>
          {busy ? <Spinner /> : <PlusIcon className="size-4" aria-hidden="true" />}
          Tambah kelompok
        </button>
      </div>
      <Notice result={fetcher.data} />
    </fetcher.Form>
  );
}

function GroupPanel({ group }: { group: GuestGroup }) {
  const fetcher = useFetcher<{ ok: boolean; message: string }>();
  const [editing, setEditing] = useState(false);
  const busy = fetcher.state !== "idle";
  const inside = group.members.filter((m) => m.checked_in_at).length;
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) setEditing(false);
  }, [fetcher.state, fetcher.data]);

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          {group.org}
          <span className="text-xs font-normal text-slate-500 tabular-nums">
            {group.members.length} orang · {inside} sudah masuk
          </span>
        </span>
      }
      actions={
        <span className="flex items-center gap-2 print:hidden">
          <button type="button" onClick={() => setEditing((v) => !v)} className={buttonClass("secondary", "sm")}>
            <PencilSquareIcon className="size-4" aria-hidden="true" />
            {editing ? "Batal" : "Ubah"}
          </button>
          <ActionButton
            intent="delete-guest-group"
            registrationId={group.id}
            label="Hapus kelompok"
            icon={TrashIcon}
            iconOnly
            disabled={inside > 0}
            confirm={{
              title: "Hapus kelompok tamu undangan",
              description: (
                <>
                  Hapus <strong>{group.org}</strong> ({group.members.length} orang) dari daftar tamu undangan? Tindakan ini tidak dapat
                  dibatalkan (dicatat di audit log).
                </>
              ),
              confirmLabel: "Ya, hapus",
              tone: "danger",
              icon: TrashIcon,
            }}
          />
        </span>
      }
      flush={!editing}
    >
      {editing ? (
        <fetcher.Form method="post" className="space-y-4">
          <input type="hidden" name="intent" value="update-guest-group" />
          <input type="hidden" name="registrationId" value={group.id} />
          <TextField label="Organisasi / kelompok" name="org" required maxLength={80} defaultValue={group.org} />
          <NamesField defaultValue={formatGuestLines(group.members)} rows={Math.max(4, group.members.length + 1)} />
          <p className="text-xs text-slate-500">Nama yang sudah check-in tidak dapat dihapus. Ejaan yang diubah dihitung sebagai nama baru.</p>
          <button type="submit" disabled={busy} className={buttonClass("primary", "md")}>
            {busy ? <Spinner /> : <CheckCircleIcon className="size-4" aria-hidden="true" />}
            Simpan
          </button>
          <Notice result={fetcher.data} />
        </fetcher.Form>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {group.members.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-5">
                <span className="min-w-0">
                  <span className="font-medium text-slate-900">{m.full_name}</span>
                  {m.age_group !== "dewasa" ? <span className="ml-2 text-xs text-slate-500">{AGE_GROUP_LABEL[m.age_group] ?? m.age_group}</span> : null}
                </span>
                {m.checked_in_at ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircleIcon className="size-4" aria-hidden="true" />
                    Masuk {formatTime(m.checked_in_at)}
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-slate-400">
                    <span className="print:hidden">Belum masuk</span>
                    <span className="hidden size-4 border border-slate-400 print:inline-block" aria-hidden="true" />
                  </span>
                )}
              </li>
            ))}
          </ul>
          {fetcher.data && !fetcher.data.ok ? <Notice result={fetcher.data} className="m-4" /> : null}
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500 sm:px-5 print:hidden">
            Check-in manual per orang:{" "}
            <Link to={`/admin/registrations/${group.id}`} className="font-medium text-brand hover:underline">
              halaman detail
            </Link>
            .
          </p>
        </>
      )}
    </Panel>
  );
}

export default function AdminGuests({ loaderData }: Route.ComponentProps) {
  const { groups } = loaderData;
  const people = groups.reduce((n, g) => n + g.members.length, 0);
  const inside = groups.reduce((n, g) => n + g.members.filter((m) => m.checked_in_at).length, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Undangan"
        title="Tamu undangan"
        description={
          <>
            Tamu undangan tidak mendaftar lewat formulir: tanpa email, tanpa QR Code, di luar kuota. Petugas check-in mencari nama
            mereka di aplikasi scanner (menu &quot;Tamu undangan&quot;).
          </>
        }
        actions={
          <button type="button" onClick={() => window.print()} className={buttonClass("secondary", "md", "print:hidden")}>
            <PrinterIcon className="size-4" aria-hidden="true" />
            Cetak daftar
          </button>
        }
      />

      <div className="space-y-6">
        <div className="print:hidden">
          <StatGroup>
            <Stat label="Kelompok" value={groups.length} icon={UserGroupIcon} />
            <Stat label="Tamu undangan" value={people} icon={StarIcon} />
            <Stat label="Sudah masuk" value={inside} icon={CheckCircleIcon} />
            <Stat label="Belum masuk" value={people - inside} icon={UsersIcon} />
          </StatGroup>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          <div className="space-y-4">
            {groups.length === 0 ? (
              <Panel>
                <EmptyState icon={StarIcon}>Belum ada tamu undangan.</EmptyState>
              </Panel>
            ) : (
              groups.map((g) => <GroupPanel key={g.id} group={g} />)
            )}
          </div>
          <div className="print:hidden">
            <Panel title="Tambah kelompok" icon={PlusIcon}>
              <AddGroupForm />
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}

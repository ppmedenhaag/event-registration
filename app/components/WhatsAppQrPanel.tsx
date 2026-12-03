import { useEffect, useState } from "react";
import {
  ArrowDownTrayIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  ExclamationTriangleIcon,
  QrCodeIcon,
  ShareIcon,
} from "@heroicons/react/24/outline";

import { Panel } from "~/components/admin";
import { Callout, buttonClass } from "~/components/ui";
import { AGE_GROUP_SHORT } from "~/lib/format";
import { qrFileName } from "~/lib/whatsapp-share";

export interface QrPanelTicket {
  id: string;
  position: number;
  full_name: string;
  age_group: string;
  /** Wristband colour (computed on the server), null for balita. */
  band: { name: string; color: string } | null;
}

/**
 * "QR untuk WhatsApp": the QR image of every valid ticket, so panitia can send it by WhatsApp when the email cannot reach
 * the registrant. Images load only after "Tampilkan QR" (each image is audited on the server). On a phone,
 * "Bagikan ke WhatsApp" hands all images + the message to the share sheet; on a computer, copy/download + WhatsApp Web.
 */
export function WhatsAppQrPanel({
  registrationId,
  tickets,
  message,
  waHref,
  whatsapp,
  emailProblem,
  problemText,
  problemTone = "danger",
}: {
  registrationId: string;
  tickets: QrPanelTicket[];
  message: string;
  waHref: string | null;
  whatsapp: string | null;
  emailProblem: boolean;
  problemText: string | null;
  /** danger = certainly not received (bounce, failed); warning = maybe not (delayed, no report). */
  problemTone?: "danger" | "warning";
}) {
  const [open, setOpen] = useState(false);
  const [canShareFiles, setCanShareFiles] = useState(false);
  const [canCopyImage, setCanCopyImage] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const src = (id: string, download = false) => `/admin/registrations/${registrationId}/qr/${id}${download ? "?download=1" : ""}`;

  // Feature detection after hydration only (SSR and the first client render must match).
  useEffect(() => {
    try {
      const probe = new File([new Uint8Array(1)], "probe.png", { type: "image/png" });
      setCanShareFiles(typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] }));
    } catch {
      setCanShareFiles(false);
    }
    setCanCopyImage(typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function");
  }, []);

  const flash = (text: string) => {
    setFeedback(text);
    window.setTimeout(() => setFeedback((f) => (f === text ? null : f)), 2500);
  };

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      flash("Pesan disalin.");
    } catch {
      flash("Gagal menyalin. Pilih teksnya lalu salin manual.");
    }
  }

  async function copyImage(t: QrPanelTicket) {
    try {
      // Promise form: Safari only allows clipboard writes started inside the click.
      const blob = fetch(src(t.id)).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.blob();
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      flash(`QR ${t.position} disalin. Tempel (Ctrl+V) di chat WhatsApp.`);
    } catch {
      flash("Gagal menyalin gambar. Gunakan Unduh.");
    }
  }

  async function shareAll() {
    setBusy(true);
    try {
      const files = await Promise.all(
        tickets.map(async (t) => {
          const r = await fetch(src(t.id));
          if (!r.ok) throw new Error(String(r.status));
          return new File([await r.blob()], qrFileName(t), { type: "image/png" });
        }),
      );
      await navigator.share({ files, text: message });
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") flash("Gagal membagikan. Unduh gambar satu per satu.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="QR untuk WhatsApp" icon={ChatBubbleLeftRightIcon}>
      <div className="space-y-4 text-sm">
        {emailProblem ? (
          <Callout tone={problemTone} icon={ExclamationTriangleIcon} title={problemTone === "danger" ? "Email ke pendaftar ini bermasalah" : "Email ke pendaftar ini mungkin belum sampai"}>
            {problemText ? <p className="break-words">{problemText}</p> : null}
            <p className="mt-1">Kirim kode QR langsung lewat WhatsApp{whatsapp ? ` ke ${whatsapp}` : ""}.</p>
          </Callout>
        ) : (
          <p className="text-slate-600">
            Untuk pendaftar yang tidak menerima email: tampilkan kode QR, lalu kirim lewat WhatsApp
            {whatsapp ? ` ke ${whatsapp}` : ""}.
          </p>
        )}

        {!open ? (
          <button type="button" onClick={() => setOpen(true)} className={buttonClass(emailProblem ? "primary" : "secondary", "md")}>
            <QrCodeIcon className="size-5" aria-hidden="true" />
            Tampilkan QR ({tickets.length})
          </button>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {canShareFiles ? (
                <button type="button" onClick={shareAll} disabled={busy} className={buttonClass("primary", "md")}>
                  <ShareIcon className="size-5" aria-hidden="true" />
                  {busy ? "Menyiapkan…" : "Bagikan ke WhatsApp"}
                </button>
              ) : null}
              {waHref ? (
                <a href={waHref} target="_blank" rel="noopener noreferrer" className={buttonClass(canShareFiles ? "secondary" : "primary", "md")}>
                  <ChatBubbleLeftRightIcon className="size-5" aria-hidden="true" />
                  Buka chat + pesan
                </a>
              ) : null}
              <button type="button" onClick={copyMessage} className={buttonClass("secondary", "md")}>
                <ClipboardDocumentIcon className="size-5" aria-hidden="true" />
                Salin pesan
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {canShareFiles
                ? "Di HP: \"Bagikan ke WhatsApp\" mengirim semua gambar QR beserta pesannya; pilih kontak pendaftar."
                : "Di komputer: \"Buka chat + pesan\" membuka WhatsApp dengan pesan terisi; lalu salin/unduh tiap gambar QR dan tempel di chat yang sama."}
              {!waHref && whatsapp ? " Nomor tanpa kode negara: cari kontaknya manual di WhatsApp." : ""}
            </p>
            {feedback ? (
              <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckIcon className="size-4" aria-hidden="true" />
                {feedback}
              </p>
            ) : null}

            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {tickets.map((t) => {
                const band = t.band;
                return (
                  <li key={t.id} className="flex flex-col items-center rounded-md border border-slate-200 bg-white p-2.5 text-center">
                    <img
                      src={src(t.id)}
                      alt={`Kode QR peserta ${t.position}`}
                      width={180}
                      height={180}
                      className="size-auto w-full max-w-[180px] [image-rendering:pixelated]"
                    />
                    <div className="mt-2 w-full truncate font-medium text-slate-900" title={t.full_name}>
                      {t.position}. {t.full_name}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      {band ? <span className="inline-block size-2.5 rounded-full" style={{ backgroundColor: band.color }} aria-hidden="true" /> : null}
                      {AGE_GROUP_SHORT[t.age_group] ?? t.age_group}
                      {band ? ` · gelang ${band.name}` : ""}
                    </div>
                    <div className="mt-2 flex flex-wrap justify-center gap-1">
                      {canCopyImage ? (
                        <button type="button" onClick={() => copyImage(t)} className={buttonClass("ghost", "sm")}>
                          <ClipboardDocumentIcon className="size-4" aria-hidden="true" />
                          Salin
                        </button>
                      ) : null}
                      <a href={src(t.id, true)} download={qrFileName(t)} className={buttonClass("ghost", "sm")}>
                        <ArrowDownTrayIcon className="size-4" aria-hidden="true" />
                        Unduh
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>

            <details className="text-xs">
              <summary className="cursor-pointer text-slate-500 hover:text-slate-700">Lihat pesan WhatsApp</summary>
              <pre className="mt-2 whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3 font-sans text-[13px] leading-relaxed text-slate-700">
                {message}
              </pre>
            </details>
          </>
        )}
      </div>
    </Panel>
  );
}

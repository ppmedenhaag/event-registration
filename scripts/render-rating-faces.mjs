// Renders the PNG copies of the feedback faces and thumbs for the invitation email (email clients do not show SVG).
// Output: public/email/rating-1.png .. rating-5.png (96x96, shown at 48x48) and thumb-down.png / thumb-up.png
// (36x36, shown at 18x18). The face shapes come from app/lib/rating-faces.ts, the same source as the web form.
// Run after changing a face:  node scripts/render-rating-faces.mjs
// Uses sharp, which is already installed with wrangler/miniflare (deliberately NOT added to package.json).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

import { ratingFaceSvg } from "../app/lib/rating-faces.ts";

// Heroicons 24/outline hand-thumb-up / hand-thumb-down (MIT), as used by the web form.
const THUMB_UP =
  "M6.633 10.25c.806 0 1.533-.446 2.031-1.08a9.041 9.041 0 0 1 2.861-2.4c.723-.384 1.35-.956 1.653-1.715a4.498 4.498 0 0 0 .322-1.672V2.75a.75.75 0 0 1 .75-.75 2.25 2.25 0 0 1 2.25 2.25c0 1.152-.26 2.243-.723 3.218-.266.558.107 1.282.725 1.282m0 0h3.126c1.026 0 1.945.694 2.054 1.715.045.422.068.85.068 1.285a11.95 11.95 0 0 1-2.649 7.521c-.388.482-.987.729-1.605.729H13.48c-.483 0-.964-.078-1.423-.23l-3.114-1.04a4.501 4.501 0 0 0-1.423-.23H5.904m10.598-9.75H14.25M5.904 18.5c.083.205.173.405.27.602.197.4-.078.898-.523.898h-.908c-.889 0-1.713-.518-1.972-1.368a12 12 0 0 1-.521-3.507c0-1.553.295-3.036.831-4.398C3.387 9.953 4.167 9.5 5 9.5h1.053c.472 0 .745.556.5.96a8.958 8.958 0 0 0-1.302 4.665c0 1.194.232 2.333.654 3.375Z";
const THUMB_DOWN =
  "M7.498 15.25H4.372c-1.026 0-1.945-.694-2.054-1.715a12.137 12.137 0 0 1-.068-1.285c0-2.848.992-5.464 2.649-7.521C5.287 4.247 5.886 4 6.504 4h4.016a4.5 4.5 0 0 1 1.423.23l3.114 1.04a4.5 4.5 0 0 0 1.423.23h1.294M7.498 15.25c.618 0 .991.724.725 1.282A7.471 7.471 0 0 0 7.5 19.75 2.25 2.25 0 0 0 9.75 22a.75.75 0 0 0 .75-.75v-.633c0-.573.11-1.14.322-1.672.304-.76.93-1.33 1.653-1.715a9.04 9.04 0 0 0 2.86-2.4c.498-.634 1.226-1.08 2.032-1.08h.384m-10.253 1.5H9.7m8.075-9.75c.01.05.027.1.05.148.593 1.2.925 2.55.925 3.977 0 1.487-.36 2.89-.999 4.125m.023-8.25c-.076-.365.183-.75.575-.75h.908c.889 0 1.713.518 1.972 1.368.339 1.11.521 2.287.521 3.507 0 1.553-.295 3.036-.831 4.398-.306.774-1.086 1.227-1.918 1.227h-1.053c-.472 0-.745-.556-.5-.96a8.95 8.95 0 0 0 .303-.54";
const thumbSvg = (d, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const out = join(process.cwd(), "public", "email");
mkdirSync(out, { recursive: true });
const write = (name, svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(join(out, name));

for (let rating = 1; rating <= 5; rating++) await write(`rating-${rating}.png`, ratingFaceSvg(rating, 96));
await write("thumb-down.png", thumbSvg(THUMB_DOWN, "#64748B"));
await write("thumb-up.png", thumbSvg(THUMB_UP, "#034EA2"));
console.log("Wrote rating-1..5.png, thumb-down.png, thumb-up.png to public/email/");

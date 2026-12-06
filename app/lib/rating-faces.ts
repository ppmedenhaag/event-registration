// The five feedback faces (1 = Sangat kurang .. 5 = Sangat baik), drawn once on a 48x48 grid. Used by the form
// (RatingFace.tsx, styled with Tailwind), the admin result bars and scripts/render-rating-faces.mjs, which renders the PNG
// copies for the invitation email (public/email/rating-N.png; email clients do not show SVG).
// Plain data + string helpers only (no TS-only syntax beyond erasable types), so Node can import it directly.

export interface FaceShape {
  /** Stroked lines (eyebrows, closed eyes, mouth). */
  strokes: string[];
  /** Filled open-eye ellipses: [cx, cy]. */
  eyes: [number, number][];
  /** Open mouth: stroked AND filled with the "mouth" colour (face 5 only). */
  openMouth?: string;
}

const OPEN_EYES: [number, number][] = [
  [17.5, 20.5],
  [30.5, 20.5],
];

export const RATING_FACES: FaceShape[] = [
  // 1 Sangat kurang: worried brows (inner ends raised), deep frown.
  { strokes: ["M13.5 15.6 Q16.8 15.2 20 12.9", "M34.5 15.6 Q31.2 15.2 28 12.9", "M16.5 34.5 Q24 27.5 31.5 34.5"], eyes: OPEN_EYES },
  // 2 Kurang: slight frown.
  { strokes: ["M17 32.6 Q24 29 31 32.6"], eyes: OPEN_EYES },
  // 3 Cukup: straight mouth.
  { strokes: ["M17.5 31 H30.5"], eyes: OPEN_EYES },
  // 4 Baik: smile.
  { strokes: ["M16.5 29.6 Q24 35.6 31.5 29.6"], eyes: OPEN_EYES },
  // 5 Sangat baik: closed smiling eyes, open smile.
  {
    strokes: ["M14.2 21.4 Q17.5 17.2 20.8 21.4", "M27.2 21.4 Q30.5 17.2 33.8 21.4"],
    eyes: [],
    openMouth: "M15 27.6 H33 Q32.4 36.8 24 36.8 Q15.6 36.8 15 27.6 Z",
  },
];

export const FACE_STROKE = 2.4;
export const FACE_CIRCLE = { cx: 24, cy: 24, r: 20 };

export interface FaceColors {
  ring: string;
  fill: string;
  feature: string;
  mouth: string;
}

/** Soft-blue duotone (style A2), the unselected look. */
export const FACE_COLORS: FaceColors = { ring: "#034EA2", fill: "#E6EEFA", feature: "#023771", mouth: "#FFFFFF" };

/** Standalone SVG markup for one face (rating 1..5), e.g. for the PNG renderer. */
export function ratingFaceSvg(rating: number, size: number, colors: FaceColors = FACE_COLORS): string {
  const face = RATING_FACES[rating - 1];
  const stroke = `fill="none" stroke="${colors.feature}" stroke-width="${FACE_STROKE}" stroke-linecap="round" stroke-linejoin="round"`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">` +
    `<circle cx="${FACE_CIRCLE.cx}" cy="${FACE_CIRCLE.cy}" r="${FACE_CIRCLE.r}" fill="${colors.fill}" stroke="${colors.ring}" stroke-width="${FACE_STROKE}"/>` +
    face.eyes.map(([cx, cy]) => `<ellipse cx="${cx}" cy="${cy}" rx="2" ry="2.6" fill="${colors.feature}"/>`).join("") +
    face.strokes.map((d) => `<path d="${d}" ${stroke}/>`).join("") +
    (face.openMouth
      ? `<path d="${face.openMouth}" fill="${colors.mouth}" stroke="${colors.feature}" stroke-width="${FACE_STROKE}" stroke-linejoin="round"/>`
      : "") +
    `</svg>`
  );
}

import { FACE_CIRCLE, FACE_STROKE, RATING_FACES } from "~/lib/rating-faces";

/**
 * One feedback face (rating 1..5) in the soft-blue duotone. Inside a Headless UI `Radio` (class `group`) the selected
 * state turns it solid brand blue with white features and a small pop; outside a radio it simply stays unselected.
 */
export function RatingFace({ rating, className = "size-11" }: { rating: number; className?: string }) {
  const face = RATING_FACES[rating - 1];
  if (!face) return null;
  const line = "fill-none stroke-brand-dark transition-colors group-data-checked:stroke-white";
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      className={`shrink-0 transition-transform duration-200 ease-out group-hover:scale-105 group-data-checked:scale-110 ${className}`}
    >
      <circle
        {...FACE_CIRCLE}
        strokeWidth={FACE_STROKE}
        className="fill-[#E6EEFA] stroke-brand transition-colors group-data-checked:fill-brand"
      />
      {face.eyes.map(([cx, cy]) => (
        <ellipse
          key={`${cx}-${cy}`}
          cx={cx}
          cy={cy}
          rx={2}
          ry={2.6}
          className="fill-brand-dark transition-colors group-data-checked:fill-white"
        />
      ))}
      {face.strokes.map((d) => (
        <path key={d} d={d} strokeWidth={FACE_STROKE} strokeLinecap="round" strokeLinejoin="round" className={line} />
      ))}
      {face.openMouth ? (
        <path
          d={face.openMouth}
          strokeWidth={FACE_STROKE}
          strokeLinejoin="round"
          className="fill-white stroke-brand-dark transition-colors group-data-checked:stroke-white"
        />
      ) : null}
    </svg>
  );
}

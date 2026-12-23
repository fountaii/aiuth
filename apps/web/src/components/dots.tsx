const COLUMNS = 9;
const ROWS = 5;

/** The dots of the logo and of the sign-in bridge, arranged in a different way for each post. */
export function Dots({ seed }: { seed: string }) {
  let state = [...seed].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) >>> 0, 7);
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const slope = random() * 2 - 1;
  const start = random() * 2 + (slope < 0 ? 3 : 0);
  return (
    <svg viewBox={`0 0 ${COLUMNS * 12} ${ROWS * 12}`} className="dots" aria-hidden="true">
      {Array.from({ length: COLUMNS * ROWS }, (_, index) => {
        const x = Math.floor(index / ROWS);
        const y = index % ROWS;
        const on = Math.abs(y - (start + (slope * x) / 2.2)) < 1.1 || random() > 0.88;
        return <circle key={index} cx={x * 12 + 6} cy={y * 12 + 6} r={on ? 4 : 2.4} className={on ? "is-on" : ""} />;
      })}
    </svg>
  );
}

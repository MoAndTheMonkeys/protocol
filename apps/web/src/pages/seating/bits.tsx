import { useEffect, useState } from "react";
import { t } from "../../strings.ts";
import { fmtTime } from "../../lib/format.ts";
import "../../styles-seating.css";

export const NEUTRAL_DOT = "#8A8F98";
const initialOf = (name: string) => (name.trim().match(/\p{L}/u)?.[0] ?? "?").toUpperCase();
export const fullName = (g: { honorific: string | null; name: string }) => [g.honorific, g.name].filter(Boolean).join(" ");

export function Avatar({
  name,
  color,
  photoUrl,
  size = 32,
}: {
  name: string;
  color?: string | null;
  photoUrl?: string | null;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [photoUrl]);
  if (photoUrl && !broken)
    return <img className="sx-av" src={photoUrl} alt="" width={size} height={size} onError={() => setBroken(true)} />;
  return (
    <span
      className="sx-av ini"
      style={{ "--c": color ?? NEUTRAL_DOT, width: size, height: size, fontSize: Math.round(size * 0.45) } as React.CSSProperties}
      aria-hidden="true"
    >
      {initialOf(name)}
    </span>
  );
}

export function CatDot({ color }: { color?: string | null }) {
  return <i className="sx-dot" style={{ "--c": color ?? NEUTRAL_DOT } as React.CSSProperties} aria-hidden="true" />;
}

export function useWide(min = 980) {
  const q = `(min-width: ${min}px)`;
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [q]);
  return wide;
}

export const liveFailed = (q: { isError: boolean; fetchStatus: string }) => q.isError || q.fetchStatus === "paused";

export function LiveLine({ at, failed }: { at?: number; failed?: boolean }) {
  return (
    <span className={`sx-live${failed ? " off" : ""}`}>
      <i aria-hidden="true" />
      {failed ? t.offline : at ? t.seatLiveAt(fmtTime(at)) : t.seatLive}
    </span>
  );
}

export function Pick<V extends string | number>({
  label,
  value,
  options,
  disabled,
  onPick,
}: {
  label: string;
  value: V;
  options: readonly (readonly [V, string])[];
  disabled?: boolean;
  onPick: (v: V) => void;
}) {
  return (
    <label className="chip">
      <select
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onPick(options.find(([v]) => String(v) === e.target.value)![0])}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

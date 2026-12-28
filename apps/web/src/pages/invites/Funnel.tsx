export type FunnelRow<K extends string> = { key: K; n: number; label: string; tone?: "ok" | "warn" | "err" };

export function Funnel<K extends string>({
  rows,
  of,
  label,
  chosen,
  onChoose,
}: {
  rows: FunnelRow<K>[];
  of: number;
  label: string;
  chosen: string | null;
  onChoose: (k: K) => void;
}) {
  const share = (n: number) => (of ? Math.round((n / of) * 100) : 0);
  return (
    <div className="funnel" role="group" aria-label={label}>
      {rows.map(({ key, n, label: name, tone = "" }) => (
        <button
          key={key}
          type="button"
          className={tone}
          aria-pressed={chosen === key}
          disabled={n === 0 && chosen !== key}
          onClick={() => onChoose(key)}
        >
          <span>{name}</span>
          <i>
            <i style={{ inlineSize: `${share(n)}%` }} />
          </i>
          <b>{n}</b>
          <small>{share(n)}%</small>
        </button>
      ))}
    </div>
  );
}

import { latinDigits } from "@protocol/domain";
import { t } from "../../strings.ts";
import { Icon } from "../../ui.tsx";

const MOST_SEATS = 500;

export function SeatStepper({ value, onChange, typed = false }: { value: number; onChange: (seats: number) => void; typed?: boolean }) {
  const set = (seats: number) => onChange(Math.min(MOST_SEATS, Math.max(1, seats)));
  return (
    <div className="seats">
      <div className="lbl">{t.seats}</div>
      <div className="stepper" role="group" aria-label={t.seats}>
        <button type="button" aria-label={t.seatsDown} onClick={() => set(value - 1)}>
          <Icon name="minus" />
        </button>
        {typed ? (
          <input
            inputMode="numeric"
            value={value}
            aria-label={t.seats}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => set(parseInt(latinDigits(e.target.value), 10) || 1)}
          />
        ) : (
          <output aria-live="polite">{value}</output>
        )}
        <button type="button" aria-label={t.seatsUp} onClick={() => set(value + 1)}>
          <Icon name="plus" />
        </button>
      </div>
    </div>
  );
}

export function StarPick({ value, onChange }: { value: number; onChange: (stars: number) => void }) {
  return (
    <div className="seats">
      <div className="lbl">{t.stars}</div>
      <div className="starpick" role="group" aria-label={t.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={t.starN(n)} aria-pressed={value >= n} onClick={() => onChange(value === n ? 0 : n)}>
            ★
          </button>
        ))}
      </div>
    </div>
  );
}

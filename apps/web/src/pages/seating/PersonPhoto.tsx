import { useRef, useState, type InputHTMLAttributes } from "react";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, Sheet, type IconName } from "../../ui.tsx";
import { Avatar } from "./bits.tsx";
import "../../styles-photo.css";

const CROP_VIEW_CSS_PX = 280;
const SAVED_PHOTO_PX = 512;

export function PersonPhoto({
  personId,
  name,
  photoUrl,
  canManage,
  onChanged,
}: {
  personId: string;
  name: string;
  photoUrl: string | null;
  canManage: boolean;
  onChanged: (msg: string) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const act = useAction((e) => (t.pictureErr as Record<string, string>)[(e as { code?: string }).code ?? ""] ?? t.errorGeneric);
  const pick = (file: File | undefined) => {
    act.clear();
    if (!file) return;
    if (!/^image\//.test(file.type)) return void act.run(() => Promise.reject(new ApiError(415, "picture_type", {})));
    const r = new FileReader();
    r.onload = () => setSrc(String(r.result));
    r.readAsDataURL(file);
  };
  const change = (path: { method: "PUT" | "DELETE"; body?: Blob }, said: string) =>
    act.run(async () => {
      await api(`/api/people/${personId}/photo`, path);
      setSrc(null);
      setOpen(false);
      onChanged(said);
    });
  const source = (icon: IconName, label: string, more: InputHTMLAttributes<HTMLInputElement>) => (
    <label className="btn">
      <Icon name={icon} />
      {label}
      <input
        type="file"
        className="sx-hidden"
        disabled={act.busy}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
        {...more}
      />
    </label>
  );
  const picture = <Avatar name={name} photoUrl={photoUrl} size={72} />;
  return (
    <div className="sx-photo">
      {canManage ? (
        <button type="button" className="sx-photo-open" aria-label={t.photoLabel} onClick={() => setOpen(true)}>
          {picture}
          <span aria-hidden="true">{photoUrl ? t.photoChange : t.photoAdd}</span>
        </button>
      ) : (
        picture
      )}
      {open && !src && (
        <Sheet title={t.photoLabel} onClose={() => !act.busy && setOpen(false)}>
          <p className="sub">{t.photoNote}</p>
          <div className="sx-photobtns">
            {source("clip", t.photoCamera, { accept: "image/*", capture: "user" })}
            {source("upload", t.photoFile, { accept: "image/jpeg,image/png,image/webp", "data-testid": "photo-file" } as object)}
            {photoUrl && (
              <button className="btn danger" disabled={act.busy} onClick={() => void change({ method: "DELETE" }, t.photoRemoved)}>
                <Icon name="trash" size={18} />
                {t.photoRemove}
              </button>
            )}
          </div>
          {act.error && <Notice tone="err">{act.error}</Notice>}
        </Sheet>
      )}
      {src && (
        <Cropper
          src={src}
          busy={act.busy}
          error={act.error}
          onCancel={() => setSrc(null)}
          onSave={(body) => void change({ method: "PUT", body }, t.photoSaved)}
        />
      )}
    </div>
  );
}

function Cropper({
  src,
  busy,
  error,
  onCancel,
  onSave,
}: {
  src: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (b: Blob) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const s0 = nat ? CROP_VIEW_CSS_PX / Math.min(nat.w, nat.h) : 1;
  const dw = nat ? nat.w * s0 * zoom : CROP_VIEW_CSS_PX;
  const dh = nat ? nat.h * s0 * zoom : CROP_VIEW_CSS_PX;
  const clamp = (o: { x: number; y: number }, w = dw, h = dh) => ({
    x: Math.min(0, Math.max(CROP_VIEW_CSS_PX - w, o.x)),
    y: Math.min(0, Math.max(CROP_VIEW_CSS_PX - h, o.y)),
  });

  const save = () => {
    if (!nat || !img.current) return;
    const c = document.createElement("canvas");
    c.width = SAVED_PHOTO_PX;
    c.height = SAVED_PHOTO_PX;
    const k = s0 * zoom;
    c.getContext("2d")!.drawImage(
      img.current,
      -off.x / k,
      -off.y / k,
      CROP_VIEW_CSS_PX / k,
      CROP_VIEW_CSS_PX / k,
      0,
      0,
      SAVED_PHOTO_PX,
      SAVED_PHOTO_PX,
    );
    c.toBlob((b) => b && onSave(b), "image/jpeg", 0.88);
  };

  return (
    <Sheet title={t.photoCrop} onClose={onCancel}>
      <p className="sub">{t.photoCropHint}</p>
      <div
        className="sx-crop"
        dir="ltr"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          setOff(clamp({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <img
          ref={img}
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget;
            const n = { w: el.naturalWidth, h: el.naturalHeight };
            setNat(n);
            const sc = CROP_VIEW_CSS_PX / Math.min(n.w, n.h);
            setOff({ x: (CROP_VIEW_CSS_PX - n.w * sc) / 2, y: (CROP_VIEW_CSS_PX - n.h * sc) / 2 });
          }}
          style={{ width: dw, height: dh, transform: `translate(${off.x}px, ${off.y}px)` }}
        />
        <div className="sx-cropring" aria-hidden="true" />
      </div>
      <label className="field">
        <span>{t.photoZoom}</span>
        <input
          type="range"
          min={1}
          max={3}
          step={0.05}
          value={zoom}
          onChange={(e) => {
            const z = Number(e.target.value);
            const k = z / zoom;
            const c = CROP_VIEW_CSS_PX / 2;
            setOff(
              clamp(
                { x: c - (c - off.x) * k, y: c - (c - off.y) * k },
                nat ? nat.w * s0 * z : CROP_VIEW_CSS_PX,
                nat ? nat.h * s0 * z : CROP_VIEW_CSS_PX,
              ),
            );
            setZoom(z);
          }}
        />
      </label>
      {error && <Notice tone="err">{error}</Notice>}
      <div className="row-actions">
        <button className="btn primary" disabled={!nat || busy} onClick={save}>
          {busy ? <span className="spinner small" /> : t.photoSave}
        </button>
        <button className="btn" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </Sheet>
  );
}

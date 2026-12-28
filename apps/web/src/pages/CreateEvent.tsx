import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  can,
  DETAIL_CATALOGUE,
  nextColor,
  proposeSetup,
  sameName,
  type DetailKind,
  type EventKindData,
  type ProposedCategory,
  type ProposedDetail,
} from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { useLibrary, useMe } from "../lib/data.ts";
import { pick, typeName } from "../lib/i18n.ts";
import { detailLabel } from "../details.tsx";
import { navigate, useTitle } from "../lib/router.ts";
import { Notice, PageHead, useAction } from "../kit.tsx";
import { Icon, PageError, PageLoading } from "../ui.tsx";

export function CreateEvent() {
  useTitle(t.createEventTitle);
  const qc = useQueryClient();
  const me = useMe();
  const isAdmin = can(me.data?.role, "library.manage");
  const lib = useLibrary();
  const kinds = useMemo(() => (lib.data?.kinds ?? []).filter((k) => !k.archived), [lib.data]);
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [venue, setVenue] = useState("");
  const [kindId, setKindId] = useState<string | null>(null);
  const [sessions, setSessions] = useState("");
  const [cats, setCats] = useState<ProposedCategory[]>([]);
  const [catName, setCatName] = useState("");
  const [proposed, setProposed] = useState<ProposedDetail[]>([]);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [started, setStarted] = useState(false);
  const [catTaken, setCatTaken] = useState(false);
  const act = useAction((e) => (e instanceof ApiError && e.code === "name_required" ? t.nameRequired : t.errorGeneric));

  const library = lib.data;
  const pickKind = useCallback(
    (k: EventKindData | null) => {
      if (!library) return;
      const p = proposeSetup(k ? [k] : [], { categories: library.categories.filter((c) => !c.archived), details: library.details });
      setKindId(k?.id ?? null);
      setSessions(p.sessions.join("\n"));
      setCats(p.categories);
      const usable = p.details.filter((d) => d.id || isAdmin);
      setProposed(usable);
      setOn(Object.fromEntries(usable.map((d) => [detailKey(d), true])));
    },
    [library, isAdmin],
  );
  useEffect(() => {
    if (started || !library) return;
    setStarted(true);
    pickKind(kinds[0] ?? null);
  }, [library, started, kinds, pickKind]);

  const ownOthers = (lib.data?.details ?? []).filter((d) => !d.archived && !proposed.some((p) => p.id === d.id));
  const orgKeys = new Set((lib.data?.details ?? []).map((d) => d.key));
  const catalogue = isAdmin ? DETAIL_CATALOGUE.filter((d) => !orgKeys.has(d.key) && !proposed.some((p) => p.key === d.key)) : [];
  const libNames = (lib.data?.categories ?? []).filter((c) => !c.archived && !cats.some((x) => sameName(x.name, c.name)));

  const addCategory = () => {
    const name = catName.replace(/\s+/g, " ").trim();
    if (!name) return;
    if (cats.some((c) => sameName(c.name, name))) {
      setCatTaken(true);
      return;
    }
    const hit = (lib.data?.categories ?? []).find((c) => !c.archived && sameName(c.name, name));
    setCats([
      ...cats,
      hit
        ? { id: hit.id, name: hit.name, color: hit.color }
        : { id: null, name, color: nextColor([...cats.map((c) => c.color), ...(lib.data?.categories ?? []).map((c) => c.color)]) },
    ]);
    setCatName("");
    setCatTaken(false);
  };

  const labelOf = (d: ProposedDetail) =>
    detailLabel(d.template ?? lib.data?.details.find((x) => x.id === d.id) ?? { labelAr: d.labelAr, labelEn: null });
  const detailRow = (k: string, label: string, kind: DetailKind) => (
    <label key={k} className="switch">
      <span>
        <bdi>{label}</bdi> <span className="kindtag">{t.detailKind[kind]}</span>
      </span>
      <input type="checkbox" checked={!!on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />
    </label>
  );

  const chosen: (string | { key: string })[] = [
    ...proposed.filter((d) => on[detailKey(d)]).map((d) => d.id ?? { key: d.key }),
    ...ownOthers.filter((d) => on[d.id]).map((d) => d.id),
    ...catalogue.filter((d) => on[`key:${d.key}`]).map((d) => ({ key: d.key })),
  ];
  const sessionNames = sessions
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  async function create() {
    const r = await api<{ id: string }>("/api/events", {
      method: "POST",
      body: {
        nameAr,
        nameEn,
        startsOn: startsOn || null,
        venue,
        kindId,
        sessions: sessionNames,
        categories: cats.map((c) => (c.id ? { id: c.id } : { name: c.name, color: c.color })),
        details: chosen,
      },
    });
    await Promise.all(["events", "library", "me"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
    navigate(`/e/${r.id}`);
  }

  if (lib.isLoading) return <PageLoading />;
  if (lib.isError) return <PageError title={t.createEventTitle} what={t.loadWhat.library} onRetry={() => void lib.refetch()} />;

  return (
    <main className="page">
      <PageHead title={t.createEventTitle} />
      <form
        className="card create-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act.run(create);
        }}
      >
        <label className="field">
          <span>{t.eventName}</span>
          <input className="input" value={nameAr} onChange={(e) => setNameAr(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          <span>{t.eventDate}</span>
          <input className="input" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </label>
        <div className="field">
          <span>{t.eventKind}</span>
          {kinds.length > 0 ? (
            <div className="seg wrap" role="group" aria-label={t.eventKind}>
              {kinds.map((k) => (
                <button key={k.id} type="button" aria-pressed={kindId === k.id} onClick={() => pickKind(k)}>
                  {pick(k.nameAr, k.nameEn)}
                </button>
              ))}
            </div>
          ) : (
            <Notice tone="info">{t.createNoKinds}</Notice>
          )}
        </div>
        <details className="create-more">
          <summary>
            <span>
              <b>{t.createMore}</b>
              <small>{t.createSuggested(sessionNames.length, cats.length, chosen.length)}</small>
            </span>
            <Icon name="chev" />
          </summary>
          <div className="grid2">
            <label className="field">
              <span>{t.venue}</span>
              <input className="input" value={venue} onChange={(e) => setVenue(e.target.value)} />
            </label>
            <label className="field">
              <span>
                {t.eventNameEn} ({t.optional})
              </span>
              <input className="input" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>{t.sessions}</span>
            <textarea className="input" rows={4} value={sessions} onChange={(e) => setSessions(e.target.value)} />
            <small>{t.sessionsHint}</small>
          </label>

          <div className="field">
            <span>{t.guestTypes}</span>
            <div className="chips">
              {cats.map((c, i) => (
                <span key={c.name + i} className="xchip" style={{ "--c": c.color } as React.CSSProperties}>
                  <i />
                  <bdi>{typeName(c)}</bdi>
                  <button type="button" aria-label={t.removeX(typeName(c))} onClick={() => setCats(cats.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="addrow">
              <input
                className="input"
                list="lib-categories"
                placeholder={t.newCategoryPh}
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCategory();
                  }
                }}
              />
              <datalist id="lib-categories">
                {libNames.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
              <button type="button" className="btn" disabled={!catName.trim()} onClick={addCategory}>
                <Icon name="plus" />
                {t.add}
              </button>
            </div>
            {catTaken && <Notice tone="err">{t.categoryInList}</Notice>}
            <small>{t.createCategoriesHint}</small>
          </div>

          <div className="field">
            <span>{t.guestDetails}</span>
            <div className="create-details">
              {proposed.length === 0 && ownOthers.length === 0 && <p className="empty">{t.noDetails}</p>}
              {proposed.map((d) =>
                detailRow(detailKey(d), labelOf(d), d.template?.kind ?? lib.data?.details.find((x) => x.id === d.id)?.kind ?? "text"),
              )}
              {ownOthers.map((d) => detailRow(d.id, detailLabel(d), d.kind))}
            </div>
            {catalogue.length > 0 && (
              <details>
                <summary className="link">{t.moreDetails(catalogue.length)}</summary>
                <div className="create-details">{catalogue.map((d) => detailRow(`key:${d.key}`, detailLabel(d), d.kind))}</div>
              </details>
            )}
            <small>{t.createDetailsHint}</small>
          </div>
        </details>
        {act.error && <Notice tone="err">{act.error}</Notice>}
        <button className="btn primary block" disabled={act.busy}>
          {act.busy ? <span className="spinner" /> : t.createEvent}
        </button>
      </form>
    </main>
  );
}

const detailKey = (d: ProposedDetail) => d.id ?? `key:${d.key}`;

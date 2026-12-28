import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Person } from "@protocol/domain";
import { api, ApiError } from "../../lib/api.ts";
import { useReachRead } from "../../lib/access.ts";
import { t } from "../../strings.ts";
import { ConfirmSheet, Notice, useAction } from "../../kit.tsx";
import { ErrorBox, Icon, Loading, Sheet } from "../../ui.tsx";

type RemovablePerson = Pick<Person, "id" | "name" | "version">;

export function RemovedPeople({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => void }) {
  const qc = useQueryClient();
  const list = useReachRead<{ people: RemovablePerson[] }>("people", ["removed"], "/api/people/removed");
  const [selected, setSelected] = useState<RemovablePerson | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const act = useAction();

  async function remove(person: RemovablePerson) {
    try {
      await api(`/api/people/${person.id}`, { method: "DELETE", body: { version: person.version } });
      await Promise.all([qc.invalidateQueries({ queryKey: ["people"] }), qc.invalidateQueries({ queryKey: ["person"] })]);
      onDeleted();
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 409 || e.status === 404))) throw e;
      setChanged(e.code === "person_in_events" ? t.personDeleteInUse : t.personDeleteChanged);
      await list.refetch();
    }
    setSelected(null);
  }

  if (selected)
    return (
      <ConfirmSheet
        key="confirm"
        title={t.personDeleteTitle(selected.name)}
        text={t.personDeleteBody}
        confirm={
          <>
            <Icon name="trash" />
            {t.personDelete}
          </>
        }
        danger
        act={act}
        onConfirm={() => remove(selected)}
        onClose={() => {
          setSelected(null);
          act.clear();
        }}
      />
    );
  return (
    <Sheet key="list" title={t.removedPeople} onClose={onClose}>
      {changed && <Notice tone="err">{changed}</Notice>}
      <p className="sub">{t.removedPeopleHint}</p>
      {list.isLoading && <Loading />}
      {list.isError && <ErrorBox what={t.loadWhat.people} onRetry={() => list.refetch()} />}
      {list.data?.people.length === 0 && <p className="empty">{t.removedPeopleEmpty}</p>}
      {list.data?.people.map((p) => (
        <div key={p.id} className="libitem">
          <b className="grow" dir="auto">
            {p.name}
          </b>
          <button
            type="button"
            className="btn"
            aria-label={t.personDeleteNamed(p.name)}
            onClick={() => {
              setChanged(null);
              setSelected(p);
            }}
          >
            <Icon name="trash" />
            {t.delete}
          </button>
        </div>
      ))}
    </Sheet>
  );
}

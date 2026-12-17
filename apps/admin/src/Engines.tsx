import { useRef, useState } from "react";
import { changeEngine, defaults, engineNames, keys, needsFaces, type Engines } from "./engines.ts";
import { request } from "./api.ts";
import type { Camera } from "./model.ts";

const help = {
  faces: "Match enrolled faces and identify desk visitors.",
  people: "Show people and send presence alerts.",
  objects: "Track added, moved and removed objects.",
  desks: "Use body detection inside configured desks.",
  attendance: "Record confirmed matches in the background.",
  archive: "Save face images from monitoring.",
};

export function EngineSettings({ value = defaults, change }: {
  value?: Engines; change: (next: Engines) => void;
}) {
  return <fieldset className="engine-settings">
    <legend>Camera engines</legend>
    <div>{keys.map(key =>
      <label key={key}>
        <input type="checkbox" checked={value[key]} onChange={e =>
          change(changeEngine(value, key, e.target.checked))} />
        <span>{engineNames[key]}<small>{help[key]}</small></span>
      </label>)}</div>
    <small>Attendance and face archiving require face recognition. Desk occupancy works anonymously without it.</small>
  </fieldset>;
}

export function EngineManager({ list, busy, reload }: {
  list: Camera[]; busy: boolean; reload: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, set] = useState<Record<number, Engines>>({});
  const [query, search] = useState("");
  const [saving, wait] = useState(false);
  const [error, fail] = useState("");
  const cameras = list.filter(c => c.kind === "rtsp" && c.id != null);
  const visible = cameras.filter(c => (c.name + " " + c.stream).toLowerCase().includes(query.trim().toLowerCase()));
  const current = (c: Camera) => draft[c.id!] ?? c.engines ?? defaults;
  const changes = cameras.filter(c => keys.some(k => current(c)[k] !== (c.engines ?? defaults)[k]));
  async function save() {
    wait(true);
    fail("");
    try {
      await request("cameras/engines", "POST", changes.map(c =>
        ({ id: c.id, revision: c.revision, engines: current(c) })));
      dialog.current?.close();
      reload();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save engine settings.");
    } finally { wait(false); }
  }
  return <>
    <button className="ghost" disabled={busy || !cameras.length} onClick={() => {
      set({}); search(""); fail(""); dialog.current?.showModal();
    }}>Manage engines</button>
    <dialog ref={dialog} className="discover-dialog engine-manager" aria-label="Manage engines"
      onCancel={e => { if (saving) e.preventDefault(); }}>
      <h2>Manage engines</h2>
      <p>Changes apply to live analysis and background monitoring. Column checkboxes change all visible cameras.</p>
      <input type="search" aria-label="Filter cameras" placeholder="Search name or address" value={query}
        onChange={e => search(e.target.value)} />
      <div className="engine-matrix">
        <table>
          <thead><tr><th>Camera ({visible.length})</th>{keys.map(key => {
            const count = visible.filter(c => current(c)[key]).length;
            return <th key={key} title={help[key]}><label>{engineNames[key]}
              <input type="checkbox" aria-label={"All visible · " + engineNames[key]}
                ref={el => { if (el) el.indeterminate = count > 0 && count < visible.length; }}
                disabled={saving || !visible.length} checked={count > 0 && count === visible.length}
                onChange={e => {
                  const next = { ...draft };
                  for (const c of visible) next[c.id!] = changeEngine(current(c), key, e.target.checked);
                  set(next);
                }} />
            </label></th>;
          })}</tr></thead>
          <tbody>{visible.map(c => <tr key={c.id}>
            <td>{c.name}<small>#{c.id} · {c.desks?.length ?? 0} desks{!c.enabled && " · Inactive"}</small></td>
            {keys.map(key => <td key={key}>
              <input type="checkbox" disabled={saving} aria-label={c.name + " · " + engineNames[key]}
                title={needsFaces(key) ? "Enabling this also enables face recognition" : help[key]}
                checked={current(c)[key]} onChange={e =>
                  set({ ...draft, [c.id!]: changeEngine(current(c), key, e.target.checked) })} />
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p>Turning off face recognition also turns off attendance and archiving. Enabling either turns recognition on. Desk monitoring needs a desk area and can run anonymously.</p>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button disabled={saving || !changes.length} onClick={save}>
          {saving ? "Saving…" : "Save changes (" + changes.length + ")"}
        </button>
        <button disabled={saving} className="ghost" onClick={() => dialog.current?.close()}>Cancel</button>
      </div>
    </dialog>
  </>;
}

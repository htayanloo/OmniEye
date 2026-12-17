import { useEffect, useState } from "react";
import { request } from "./api.ts";
export const roles = {
  viewer: "Viewer",
  attendance: "Attendance manager",
  admin: "Administrator",
};
type Role = keyof typeof roles;
export type Identity = { id: number; name: string; role: Role };
type User = [number, string, Role, boolean, number];
type Log = [number, string, number, string, string, string, number | null];
const options = Object.entries(roles).map(([key, title]) => (
  <option key={key} value={key}>
    {title}
  </option>
));
const sections: Record<string, string> = {
  users: "User",
  groups: "Group",
  people: "Person",
  cameras: "Camera",
  archive: "Face archive",
  adjustments: "Adjustments",
  shifts: "Shift",
  session: "Session",
};
const verbs: Record<string, string> = {
  POST: "Create",
  PUT: "Edit",
  PATCH: "Change status",
  DELETE: "Delete or cancel",
  GET: "View",
};
export function Accounts({ current }: { current: number }) {
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [busy, setBusy] = useState(false);
  const [secret, show] = useState("");
  const [message, tell] = useState("");
  async function run(path?: string, body?: object) {
    setBusy(true);
    tell("");
    try {
      if (path) {
        const response = await request(
          path,
          path === "users" ? "POST" : "PUT",
          body,
        );
        show((await response.json()) ?? "");
        tell("Changes saved.");
      }
      const [list, history] = await Promise.all(
        ["users", "activity"].map(async (p) => (await request(p)).json()),
      );
      setUsers(list);
      setLogs(history);
    } catch (e) {
      tell(e instanceof Error ? e.message : "Connection error");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  return (
    <main className="events accounts">
      <section>
        <div className="row">
          <h2>User management</h2>
          <button disabled={busy} onClick={() => void run()}>
            Refresh
          </button>
        </div>
        <p>
          Viewers can access events and reports. Attendance managers can also
          manage shifts, calendars and attendance corrections. Administrators have access to
          all sections.
        </p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            void run("users", {
              name: String(data.get("name")).trim(),
              role: data.get("role"),
            });
            form.reset();
          }}
        >
          <label>
            Username
            <input required name="name" maxLength={60} pattern=".*\S.*" />
          </label>
          <label>
            Access level<select name="role">{options}</select>
          </label>
          <button disabled={busy || !!secret}>Create user</button>
        </form>
        <div role="status">{message}</div>
        {secret && (
          <div className="personal-key">
            This key will only appear once. Copy it for the user.
            <input
              aria-label="New key"
              dir="ltr"
              readOnly
              value={secret}
              onFocus={(e) => e.target.select()}
            />
            <button onClick={() => show("")}>I’ve copied the key</button>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Role</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map(([id, name, role, enabled, rev]) => {
              const update = (next: Role, active: boolean, rotate = false) => {
                if (
                  confirm(
                    "Changing the account “" +
                      name +
                      "” invalidates existing sessions." +
                      (rotate ? " The previous key will also expire." : "") +
                      " Continue?",
                  )
                )
                  void run("users/" + id + "/" + rev, {
                    role: next,
                    enabled: active,
                    rotate,
                  });
              };
              const disabled = busy || !!secret || current === id;
              return (
                <tr key={id}>
                  <td>{id}</td>
                  <td>{name}</td>
                  <td>
                    <select
                      disabled={disabled}
                      aria-label={"Role " + name}
                      value={role}
                      onChange={(e) => update(e.target.value as Role, enabled)}
                    >
                      {options}
                    </select>
                  </td>
                  <td>{enabled ? "Active" : "Inactive"}</td>
                  <td>
                    {id === current ? (
                      "Your account"
                    ) : (
                      <>
                        <button
                          disabled={disabled}
                          onClick={() => update(role, !enabled)}
                        >
                          {enabled ? "Deactivate" : "Activate"}
                        </button>{" "}
                        <button
                          disabled={disabled}
                          onClick={() => update(role, enabled, true)}
                        >
                          New key
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!busy && !users.length && <p>No accounts yet.</p>}
        <h2>Last 100 actions</h2>
        <table>
          <thead>
            <tr>
              <th>Tehran time</th>
              <th>User</th>
              <th>Action</th>
              <th>Path</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {logs.map(([id, time, actor, name, method, path, status]) => (
              <tr key={id}>
                <td dir="ltr">{time}</td>
                <td>
                  {actor === 0 ? "Primary administrator" : name} ({actor})
                </td>
                <td>
                  {verbs[method]} {sections[path.split("/")[2]] ?? ""}
                </td>
                <td dir="ltr">{path}</td>
                <td>
                  {status === null
                    ? "Unknown"
                    : status < 300
                      ? "Success"
                      : "Error " + status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}

import { roleLabel } from "./roleLabel.ts";
import { ConnectionStatus, ConnectionSummary } from "./ConnectionStatus.tsx";
import { CameraLogins, type CameraAccount } from "./CameraLogins.tsx";
import { useEffect, useRef, useState } from "react";
import { request, ApiError } from "./api.ts";
import {
  displayedPort,
  dahuaDevice,
  dahuaPaths,
  streamPaths,
  localRange,
  type Device,
} from "./discovery.ts";
import {
  importBatch,
  checkVideo,
  resolvePorts,
  registeredHosts,
  type Outcome,
  type Login,
  type BoundLogin,
} from "./cameraImport.ts";
import { type Camera } from "./model.ts";

function problem(e: unknown) {
  if (e instanceof ApiError && e.status === 504)
    return "Request for ONVIF timed out. Check the direct RTSP stream path.";
  if (e instanceof ApiError && e.status === 502)
    return "The ONVIF service did not respond. Check the direct RTSP stream path.";
  return e instanceof ApiError && e.status === 429
    ? "Another search is running. Try again shortly."
    : "Could not connect to the discovery service.";
}

export function DiscoverRange({
  disabled: locked,
  choose,
  list,
  imported,
}: {
  disabled: boolean;
  list: Camera[];
  imported: (camera: Camera) => void;
  choose: (device: Device) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [first, from] = useState("");
  const [last, to] = useState("");
  const [items, set] = useState<Device[]>([]);
  const [busy, wait] = useState(false);
  const [message, tell] = useState("");
  const [selected, select] = useState<string[]>([]);
  const [states, status] = useState<Record<string, Outcome>>({});
  const [logins, credentials] = useState<Record<string, Login>>({});
  const [accounts, setAccounts] = useState<CameraAccount[]>([]);
  const [assigned, assign] = useState<Record<string, string>>({});
  const [session, newSession] = useState(0);
  function removeAccount(name: string) {
    status((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([ip]) => assigned[ip] !== name),
      ),
    );
    setAccounts((old) => old.filter((a) => a.name !== name));
    assign((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([, chosen]) => chosen !== name),
      ),
    );
  }
  function loginFor(ip: string): Login | undefined {
    const account = accounts.find((a) => a.name === assigned[ip]);
    if (!account) return logins[ip];
    return { username: account.username, password: account.password };
  }
  const [role, setRole] = useState("حضور");
  const [running, run] = useState(false);

  const stopAfter = useRef(false);
  const [stopping, stop] = useState(false);
  const [progress, advance] = useState(0);
  const hosts = registeredHosts(list);
  const available = items.filter(
    (d) => !hosts.has(d.ip) && states[d.ip]?.state !== "added",
  );
  const chosen = available.filter((d) => selected.includes(d.ip));
  const all = available.length > 0 && chosen.length === available.length;
  const disabled = busy || running;
  function resetResults() {
    set([]);
    select([]);
    status({});
    assign({});
    credentials({});
    tell("");
  }
  async function add(devices: Device[]) {
    if (!devices.length || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    stopAfter.current = false;
    stop(false);
    advance(0);
    run(true);
    tell("");
    select(devices.map((d) => d.ip));
    const result = await importBatch(
      devices,
      role,
      Object.fromEntries(
        devices.flatMap(({ ip }) => {
          const login = loginFor(ip);
          return login ? [[ip, login]] : [];
        }),
      ),
      controller.signal,
      (ip, value) => {
        status((old) => ({ ...old, [ip]: value }));
        if (value.state !== "checking") advance((n) => n + 1);
        if (value.state === "added") {
          assign((old) => {
            const next = { ...old };
            delete next[ip];
            return next;
          });
          select((old) => old.filter((x) => x !== ip));
          credentials((old) => {
            const next = { ...old };
            delete next[ip];
            return next;
          });
        }
      },
      (camera) => {
        imported(camera);
        const url = new URL(camera.stream);
        set((old) =>
          old.map((d) =>
            d.ip === url.hostname
              ? { ...d, profile: { streams: [camera.stream] } }
              : d,
          ),
        );
      },
      () => stopAfter.current,
    );
    if (controller.signal.aborted) return;
    run(false);
    tell(
      (stopAfter.current ? "Stopped · " : "") +
        result.added.toLocaleString("en-US") +
        " Added · " +
        result.failed.toLocaleString("en-US") +
        " Failed",
    );
  }
  useEffect(() => () => pending.current?.abort(), []);
  function cancel() {
    pending.current?.abort();
    wait(false);
    tell("");
    status((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([, v]) => v.state !== "checking"),
      ),
    );
  }
  function resolved(device: Device) {
    set((old) => old.map((d) => (d.ip === device.ip ? device : d)));
    if (device.profile?.auth)
      status((old) => ({
        ...old,
        [device.ip]: { state: "login", message: "ONVIF login required." },
      }));
  }
  async function verifyDevice(
    device: Device,
    signal: AbortSignal,
    login?: BoundLogin,
  ) {
    const ip = device.ip;
    status((old) => ({
      ...old,
      [ip]: { state: "checking", message: "Checking image…" },
    }));
    const checked = await checkVideo(device, signal, login);
    if (signal.aborted) return;
    set((old) => old.map((d) => (d.ip === ip ? checked.device : d)));
    status((old) => ({ ...old, [ip]: checked.status }));
  }
  async function retest(device: Device) {
    const controller = new AbortController();
    pending.current = controller;
    wait(true);
    tell("Checking image…");
    const login = loginFor(device.ip);
    try {
      await verifyDevice(
        device,
        controller.signal,
        login?.username.trim() && login.password
          ? { ...login, ip: device.ip }
          : undefined,
      );
      if (!controller.signal.aborted) tell("Image checked.");
    } catch (e) {
      if (!controller.signal.aborted) tell(problem(e));
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  async function scan() {
    cancel();
    resetResults();
    tell("Searching…");
    if (!localRange(first, last)) {
      tell("Use a private IP range in ascending order with up to 256 addresses.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    wait(true);
    try {
      const { devices } = await (
        await request(
          "rtsp/discover",
          "POST",
          { ip: first, end: last },
          controller.signal,
        )
      ).json();
      if (controller.signal.aborted) return;
      set(devices);
      const ready: Device[] = [];
      const bindings = Object.fromEntries(
        accounts
          .filter((a) => a.ip && devices.some((d: Device) => d.ip === a.ip))
          .map((a) => [a.ip!, a.name]),
      );
      assign(bindings);
      let count = 0;
      await resolvePorts(devices, controller.signal, (device) => {
        ready.push(device);
        resolved(device);
        tell(
          "Checking RTSP port · " +
            (++count).toLocaleString("en-US") +
            " of " +
            devices.length.toLocaleString("en-US"),
        );
      });
      for (const [index, device] of ready.entries()) {
        if (controller.signal.aborted) return;
        tell(
          "Check image " +
            (index + 1).toLocaleString("en-US") +
            " of " +
            ready.length.toLocaleString("en-US"),
        );
        const account = accounts.find((a) => a.ip === device.ip);
        await verifyDevice(device, controller.signal, account);
      }
      if (controller.signal.aborted) return;
      tell(
        devices.length
          ? devices.length.toLocaleString("en-US") +
              " cameras found. Select the cameras you want."
          : "No cameras responded to ONVIF discovery. You can enter the IP or stream address in the Add camera form.",
      );
    } catch (e) {
      if (!controller.signal.aborted) tell(problem(e));
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <>
      <button
        disabled={locked}
        className="ghost"
        onClick={() => dialog.current?.showModal()}
      >
        Find cameras on the network
      </button>
      <dialog
        ref={dialog}
        className="discover-dialog"
        aria-label="Find cameras on the network"
        onClose={() => {
          cancel();
          credentials({});
          setAccounts([]);
          assign({});
          newSession((old) => old + 1);
        }}
        onCancel={(e) => {
          if (running) e.preventDefault();
        }}
      >
        <h2>Find cameras using ONVIF</h2>
        <p>
          Enter the IP range of your local network. Only devices that respond to the
          ONVIF discovery request will appear. Discovery only checks
          connectivity. To add cameras, select “Import” after discovery.
        </p>
        <div className="discovery-fields">
          <label>
            Start IP
            <input
              dir="ltr"
              placeholder="192.168.1.1"
              value={first}
              disabled={disabled}
              onChange={(e) => {
                from(e.target.value.trim());
                resetResults();
              }}
            />
          </label>
          <label>
            End IP
            <input
              dir="ltr"
              placeholder="192.168.1.254"
              value={last}
              disabled={disabled}
              onChange={(e) => {
                to(e.target.value.trim());
                resetResults();
              }}
            />
          </label>
        </div>
        <div className="discovery-fields">
          <button disabled={running} onClick={busy ? cancel : scan}>
            {busy ? "Stop search" : "Start search"}
          </button>
          <button
            disabled={running}
            className="ghost"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <CameraLogins
          key={session}
          accounts={accounts}
          disabled={disabled}
          add={(a) => setAccounts((old) => [...old, a])}
          remove={removeAccount}
        />
        {running && (
          <button
            className="ghost"
            disabled={stopping}
            onClick={() => {
              stopAfter.current = true;
              stop(true);
            }}
          >
            Stop after current camera
          </button>
        )}
        <p role="status">
          {running
            ? stopping
              ? "Stop after current camera…"
              : "Adding cameras · " +
                progress.toLocaleString("en-US") +
                " checked"
            : message}
        </p>
        {items.length > 0 && (
          <>
            <ConnectionSummary items={items} states={states} />
            <div className="import-bar">
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = !all && chosen.length > 0;
                  }}
                  disabled={disabled || !available.length}
                  onChange={() => select(all ? [] : available.map((d) => d.ip))}
                />
                Select all
              </label>
              <label>
                Role
                <select
                  value={role}
                  disabled={disabled}
                  onChange={(e) => setRole(e.target.value)}
                >
                  {["حضور", "ورود", "خروج"].map((r) => (
                    <option key={r} value={r}>{roleLabel(r)}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="discovery-results">
              {items.map((device) => {
                const { ip } = device;
                const state = states[ip];
                const exists = hosts.has(ip) || state?.state === "added";
                const login = loginFor(ip) ?? { username: "", password: "" };
                const update = (field: keyof Login, value: string) =>
                  credentials((old) => ({
                    ...old,
                    [ip]: { ...login, [field]: value },
                  }));
                return (
                  <div
                    key={ip}
                    className="import-item"
                    data-state={state?.state}
                  >
                    <div className="import-row">
                      <label>
                        <input
                          type="checkbox"
                          disabled={disabled || exists}
                          checked={!exists && selected.includes(ip)}
                          onChange={(e) =>
                            select(
                              e.target.checked
                                ? [...selected, ip]
                                : selected.filter((other) => other !== ip),
                            )
                          }
                        />
                        <bdi>{ip}</bdi>
                        <small>ONVIF {device.port}</small>
                      </label>
                      <span className="port-number">
                        RTSP port{" "}
                        <bdi>
                          {displayedPort(device) ??
                            (busy && !device.profile ? "…" : "Unknown")}
                        </bdi>
                      </span>
                      {!exists && accounts.length > 0 && (
                        <select
                          className="device-account"
                          aria-label={"Camera account " + ip}
                          disabled={disabled}
                          value={assigned[ip] ?? ""}
                          onChange={(e) => {
                            const name = e.target.value;
                            assign((old) => ({ ...old, [ip]: name }));
                            status((old) => {
                              const next = { ...old };
                              delete next[ip];
                              return next;
                            });
                            credentials((old) => {
                              const next = { ...old };
                              delete next[ip];
                              return next;
                            });
                          }}
                        >
                          <option value="">No account or manual login</option>
                          {accounts
                            .filter((a) => !a.ip || a.ip === ip)
                            .map((a) => (
                              <option key={a.name} value={a.name}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      )}
                      <ConnectionStatus result={state} />
                      {exists && state?.state !== "added" && (
                        <small>Already added</small>
                      )}
                      <button
                        disabled={disabled}
                        onClick={() => void retest(device)}
                      >
                        Test connection
                      </button>
                      {!exists && state?.state !== "connected" && (
                        <button
                          disabled={disabled}
                          title={
                            "RTSP · " +
                            (displayedPort(device) ?? 554) +
                            " · Channel 1"
                          }
                          onClick={() => void retest(dahuaDevice(device))}
                        >
                          Test Dahua directly
                        </button>
                      )}
                      <button
                        disabled={disabled}
                        onClick={() => {
                          dialog.current?.close();
                          choose(device);
                        }}
                      >
                        Manual check
                      </button>
                    </div>
                    {!exists && state?.state === "login" && (
                      <div className="discovery-fields">
                        {!assigned[ip] && (
                          <>
                            <label>
                              Username
                              <input
                                dir="ltr"
                                autoComplete="off"
                                disabled={disabled}
                                value={login.username}
                                onChange={(e) =>
                                  update("username", e.target.value)
                                }
                              />
                            </label>
                            <label>
                              Camera password
                              <input
                                type="password"
                                dir="ltr"
                                autoComplete="new-password"
                                disabled={disabled}
                                value={login.password}
                                onChange={(e) =>
                                  update("password", e.target.value)
                                }
                              />
                            </label>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="import-bar">
              <button
                disabled={disabled || !chosen.length}
                onClick={() => void add(chosen)}
              >
                Import selected ({chosen.length.toLocaleString("en-US")})
              </button>
              <button
                className="ghost"
                disabled={disabled || !available.length}
                onClick={() => void add(available)}
              >
                Import all ({available.length.toLocaleString("en-US")})
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

export function DiscoverIP({
  device,
  select,
}: {
  device: Device;
  select: (urls: string[]) => void;
}) {
  const [username, user] = useState("");
  const [password, secret] = useState("");
  const [auth, login] = useState(false);
  const [mediaPort, setPort] = useState<number>();
  const [busy, wait] = useState(true);
  const [message, tell] = useState("");
  const pending = useRef<AbortController | null>(null);
  async function lookup() {
    const controller = new AbortController();
    pending.current = controller;
    wait(true);
    try {
      const response = await request(
        "rtsp/discover",
        "POST",
        { ...device, ...(auth ? { username: username.trim(), password } : {}) },
        controller.signal,
      );
      const result = await response.json();
      if (controller.signal.aborted) return;
      setPort(result.rtspPort);
      if (result.auth) {
        login(true);
        tell(
          auth
            ? "ONVIF login failed. Check your credentials and the camera clock."
            : "The camera requires ONVIF authentication to retrieve the stream path.",
        );
        return;
      }
      select(streamPaths(device.ip, result));
    } catch (e) {
      if (!controller.signal.aborted) tell(problem(e));
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => void lookup(), 650);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
    };
  }, []);
  return (
    <div className="connection-check">
      <span role="status">
        {busy ? "Getting stream path via ONVIF…" : message}
      </span>
      {auth && (
        <div className="discovery-fields">
          <label>
            ONVIF username
            <input
              disabled={busy}
              value={username}
              dir="ltr"
              autoComplete="off"
              onChange={(e) => user(e.target.value)}
            />
          </label>
          <label>
            ONVIF password
            <input
              disabled={busy}
              value={password}
              dir="ltr"
              autoComplete="new-password"
              type="password"
              onChange={(e) => secret(e.target.value)}
            />
          </label>
        </div>
      )}
      <div className="discovery-fields">
        {!busy && (
          <button
            disabled={auth && (!username.trim() || !password)}
            onClick={lookup}
          >
            {auth ? "Sign in and get stream path" : "Retry"}
          </button>
        )}
        {!busy && !auth && (
          <button className="ghost" onClick={() => login(true)}>
            ONVIF login
          </button>
        )}
        <button
          className="ghost"
          onClick={() => {
            pending.current?.abort();
            select(dahuaPaths(device.ip, mediaPort));
          }}
        >
          Direct Dahua stream
        </button>
        <button
          className="ghost"
          onClick={() => {
            pending.current?.abort();
            select(["rtsp://" + device.ip + ":" + (mediaPort ?? 554) + "/"]);
          }}
        >
          Try default path and edit manually
        </button>
      </div>
    </div>
  );
}

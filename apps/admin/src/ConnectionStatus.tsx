import { Icon } from "./Icon.tsx";
import type { Outcome } from "./cameraImport.ts";
import type { Device } from "./discovery.ts";

const badges = {
  connected: ["check", "Connected"],
  added: ["check", "Added"],
  checking: ["refresh", "Checking"],
  login: ["lock", "Login required"],
  failed: ["close", "Failed"],
  waiting: ["events", "Pending"],
} as const;
export function ConnectionStatus({ result }: { result?: Outcome }) {
  const state = result?.state ?? "waiting";
  const [icon, text] = badges[state];
  return (
    <span className="connection-badge" data-status={state}>
      <Icon name={icon} />
      {result?.message || text}
    </span>
  );
}
export function ConnectionSummary({
  items,
  states,
}: {
  items: Device[];
  states: Record<string, Outcome>;
}) {
  const counts = { connected: 0, login: 0, failed: 0, waiting: 0 };
  for (const item of items) {
    const state = states[item.ip]?.state;
    counts[
      state === "added"
        ? "connected"
        : !state || state === "checking"
          ? "waiting"
          : state
    ]++;
  }
  return (
    <div className="connection-summary">
      {(["connected", "login", "failed", "waiting"] as const).map((key) => (
        <span key={key} data-status={key}>
          <Icon name={badges[key][0]} />
          {badges[key][1]}
          <b>{counts[key].toLocaleString("en-US")}</b>
        </span>
      ))}
    </div>
  );
}

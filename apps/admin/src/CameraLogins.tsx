import { privateAddress } from "./discovery.ts";
import { useState } from "react";
import type { Login } from "./cameraImport.ts";

export type CameraAccount = Login & { name: string; ip?: string };

export function CameraLogins({
  accounts,
  disabled,
  add,
  remove,
}: {
  accounts: CameraAccount[];
  disabled: boolean;
  add: (account: CameraAccount) => void;
  remove: (name: string) => void;
}) {
  const [ip, address] = useState("");
  const invalid = !!ip && (!privateAddress(ip) || ip.includes(":"));
  const taken = !!ip && accounts.some((account) => account.ip === ip);
  const [name, label] = useState("");
  const [username, user] = useState("");
  const [password, secret] = useState("");
  const duplicate = accounts.some((account) => account.name === name.trim());
  return (
    <details className="camera-logins">
      <summary>
        Camera accounts ({accounts.length.toLocaleString("en-US")})
      </summary>
      <p>
        For automatic testing, enter the IP of the corresponding camera. Accounts without an IP can be
        selected manually after discovery. Closing this window clears the accounts.
      </p>
      <div className="discovery-fields">
        <label>
          Account name
          <input
            placeholder="e.g. Main entrance"
            value={name}
            disabled={disabled}
            maxLength={50}
            onChange={(e) => label(e.target.value)}
          />
        </label>
        <label>
          IP for automatic testing
          <input
            dir="ltr"
            placeholder="192.168.1.20"
            value={ip}
            disabled={disabled}
            onChange={(e) => address(e.target.value.trim())}
          />
        </label>
        <label>
          Username
          <input
            dir="ltr"
            autoComplete="off"
            disabled={disabled}
            value={username}
            maxLength={128}
            onChange={(e) => user(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            dir="ltr"
            type="password"
            autoComplete="new-password"
            disabled={disabled}
            value={password}
            maxLength={256}
            onChange={(e) => secret(e.target.value)}
          />
        </label>
        <button
          disabled={
            disabled ||
            invalid ||
            taken ||
            duplicate ||
            !name.trim() ||
            !username.trim() ||
            !password
          }
          onClick={() => {
            add({
              name: name.trim(),
              username: username.trim(),
              password,
              ip: ip || undefined,
            });
            address("");
            label("");
            user("");
            secret("");
          }}
        >
          Add account
        </button>
      </div>
      {invalid && (
        <small role="alert">Enter a local IP address without a port.</small>
      )}
      {taken && (
        <small role="alert">An account for this IP already exists.</small>
      )}
      {duplicate && (
        <small role="alert">Choose another account name.</small>
      )}
      {accounts.map((account) => (
        <div key={account.name} className="account-entry">
          <strong>{account.name}</strong>
          <bdi>{account.username}</bdi>
          <bdi>{account.ip ?? "Manual selection"}</bdi>
          <button
            className="ghost"
            disabled={disabled}
            onClick={() => remove(account.name)}
            aria-label={"Remove account " + account.name}
          >
            Delete
          </button>
        </div>
      ))}
    </details>
  );
}

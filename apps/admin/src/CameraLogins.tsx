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
        حساب‌های دوربین‌ها ({accounts.length.toLocaleString("fa")})
      </summary>
      <p>
        برای تست خودکار، IP همان دوربین را وارد کنید. حساب بدون IP را می‌توانید
        بعد از جست‌وجو دستی انتخاب کنید. با بستن پنجره حساب‌ها پاک می‌شوند.
      </p>
      <div className="discovery-fields">
        <label>
          نام حساب
          <input
            placeholder="مثلاً ورودی اصلی"
            value={name}
            disabled={disabled}
            maxLength={50}
            onChange={(e) => label(e.target.value)}
          />
        </label>
        <label>
          IP برای تست خودکار
          <input
            dir="ltr"
            placeholder="192.168.1.20"
            value={ip}
            disabled={disabled}
            onChange={(e) => address(e.target.value.trim())}
          />
        </label>
        <label>
          نام کاربری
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
          رمز عبور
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
          افزودن حساب
        </button>
      </div>
      {invalid && (
        <small role="alert">IP محلی دوربین را بدون پورت وارد کنید.</small>
      )}
      {taken && (
        <small role="alert">برای این IP قبلاً حساب تعیین شده است.</small>
      )}
      {duplicate && (
        <small role="alert">نام دیگری برای این حساب انتخاب کنید.</small>
      )}
      {accounts.map((account) => (
        <div key={account.name} className="account-entry">
          <strong>{account.name}</strong>
          <bdi>{account.username}</bdi>
          <bdi>{account.ip ?? "انتخاب دستی"}</bdi>
          <button
            className="ghost"
            disabled={disabled}
            onClick={() => remove(account.name)}
            aria-label={"حذف حساب " + account.name}
          >
            حذف
          </button>
        </div>
      ))}
    </details>
  );
}

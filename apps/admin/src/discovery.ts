import { validStream } from "./model.ts";
export type Profile = { rtspPort?: number; streams?: string[]; auth?: boolean };
export type Device = { ip: string; port?: number; profile?: Profile };

export function streamPaths(ip: string, profile: Profile) {
  const paths = (profile.streams ?? [])
    .filter((s) => validStream(s) && new URL(s).hostname === ip)
    .map((s) => {
      const url = new URL(s);
      if (url.protocol === "rtsp:" && !url.port && profile.rtspPort) {
        url.port = String(profile.rtspPort);
        return url.href;
      }
      return s;
    });
  return paths.length
    ? paths
    : ["rtsp://" + ip + ":" + (profile.rtspPort ?? 554) + "/"];
}
export function displayedPort(device: Device) {
  const profile = device.profile;
  if (!profile) return undefined;
  const path = profile.streams?.find(
    (s) => validStream(s) && new URL(s).hostname === device.ip,
  );
  if (path) {
    const url = new URL(path);
    return (
      Number(url.port) ||
      profile.rtspPort ||
      (url.protocol === "rtsp:" ? 554 : undefined)
    );
  }
  return profile.rtspPort;
}
export function privateAddress(value: string): Device | undefined {
  const parts = value.split(":");
  if (parts.length > 2) return;
  const [ip, p] = parts;
  const octets = ip.split(".");
  if (
    octets.length !== 4 ||
    !octets.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255)
  )
    return;
  const [a, b] = octets.map(Number);
  if (!(
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  ))
    return;
  if (
    p !== undefined &&
    (!/^\d{1,5}$/.test(p) || Number(p) < 1 || Number(p) > 65535)
  )
    return;
  return { ip, port: p ? Number(p) : undefined };
}
export function localRange(first: string, last: string) {
  const number = (ip: string) =>
    ip.split(".").reduce((n, x) => n * 256 + Number(x), 0);
  if (
    !privateAddress(first) ||
    !privateAddress(last) ||
    first.includes(":") ||
    last.includes(":")
  )
    return false;
  const diff = number(last) - number(first);
  return diff >= 0 && diff < 256;
}

// Use the media port, never the ONVIF management port.
export function dahuaPaths(ip: string, port = 554) {
  return [0, 1].map(
    (subtype) =>
      "rtsp://" +
      ip +
      ":" +
      port +
      "/cam/realmonitor?channel=1&subtype=" +
      subtype,
  );
}
export function dahuaDevice(device: Device): Device {
  const port = displayedPort(device) ?? 554;
  return {
    ...device,
    profile: { rtspPort: port, streams: dahuaPaths(device.ip, port) },
  };
}

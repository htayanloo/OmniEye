"""Read-only Linux metrics for the administrator's network view."""
import ipaddress
import json
import os
from pathlib import Path
import shutil
import socket
import time


def read(path):
    try:
        return Path(path).read_text().strip()
    except OSError:
        return ""


def cpu_ticks(data):
    lines = data.splitlines()
    if not lines or not lines[0].startswith("cpu "):
        return None
    values = list(map(int, lines[0].split()[1:9]))
    if len(values) < 4:
        return None
    return sum(values), sum(values[3:5])


def utilization(start, end):
    if not start or not end or end[0] <= start[0]:
        return None
    busy = 1 - (end[1]-start[1])/(end[0]-start[0])
    return round(max(0, min(1, busy))*100, 1)


def memory(data):
    values = {}
    for line in data.splitlines():
        key, _, value = line.partition(":")
        if key in ("MemTotal", "MemAvailable"):
            values[key] = int(value.split()[0])*1024
    if "MemTotal" in values and "MemAvailable" in values:
        return {"used": values["MemTotal"]-values["MemAvailable"], "total": values["MemTotal"]}


def addresses(raw):
    result = []
    for value in raw.split():
        try:
            ip = ipaddress.ip_address(value)
            if not ip.is_loopback and not ip.is_link_local and not ip.is_unspecified:
                result.append(str(ip))
        except ValueError:
            pass
    return list(dict.fromkeys(result))


def snapshot():
    first = cpu_ticks(read("/proc/stat"))
    ram = memory(read("/proc/meminfo"))
    disk = None
    try:
        usage = shutil.disk_usage("/")
        disk = {"used": usage.used, "total": usage.total}
    except OSError:
        pass
    app_ram = read("/sys/fs/cgroup/memory.current")
    try:
        runtime = addresses(socket.gethostbyname(socket.gethostname()))
    except OSError:
        runtime = []
    time.sleep(.35)
    return dict(cpu=utilization(first, cpu_ticks(read("/proc/stat"))), ram=ram,
                disk=disk, appRam=int(app_ram) if app_ram.isdigit() else None,
                ips=addresses(os.getenv("OMNI_SERVER_IPS", "")), runtime=runtime)


if __name__ == "__main__":
    print(json.dumps(snapshot(), allow_nan=False))

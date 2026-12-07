"""
Summarises the nginx access log of the event day (plus backend restarts).

  python scripts/server-log-report.py <server-logs folder> <YYYY-MM-DD event day, UTC>

<server-logs folder> is the unpacked icc-server-logs.tgz (var/log/nginx/...,
home/ubuntu/.pm2/logs/...). Prints a Markdown section; attendee codes that
appear in URLs are only counted, never printed.
"""
from __future__ import annotations

import gzip
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

TUNIS = timezone(timedelta(hours=1))
LINE = re.compile(r'^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+) [^"]*" (\d{3}) \S+ "[^"]*" "([^"]*)"')
CODE_PATH = re.compile(r"^/users/(is-valid|is-admin|rated-movies|kiosk/status)/[A-Za-z0-9]+")


def open_any(p: Path):
    return gzip.open(p, "rt", encoding="utf-8", errors="replace") if p.suffix == ".gz" else \
        p.open(encoding="utf-8", errors="replace")


def route(path: str) -> str:
    path = path.split("?")[0]
    if path.startswith("/socket.io"):
        return "socket.io"
    m = CODE_PATH.match(path)
    if m:
        return f"/users/{m.group(1)}/:code"
    path = re.sub(r"/\d+(?=/|$)", "/:id", path)
    return path if path.startswith(("/users", "/ratings", "/movies", "/admin", "/health")) else "other (bots, scans)"


def main(folder: str, day: str) -> None:
    base = Path(folder)
    rows = []
    for f in sorted((base / "var/log/nginx").glob("access.log*")):
        with open_any(f) as fh:
            for line in fh:
                m = LINE.match(line)
                if not m:
                    continue
                t = datetime.strptime(m.group(2), "%d/%b/%Y:%H:%M:%S %z")
                if t.strftime("%Y-%m-%d") == day:
                    rows.append((t, m.group(1), m.group(3), m.group(4), int(m.group(5)), m.group(6)))
    rows.sort()
    app = [r for r in rows if route(r[3]) != "other (bots, scans)"]
    print(f"## Server side (nginx, {day} UTC)\n")
    if not app:
        print("No app traffic found for that day.")
        return

    first, last = app[0][0].astimezone(TUNIS), app[-1][0].astimezone(TUNIS)
    status = Counter(r[4] for r in app)
    per_min = Counter(r[0].replace(second=0) for r in app)
    per_sec = Counter(r[0] for r in app)
    peak_min, peak_min_n = per_min.most_common(1)[0]
    peak_sec, peak_sec_n = per_sec.most_common(1)[0]
    ips = {r[1] for r in app}

    print(f"- App traffic from {first:%H:%M} to {last:%H:%M} (Tunis): **{len(app):,} requests** "
          f"from **{len(ips)} IP addresses**")
    print(f"- Busiest minute: **{peak_min_n} requests** at {peak_min.astimezone(TUNIS):%H:%M}; "
          f"busiest second: {peak_sec_n} requests at {peak_sec.astimezone(TUNIS):%H:%M:%S}")
    ok = sum(n for s, n in status.items() if s < 400)
    print(f"- Responses: {ok:,} OK ({100 * ok / len(app):.2f}%), "
          + ", ".join(f"{s}: {n}" for s, n in sorted(status.items()) if s >= 400))
    print(f"- Rate-limited (429): {status.get(429, 0)}; server errors (5xx): "
          f"{sum(n for s, n in status.items() if s >= 500)}")
    print(f"- Bot/scanner requests ignored: {len(rows) - len(app)}\n")

    by_route: dict[str, Counter] = defaultdict(Counter)
    for r in app:
        by_route[route(r[3])][r[4]] += 1
    print("| Route | Requests | Status codes |")
    print("|---|---|---|")
    for rt, c in sorted(by_route.items(), key=lambda kv: -sum(kv[1].values())):
        print(f"| `{rt}` | {sum(c.values()):,} | " + ", ".join(f"{s}: {n}" for s, n in sorted(c.items())) + " |")
    print()

    # Shared IPs: successful first logins per IP (carrier-grade NAT)
    logins_per_ip: dict[str, set] = defaultdict(set)
    devices = Counter()
    seen_codes = set()
    for t, ip, method, path, st, ua in app:
        m = re.match(r"^/users/is-valid/([A-Za-z0-9]+)", path)
        if m and st in (200, 304) and method == "GET":
            code = m.group(1).upper()
            logins_per_ip[ip].add(code)
            if code not in seen_codes:
                seen_codes.add(code)
                devices["iPhone/iPad" if re.search(r"iPhone|iPad", ua) else
                        "Android" if "Android" in ua else "Computer/other"] += 1
    sizes = sorted((len(v) for v in logins_per_ip.values()), reverse=True)
    if sizes:
        shared = [s for s in sizes if s >= 2]
        print("**Attendees per IP address** (people logging in from the same public IP, "
              "mostly mobile carriers sharing addresses):\n")
        print(f"- {len(seen_codes)} attendees logged in from {len(sizes)} IP addresses "
              f"(a phone that changed network counts under each IP)")
        print(f"- {sum(shared)} of {sum(sizes)} logins ({100 * sum(shared) / sum(sizes):.0f}%) came from an IP "
              f"shared with at least one other attendee")
        print(f"- Most attendees behind a single IP: **{sizes[0]}**; top 5: {', '.join(map(str, sizes[:5]))}")
        print(f"- Devices at first login: " + ", ".join(f"{k} {v}" for k, v in devices.most_common()) + "\n")

    # Busiest single IP per route and minute vs. the rate limits (OPTIONS preflights excluded)
    per_ip_min: Counter = Counter()
    for t, ip, method, path, st, ua in app:
        if method != "OPTIONS":
            per_ip_min[(ip, route(path), t.replace(second=0))] += 1
    worst: dict[str, int] = {}
    for (ip, rt, _), n in per_ip_min.items():
        worst[rt] = max(worst.get(rt, 0), n)
    limits = {"/users/is-valid/:code": 3000, "/users/is-admin/:code": 3000,
              "/users/rated-movies/:code": 3000, "/ratings/:id": 3000}
    print("**Busiest single IP, requests in one minute** (vs. the limit used at the event; "
          "the first version had 200 for the first three):\n")
    print("| Route | Peak from one IP | Limit |")
    print("|---|---|---|")
    for rt in ["/users/is-valid/:code", "/users/rated-movies/:code", "/ratings/:id",
               "/admin/is-active", "/movies/current", "/ratings/number/:id"]:
        if rt in worst:
            print(f"| `{rt}` | {worst[rt]} | {limits.get(rt, 10000):,} |")
    print()

    ws = [r for r in app if r[3].startswith("/socket.io") and "transport=websocket" in r[3]]
    print(f"**Live connections:** {len(ws):,} WebSocket connections opened "
          f"({sum(1 for r in ws if r[4] == 101):,} accepted), i.e. including reconnects "
          f"when phones locked or switched networks.\n")

    print("Requests per hour (Tunis time):\n")
    print("| Hour | Requests | Votes | Logins |")
    print("|---|---|---|---|")
    hour = defaultdict(Counter)
    for t, ip, method, path, st, ua in app:
        h = t.astimezone(TUNIS).strftime("%H:00")
        hour[h]["req"] += 1
        if method == "POST" and re.match(r"^/ratings/\d+$", path) and st in (200, 201):
            hour[h]["vote"] += 1
        if path.startswith("/users/is-valid/") and st in (200, 304):
            hour[h]["login"] += 1
    for h in sorted(hour):
        print(f"| {h} | {hour[h]['req']:,} | {hour[h]['vote']} | {hour[h]['login']} |")
    print()

    # Backend restarts
    out = base / "home/ubuntu/.pm2/logs/icc-backend-out-0.log"
    if out.exists():
        starts = [l[:19] for l in out.read_text(encoding="utf-8", errors="replace").splitlines()
                  if "successfully started" in l]
        errors = [l for l in out.read_text(encoding="utf-8", errors="replace").splitlines() if " ERROR " in l]
        print(f"**Backend (pm2):** {len(starts)} starts in the log"
              + (f", the last at {starts[-1]} UTC" if starts else "")
              + f"; {len(errors)} error lines.\n")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1], sys.argv[2])

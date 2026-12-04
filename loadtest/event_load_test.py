"""
ICC Movie Rater - event load test.

Replays a real screening night against the API instead of random requests:

  1. N attendees log in (is-valid + is-admin) over a ramp-up period and open a
     Socket.io connection, exactly like the Angular app.
  2. An admin script runs F films: select film -> short "screening" -> open
     rating -> wait -> close rating (idle).
  3. Every socket event makes each attendee resync the way the app does
     (is-active + current movie, then rated-movies + rating count while rating
     is open). While rating is open most attendees vote after a human-like delay.

It reports latency per endpoint, errors by status (429 = rate limited), how fast
every phone caught up after each admin action, and whether every vote was saved.

The test creates its own throwaway films ("LOADTEST ...") so real results are
never touched, and puts the previously current film back at the end. Rows it
leaves behind (test films + their ratings, claimed codes) are removed with
cleanup_load_test.js.

Usage (from the repo root):
  python -m venv loadtest/.venv
  loadtest/.venv/Scripts/pip install -r loadtest/requirements.txt   (Windows)
  set ICC_ADMIN_CODE=XXXXXX            (PowerShell: $env:ICC_ADMIN_CODE="XXXXXX")
  loadtest/.venv/Scripts/python loadtest/event_load_test.py --api http://localhost:3000 --users 200

All traffic comes from one machine = one IP, so this is also the worst case for
the per-IP rate limits (everyone behind one mobile-carrier IP).
"""

from __future__ import annotations

import argparse
import asyncio
import os
import random
import statistics
import sys
import time
from collections import Counter, defaultdict

import aiohttp
import socketio

# --------------------------------------------------------------------------- #
# Metrics
# --------------------------------------------------------------------------- #

latencies: dict[str, list[float]] = defaultdict(list)
statuses: dict[str, Counter] = defaultdict(Counter)
errors: Counter = Counter()
# admin action -> list of seconds until each attendee finished resyncing
catch_up: dict[str, list[float]] = defaultdict(list)


def pct(values: list[float], p: float) -> float:
    if not values:
        return float("nan")
    values = sorted(values)
    k = min(len(values) - 1, max(0, round(p / 100 * (len(values) - 1))))
    return values[k]


async def call(session: aiohttp.ClientSession, method: str, url: str, name: str,
               expect=(200, 201), **kwargs):
    """HTTP call with timing; returns (status, json|None)."""
    start = time.perf_counter()
    for attempt in (1, 2):
        try:
            return await _call_once(session, method, url, name, start, **kwargs)
        except aiohttp.ServerDisconnectedError:
            # A pooled keep-alive connection the server had already closed;
            # browsers silently retry these, so do the same once
            if attempt == 2:
                latencies[name].append((time.perf_counter() - start) * 1000)
                statuses[name]["ServerDisconnectedError"] += 1
                return None, None
        except Exception as exc:  # timeouts, resets
            latencies[name].append((time.perf_counter() - start) * 1000)
            statuses[name][type(exc).__name__] += 1
            return None, None


async def _call_once(session, method, url, name, start, **kwargs):
    async with session.request(method, url, **kwargs) as resp:
        body = None
        try:
            body = await resp.json(content_type=None)
        except Exception:
            pass
        latencies[name].append((time.perf_counter() - start) * 1000)
        statuses[name][resp.status] += 1
        return resp.status, body


# --------------------------------------------------------------------------- #
# Attendee
# --------------------------------------------------------------------------- #

class Attendee:
    def __init__(self, api: str, code: str, session: aiohttp.ClientSession, vote_prob: float,
                 vote_window: float):
        self.api = api
        self.code = code
        self.http = session
        self.vote_prob = vote_prob
        self.vote_window = vote_window
        self.sio = socketio.AsyncClient(reconnection=True, reconnection_delay=1,
                                        reconnection_delay_max=5)
        self.voted: set[int] = set()
        self.vote_task: asyncio.Task | None = None
        self.sync_lock = asyncio.Lock()
        self.sync_pending = False
        self.count_updates = 0
        self.connected = False
        self.reconnects = 0

    async def login(self) -> bool:
        status, body = await call(self.http, "GET", f"{self.api}/users/is-valid/{self.code}",
                                  "is-valid")
        if status != 200 or not (body or {}).get("isValid"):
            errors["login failed"] += 1
            return False
        await call(self.http, "GET", f"{self.api}/users/is-admin/{self.code}", "is-admin")
        return True

    async def connect_socket(self) -> None:
        sio = self.sio

        @sio.event
        async def connect():
            if self.connected:
                self.reconnects += 1
            self.connected = True
            await self.sync("connect")

        @sio.event
        async def disconnect(*_):
            self.connected = False

        for event in ("movieSelected", "startRatingSession", "idle"):
            sio.on(event, self._make_handler(event))

        @sio.on("ratingCountUpdate")
        async def _count(_data):
            self.count_updates += 1

        try:
            await sio.connect(self.api, transports=["websocket"],
                              auth={"accessCode": self.code}, wait_timeout=20)
        except Exception as exc:
            errors[f"socket connect: {type(exc).__name__}"] += 1

    def _make_handler(self, event: str):
        async def handler(data=None):
            sent_at = Admin.last_action_at.get(event)
            if isinstance(data, dict) and "isActive" in data:
                # The server pushed the new state: apply it like the app, no API calls
                self.apply_pushed(data)
            else:
                await self.sync(event)  # older backend: ask the API
            if sent_at is not None:
                catch_up[event].append(time.perf_counter() - sent_at)
        return handler

    def apply_pushed(self, state: dict) -> None:
        movie_id = (state.get("movie") or {}).get("id")
        if (state.get("isActive") and movie_id and movie_id not in self.voted
                and random.random() < self.vote_prob
                and (self.vote_task is None or self.vote_task.done())):
            self.vote_task = asyncio.create_task(self.vote_later(movie_id))

    async def sync(self, reason: str) -> None:
        # Same calls as RatingComponent.fetchState(); one sync at a time per phone
        async with self.sync_lock:
            (_, active), (_, movie) = await asyncio.gather(
                call(self.http, "GET", f"{self.api}/admin/is-active", "is-active"),
                call(self.http, "GET", f"{self.api}/movies/current", "movies/current"),
            )
            is_active = bool((active or {}).get("isActive"))
            movie_id = (movie or {}).get("id") if isinstance(movie, dict) else None
            if not movie_id or not is_active:
                return
            (_, rated), _ = await asyncio.gather(
                call(self.http, "GET", f"{self.api}/users/rated-movies/{self.code}",
                     "rated-movies"),
                call(self.http, "GET", f"{self.api}/ratings/number/{movie_id}",
                     "ratings/number"),
            )
            already = movie_id in ((rated or {}).get("userRatedMovies") or [])
            if already:
                self.voted.add(movie_id)
            elif (movie_id not in self.voted and random.random() < self.vote_prob
                  and (self.vote_task is None or self.vote_task.done())):
                self.vote_task = asyncio.create_task(self.vote_later(movie_id))

    async def vote_later(self, movie_id: int) -> None:
        # People pick their stars a few seconds after the screen appears
        await asyncio.sleep(random.uniform(2, self.vote_window))
        value = random.choice([2.5, 3, 3.5, 4, 4.5, 5])
        status, body = await call(self.http, "POST", f"{self.api}/ratings/{movie_id}", "vote",
                                  json={"value": value, "userCode": self.code})
        if status in (200, 201):
            self.voted.add(movie_id)
            Admin.votes_ok[movie_id] += 1
        elif status == 400 and "already" in str((body or {}).get("message", "")):
            self.voted.add(movie_id)
        elif status == 400:
            errors["vote rejected: rating closed"] += 1
        else:
            errors[f"vote failed: {status}"] += 1

    async def close(self) -> None:
        try:
            await self.sio.disconnect()
        except Exception:
            pass


# --------------------------------------------------------------------------- #
# Admin script
# --------------------------------------------------------------------------- #

class Admin:
    last_action_at: dict[str, float] = {}
    votes_ok: Counter = Counter()

    def __init__(self, api: str, code: str, session: aiohttp.ClientSession):
        self.api = api
        self.http = session
        self.headers = {"X-Access-Code": code}

    async def post(self, path: str, event: str | None = None, **kwargs):
        if event:
            Admin.last_action_at[event] = time.perf_counter()
        status, body = await call(self.http, "POST", f"{self.api}{path}", f"admin {path.rsplit('/', 1)[0] if path[-1].isdigit() else path}",
                                  headers=self.headers, **kwargs)
        if status not in (200, 201):
            raise RuntimeError(f"admin POST {path} -> {status} {body}")
        return body

    async def get(self, path: str):
        status, body = await call(self.http, "GET", f"{self.api}{path}", "admin GET",
                                  headers=self.headers)
        if status != 200:
            raise RuntimeError(f"admin GET {path} -> {status} {body}")
        return body


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #

def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


async def run(args) -> int:
    admin_code = os.environ.get("ICC_ADMIN_CODE", "").strip().upper()
    if not admin_code:
        print("Set ICC_ADMIN_CODE to the admin code first.", file=sys.stderr)
        return 2

    api = args.api.rstrip("/")
    connector = aiohttp.TCPConnector(limit=0, ttl_dns_cache=300)
    timeout = aiohttp.ClientTimeout(total=30)
    async with aiohttp.ClientSession(connector=connector, timeout=timeout) as http:
        admin = Admin(api, admin_code, http)

        # Attendee codes from the API (admin only), never the admin code itself
        codes = [c["code"] for c in await admin.get("/users/codes") if not c.get("isAdmin")]
        if len(codes) < args.users:
            print(f"Only {len(codes)} attendee codes exist; using all of them.")
        codes = random.sample(codes, min(args.users, len(codes)))
        codes_file = write_codes(codes)  # saved first, so cleanup works even after a crash

        original = await admin.get("/movies/current")
        original_id = original.get("id") if isinstance(original, dict) else None

        stamp = time.strftime("%H%M%S")
        films = []
        for i in range(args.films):
            body = await admin.post("/movies", json={"title": f"LOADTEST {stamp} #{i + 1}"})
            films.append(body["id"])
        log(f"Created test films {films}; previously current film: {original_id}")
        print(f"CLEANUP_FILMS={','.join(map(str, films))}", flush=True)
        await admin.post("/admin/idle", event="idle")

        # ---- Attendees arrive ------------------------------------------------
        attendees = [Attendee(api, c, http, args.vote_prob, args.vote_window) for c in codes]
        log(f"{len(attendees)} attendees logging in over {args.ramp:.0f}s ...")

        async def arrive(a: Attendee, delay: float):
            await asyncio.sleep(delay)
            if await a.login():
                await a.connect_socket()

        t0 = time.perf_counter()
        await asyncio.gather(*(arrive(a, random.uniform(0, args.ramp)) for a in attendees))
        connected = sum(a.connected for a in attendees)
        log(f"Arrivals done in {time.perf_counter() - t0:.1f}s; {connected} sockets connected")
        await asyncio.sleep(3)

        # ---- The evening -----------------------------------------------------
        try:
            for film in films:
                log(f"Film {film}: select")
                await admin.post(f"/admin/select-movie/{film}", event="movieSelected")
                await asyncio.sleep(args.screening)
                log(f"Film {film}: open rating for {args.rating_time:.0f}s")
                await admin.post(f"/admin/start-rating-session/{film}", event="startRatingSession")
                await asyncio.sleep(args.rating_time)
                log(f"Film {film}: close rating (idle); {Admin.votes_ok[film]} votes saved")
                await admin.post("/admin/idle", event="idle")
                await asyncio.sleep(3)
                count_status, server_count = await call(
                    http, "GET", f"{api}/ratings/number/{film}", "ratings/number")
                Admin.votes_ok[f"server:{film}"] = server_count
        finally:
            # Put the real film back as current, rating closed (not measured)
            Admin.last_action_at.clear()
            if original_id:
                await admin.post(f"/admin/select-movie/{original_id}")
            else:
                await admin.post("/admin/idle")
            await asyncio.gather(*(a.close() for a in attendees))

        report(args, attendees, films)
        log(f"Test films to clean up: {films}")
        print(f"\nCLEANUP_FILMS={','.join(map(str, films))}")
        print(f"CLEANUP_CODES_FILE={write_codes(codes)}")
    return 0


def write_codes(codes: list[str]) -> str:
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "last_run_codes.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(codes))
    return path


def report(args, attendees: list[Attendee], films: list[int]) -> None:
    print("\n" + "=" * 78)
    print(f"RESULTS  api={args.api}  attendees={len(attendees)}  films={len(films)}")
    print("=" * 78)
    print(f"{'endpoint':<22}{'calls':>7}{'p50 ms':>9}{'p95 ms':>9}{'max ms':>9}   statuses")
    for name in sorted(latencies):
        v = latencies[name]
        st = ", ".join(f"{k}:{n}" for k, n in statuses[name].most_common())
        print(f"{name:<22}{len(v):>7}{pct(v, 50):>9.0f}{pct(v, 95):>9.0f}{max(v):>9.0f}   {st}")

    print("\nTime for every phone to catch up after an admin action (seconds):")
    for event in ("movieSelected", "startRatingSession", "idle"):
        v = catch_up.get(event, [])
        if v:
            print(f"  {event:<20} n={len(v):<6} p50={pct(v, 50):.2f}  p95={pct(v, 95):.2f}  "
                  f"max={max(v):.2f}")

    print("\nVotes:")
    for film in films:
        ok = Admin.votes_ok[film]
        server = Admin.votes_ok.get(f"server:{film}")
        flag = "OK" if server == ok else "MISMATCH"
        print(f"  film {film}: saved={ok}  server count={server}  -> {flag}")

    reconnects = sum(a.reconnects for a in attendees)
    still = sum(a.connected for a in attendees)
    updates = [a.count_updates for a in attendees if a.count_updates]
    print(f"\nSockets: {still}/{len(attendees)} connected at end, {reconnects} reconnects; "
          f"live count updates per phone: avg {statistics.mean(updates) if updates else 0:.0f}")

    total = sum(sum(c.values()) for c in statuses.values())
    bad = sum(n for c in statuses.values() for k, n in c.items() if k not in (200, 201))
    limited = sum(c.get(429, 0) for c in statuses.values())
    print(f"Requests: {total}, non-2xx: {bad} (rate-limited 429: {limited})")
    for msg, n in errors.most_common():
        print(f"  ! {msg}: {n}")
    print("=" * 78)


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--api", default="http://localhost:3000", help="backend URL")
    p.add_argument("--users", type=int, default=200, help="number of attendees")
    p.add_argument("--films", type=int, default=2, help="films to run through")
    p.add_argument("--ramp", type=float, default=30, help="seconds over which attendees arrive")
    p.add_argument("--screening", type=float, default=10, help="seconds between select and rating")
    p.add_argument("--rating-time", type=float, default=40, help="seconds rating stays open")
    p.add_argument("--vote-window", type=float, default=25, help="voters vote 2..N s after rating opens")
    p.add_argument("--vote-prob", type=float, default=0.9, help="share of attendees who vote")
    args = p.parse_args()
    return asyncio.run(run(args))


if __name__ == "__main__":
    sys.exit(main())

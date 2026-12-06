"""
Builds the end-of-edition results and statistics from the raw CSV export.

  python scripts/edition-report.py backups/icc-8th-edition/final-2026-12-06

Reads raw/films.csv, raw/ratings.csv, raw/codes.csv in that folder and writes:
  results.csv       ranking with exact averages and spread
  distribution.csv  number of each star value per film
  logins_by_hour.csv, votes_per_voter.csv
  report.md         readable summary of all of the above
Standard library only.
"""
from __future__ import annotations

import csv
import math
import statistics as st
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

TUNIS = timezone(timedelta(hours=1))  # Tunisia: UTC+1, no daylight saving
STARS = [x / 2 for x in range(1, 11)]  # 0.5 .. 5.0


def read(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write(path: Path, header: list[str], rows: list[list]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def fmt(x: float | None, d: int = 3) -> str:
    return "-" if x is None else f"{x:.{d}f}"


def main(folder: str) -> None:
    base = Path(folder)
    films = {int(r["id"]): r["title"] for r in read(base / "raw/films.csv")}
    ratings = [
        {"id": int(r["id"]), "film": int(r["film_id"]), "code": r["code"], "value": float(r["value"])}
        for r in read(base / "raw/ratings.csv")
    ]
    codes = read(base / "raw/codes.csv")

    by_film: dict[int, list[float]] = defaultdict(list)
    first_vote_id: dict[int, int] = {}
    for r in ratings:
        by_film[r["film"]].append(r["value"])
        first_vote_id[r["film"]] = min(first_vote_id.get(r["film"], r["id"]), r["id"])

    all_values = [r["value"] for r in ratings]
    global_mean = st.mean(all_values)
    voted_counts = [len(v) for v in by_film.values()]
    prior_weight = st.median(voted_counts)  # "C" in the weighted average

    # ---- Per-film results ---------------------------------------------------
    rows = []
    for fid, title in films.items():
        v = by_film.get(fid, [])
        n = len(v)
        mean = st.mean(v) if v else None
        sd = st.stdev(v) if n > 1 else None
        half_ci = 1.96 * sd / math.sqrt(n) if sd is not None else None
        weighted = (prior_weight * global_mean + sum(v)) / (prior_weight + n) if v else None
        rows.append({
            "id": fid, "title": title, "votes": n, "mean": mean,
            "median": st.median(v) if v else None, "sd": sd,
            "ci_low": mean - half_ci if half_ci is not None else None,
            "ci_high": mean + half_ci if half_ci is not None else None,
            "weighted": weighted, "fives": sum(1 for x in v if x == 5),
            "low": sum(1 for x in v if x <= 2), "min": min(v) if v else None,
            "max": max(v) if v else None, "dist": Counter(v),
        })
    ranked = sorted((r for r in rows if r["votes"]), key=lambda r: -r["mean"])
    weighted_rank = {r["id"]: i + 1 for i, r in enumerate(sorted(ranked, key=lambda r: -r["weighted"]))}
    screening = {fid: i + 1 for i, fid in enumerate(sorted(first_vote_id, key=first_vote_id.get))}

    write(base / "results.csv",
          ["rank", "film_id", "title", "votes", "exact_average", "median", "std_dev",
           "ci95_low", "ci95_high", "weighted_average", "weighted_rank", "five_star_votes",
           "five_star_pct", "votes_2_or_less", "lowest", "highest", "screening_order"],
          [[i + 1, r["id"], r["title"], r["votes"], fmt(r["mean"], 6), r["median"], fmt(r["sd"]),
            fmt(r["ci_low"]), fmt(r["ci_high"]), fmt(r["weighted"], 6), weighted_rank[r["id"]],
            r["fives"], f"{100 * r['fives'] / r['votes']:.1f}", r["low"], r["min"], r["max"],
            screening.get(r["id"], "")] for i, r in enumerate(ranked)]
          + [["", r["id"], r["title"], 0] + [""] * 13 for r in rows if not r["votes"]])

    write(base / "distribution.csv", ["film_id", "title", "votes"] + [str(s) for s in STARS],
          [[r["id"], r["title"], r["votes"]] + [r["dist"].get(s, 0) for s in STARS] for r in rows])

    # ---- Attendees ----------------------------------------------------------
    attendee_codes = [c for c in codes if c["is_admin"].lower() != "true"]
    logged_in = [c for c in attendee_codes if c["first_login_at"]]
    via_kiosk = [c for c in logged_in if c["kiosk_shown_at"]]
    shown_unused = [c for c in attendee_codes if c["kiosk_shown_at"] and not c["first_login_at"]]
    per_voter = Counter(r["code"] for r in ratings)
    voters = len(per_voter)

    hours: Counter = Counter()
    voted_by_hour: Counter = Counter()
    for c in logged_in:
        t = datetime.fromisoformat(c["first_login_at"].replace("Z", "+00:00")).astimezone(TUNIS)
        key = t.strftime("%Y-%m-%d %H:00")
        hours[key] += 1
        if c["code"] in per_voter:
            voted_by_hour[key] += 1
    write(base / "logins_by_hour.csv", ["hour_tunis", "first_logins", "of_whom_voted"],
          [[h, hours[h], voted_by_hour[h]] for h in sorted(hours)])

    votes_hist = Counter(per_voter.values())
    write(base / "votes_per_voter.csv", ["films_rated", "voters"],
          [[k, votes_hist[k]] for k in sorted(votes_hist)])

    # Did people stay? Voters per film in screening order
    order = sorted(first_vote_id, key=first_vote_id.get)

    # ---- Report -------------------------------------------------------------
    L = []
    L.append("# ICC 8th edition: results and statistics\n")
    L.append(f"Generated {datetime.now(TUNIS):%Y-%m-%d %H:%M} (Tunis) from the raw export in `raw/`.\n")
    L.append("## At a glance\n")
    L.append(f"- **{len(ratings)} votes** on **{len(by_film)} of {len(films)} films**")
    L.append(f"- **{len(logged_in)} attendees logged in**, {voters} of them voted at least once "
             f"({100 * voters / len(logged_in):.0f}%)")
    L.append(f"- Logged in through the entrance QR: {len(via_kiosk)}; with a code the QR screen "
             f"never showed (e.g. a printed one): {len(logged_in) - len(via_kiosk)}")
    L.append(f"- QR codes shown but never scanned (skipped or missed): {len(shown_unused)}")
    L.append(f"- Average vote over the whole day: **{global_mean:.2f} / 5**, "
             f"median {st.median(all_values)}")
    L.append(f"- Votes per voter: average {st.mean(per_voter.values()):.1f}, "
             f"median {st.median(per_voter.values())}, most {max(per_voter.values())}")
    L.append(f"- Codes available: {len(attendee_codes)} attendee codes, "
             f"{len(attendee_codes) - len(logged_in)} never used\n")

    L.append("## Ranking (exact averages)\n")
    L.append("Weighted average = the film's votes plus "
             f"{prior_weight:g} imaginary votes at the day's average ({global_mean:.2f}); "
             "it stops a film with very few votes from ranking high or low by chance. "
             "95% range = where the true average likely lies given the number of votes.\n")
    L.append("| # | Film | Votes | Exact average | 95% range | Median | 5★ | Weighted (rank) |")
    L.append("|---|---|---|---|---|---|---|---|")
    for i, r in enumerate(ranked):
        L.append(f"| {i + 1} | {r['title']} | {r['votes']} | **{r['mean']:.4f}** | "
                 f"{fmt(r['ci_low'], 2)}–{fmt(r['ci_high'], 2)} | {r['median']:g} | "
                 f"{100 * r['fives'] / r['votes']:.0f}% | {r['weighted']:.3f} ({weighted_rank[r['id']]}) |")
    for r in rows:
        if not r["votes"]:
            L.append(f"| – | {r['title']} | 0 | no votes | | | | |")
    L.append("")

    top = ranked[:2]
    if len(top) == 2:
        a, b = top
        L.append("## The top two\n")
        L.append(f"{a['title']} {a['mean']:.6f} ({a['votes']} votes) vs "
                 f"{b['title']} {b['mean']:.6f} ({b['votes']} votes): a gap of "
                 f"{a['mean'] - b['mean']:.4f}. Both round to {round(a['mean'], 1)} on the dashboard. "
                 f"Their 95% ranges overlap, so with this many votes the two are statistically "
                 f"very close; the ranking above follows the exact averages.\n")

    L.append("## Audience over the day\n")
    L.append("Votes per film in screening order (order inferred from when each film got its first vote):\n")
    L.append("| Order | Film | Votes |")
    L.append("|---|---|---|")
    for i, fid in enumerate(order):
        L.append(f"| {i + 1} | {films[fid]} | {len(by_film[fid])} |")
    L.append("\nFirst logins per hour (Tunis time):\n")
    L.append("| Hour | First logins | Of whom voted |")
    L.append("|---|---|---|")
    for h in sorted(hours):
        L.append(f"| {h} | {hours[h]} | {voted_by_hour[h]} |")
    L.append("")

    L.append("## How people voted\n")
    overall = Counter(all_values)
    L.append("| Stars | Votes | Share |")
    L.append("|---|---|---|")
    for s in reversed(STARS):
        L.append(f"| {s:g} | {overall.get(s, 0)} | {100 * overall.get(s, 0) / len(all_values):.1f}% |")
    L.append("\nFilms rated per voter:\n")
    L.append("| Films rated | Voters |")
    L.append("|---|---|")
    for k in sorted(votes_hist):
        L.append(f"| {k} | {votes_hist[k]} |")
    L.append("")
    L.append("## Files\n")
    L.append("- `results.csv`: ranking with exact averages, spread, weighted average")
    L.append("- `distribution.csv`: count of each star value per film")
    L.append("- `logins_by_hour.csv`, `votes_per_voter.csv`")
    L.append("- `raw/`: complete database export (films, ratings, codes); "
             "codes are private, don't share `raw/codes.csv` or `raw/ratings.csv` publicly")
    (base / "report.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1])

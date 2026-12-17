"""Turn raw events into the dozen things a week worth telling someone.

Rules, in the order they run:
  1. A new venue and its first machines are one item.
  2. A removal and an addition of the same title at one venue is a swap.
  3. What is left is grouped per venue: "added A, B and C", or a rotation
     when a venue both added and removed in the same period.
  4. Condition notes become a status: amber for trouble, green for good news.
  5. Bare confirmations are not news; they are counted in the footer.
Items are ranked so the biggest change at the quietest venue comes first.
"""
import re
import json
from collections import defaultdict

from . import store

DIGESTS = store.DATA / "digests"
ATTRIB = "https://pinballmap.com/map?by_location_id={id}"

EDITIONS = {"pro", "premium", "prem", "le", "limited", "edition", "remake", "special", "classic",
            "ce", "collector's", "collectors", "standard", "se", "sle", "home", "vault", "deluxe", "pin"}
TROUBLE = ["turned off", "switched off", "not working", "isn't working", "broken", "stuck", "dead",
           "out of order", "weak", "doesn't", "does not", "won't", "wont", "issue", "problem", "fault",
           "sticky", "unplayable", "no sound", "no display", "reset", "tilt", "missing", "off ", " off",
           "credit dot", "ball search", "needs", "cracked", "flaky", "intermittent", "not playable",
           "display only", "unplugged", "coin mech", "coinmech", "eating"]
GOOD = ["fixed", "repaired", "working", "plays great", "plays well", "playing great", "great condition",
        "good condition", "excellent", "back on", "all good", "no issues", "no problems", "fine now",
        "mint", "waxed", "cleaned", "new rubbers", "fully", "perfect"]


def base_title(name):
    """'Cactus Canyon (Remake Special)' and 'Cactus Canyon' are the same title."""
    t = re.sub(r"\([^)]*\)", " ", name or "").lower()
    words = [w for w in re.findall(r"[a-z0-9']+", t) if w not in EDITIONS]
    return " ".join(words)


# "Do not play until fixed", "needs to be repaired", "isn't working": the good word is there, the good news is not.
_PENDING = re.compile(
    r"\b(?:until|till|unless|once|when|if|needs?(?: to be| to get)?|needing|should be|must be|hasn'?t been|has not been|not been|"
    r"not yet|not|isn'?t|aren'?t|wasn'?t|wasnt|isnt|never|gets? it|trying to get it)\s+"
    r"(?:it'?s\s+|it is\s+|this is\s+|they'?re\s+|been\s+|properly\s+|fully\s+|really\s+)*(?:fixed|repaired|working|cleaned|waxed)\b"
    r"|\b(?:to be|will be|be)\s+(?:fixed|repaired|cleaned|waxed)\b"
    r"|\bneeds?\s+(?:new rubbers|a clean|cleaning)\b")
# "No issues", "can't fault it", "didn't notice any problems": the trouble word is there, the trouble is not.
_CLEAR = re.compile(
    r"\b(?:no|without|zero|not any|n'?t (?:notice|noticed|see|seen|find|found|have|had) any|never (?:had|seen) any|can'?t|cannot|couldn'?t|"
    r"could not|n'?t have the|previous|earlier|past)\s+(?:\w+\s+){0,2}?(?:issues?|problems?|faults?)\b")
_SEEMS = re.compile(r"\b(?:seems?|seemed|appears?|appeared|looks?) to be (working|fixed)\b")
_STOP = ("do not play", "don't play", "dont play", "not playable", "unplayable", "turned off", "not working", "broken", "dead")
_BUT = re.compile(r"\b(?:but|however|although|though|except|apart from|other than|still|unfortunately)\b")


def status_of(comment):
    """Green only for a note that is plainly good news. A note that says both ("plays well, but the left
    ramp sticks") is neither a fault report nor good news, so it stays a plain note."""
    text = " " + (comment or "").lower().replace("\u2019", "'") + " "
    text = _SEEMS.sub(r"\1", text)
    good = any(g in _PENDING.sub(" ", text) for g in GOOD)
    cleared = _CLEAR.sub(" ", text)
    bad = any(t in cleared for t in TROUBLE) or bool(_PENDING.search(text))
    if good and not bad:
        return "green"
    if bad and not good:
        return "amber"
    if not good:
        return "note"
    if any(t in cleared for t in _STOP):
        return "amber"
    return "note" if _BUT.search(text) else "green"


def _label(e):
    return e["machine"]


def _same_machine(a, b):
    """The very same listing: one Pinball Map machine id, or failing that one full name, edition and all."""
    if a.get("machine_id") and b.get("machine_id"):
        return a["machine_id"] == b["machine_id"]
    return a["machine"] == b["machine"]


_FLAG = [(re.compile(r"\((?:LE|Limited Edition)\b", re.I), "Limited Edition"),
         (re.compile(r"\((?:CE|Collector'?s Edition)\b", re.I), "Collector's Edition"),
         (re.compile(r"\(Premium\b", re.I), "Premium")]
_YEAR = re.compile(r"(\d{4})\)\s*$")


def flags(name, this_year=None):
    """What makes a machine worth the drive: a rarer edition, or a new game."""
    import datetime as _dt
    this_year = this_year or _dt.date.today().year
    out = [label for rx, label in _FLAG if rx.search(name or "")][:1]
    m = _YEAR.search(name or "")
    if m and int(m.group(1)) >= this_year - 1:
        out.append("New release")
    return out


def _ids(evs):
    return {e["machine"]: e["machine_id"] for e in evs if e.get("machine_id")}


LOOKBACK_DAYS = 30      # how far back a machine's last move at a venue still explains this week's


def _key(e):
    return (str(e["location_id"]), e.get("machine_id") or e["machine"])


def _days_between(earlier, later):
    import datetime as _dt
    return (_dt.date.fromisoformat(later) - _dt.date.fromisoformat(earlier)).days


def build(events, history=()):
    """The week's changes, venue by venue. `history` is what happened before the week began; it is only
    used to recognise a correction: a machine put back soon after it was taken off never really left,
    and an edition swapped soon after it was added was listed wrongly the first time."""
    by_venue = defaultdict(list)
    for e in sorted(events, key=lambda e: e["id"]):
        by_venue[str(e["location_id"])].append(e)
    items, confirmations = [], 0
    prior = {}                                  # a machine's latest earlier move at a venue
    for e in sorted(history, key=lambda e: e["id"]):
        if e["type"] in ("machine_added", "machine_removed") and e.get("machine"):
            prior[_key(e)] = e

    def recent(e, kind):
        p = prior.get(_key(e))
        return p if p and p["type"] == kind and 0 <= _days_between(p["date"], e["date"]) <= LOOKBACK_DAYS else None

    for lid, evs in by_venue.items():
        venue = {"location_id": evs[0]["location_id"], "location_name": evs[0]["location_name"],
                 "city": evs[0]["city"], "link": ATTRIB.format(id=evs[0]["location_id"]),
                 "lat": evs[0].get("lat"), "lon": evs[0].get("lon")}
        kinds = defaultdict(list)
        for e in evs:
            kinds[e["type"]].append(e)
        confirmations += len(kinds["venue_confirmed"])

        ids = _ids(evs)
        venue["ids"] = ids
        if kinds["venue_added"]:
            items.append({**venue, "kind": "new_venue", "rank": 0, "date": kinds["venue_added"][0]["date"],
                          "machines": [_label(e) for e in kinds["machine_added"]],
                          "by": sorted({e["user"] for e in kinds["venue_added"] + kinds["machine_added"] if e["user"]})})
            kinds["machine_added"] = []
        added, removed = list(kinds["machine_added"]), list(kinds["machine_removed"])
        for r in list(removed):                # the same machine taken off and put back is a listing fix, not news
            for a in list(added):
                if _same_machine(r, a):
                    removed.remove(r)
                    added.remove(a)
                    break
        back = [a for a in added if recent(a, "machine_removed")]
        if back:                               # put back soon after being taken off: it is still here, not newly landed
            items.append({**venue, "kind": "returned", "rank": 3.5, "date": max(a["date"] for a in back),
                          "machines": [_label(a) for a in back],
                          "gone_since": min(recent(a, "machine_removed")["date"] for a in back),
                          "by": sorted({a["user"] for a in back if a["user"]})})
            added = [a for a in added if a not in back]
        for r in list(removed):
            for a in list(added):
                if base_title(r["machine"]) == base_title(a["machine"]):
                    item = {**venue, "kind": "swap", "rank": 2, "date": a["date"],
                            "out": _label(r), "in": _label(a), "by": sorted({x for x in (a["user"], r["user"]) if x})}
                    if recent(r, "machine_added"):     # the edition that arrived days ago was the wrong one
                        item.update(correction=True, rank=3.6)
                    items.append(item)
                    removed.remove(r)
                    added.remove(a)
                    break
        by = sorted({e["user"] for e in added if e["user"]})
        if added and removed:                  # a rotation: one line, in and out together
            items.append({**venue, "kind": "rotation", "rank": 3 - min(len(added), 3) * 0.1,
                          "date": max(e["date"] for e in added + removed),
                          "machines": [_label(e) for e in added], "out": [_label(e) for e in removed], "by": by})
        elif added:
            items.append({**venue, "kind": "added", "rank": 3 - min(len(added), 3) * 0.1, "date": max(e["date"] for e in added),
                          "machines": [_label(e) for e in added], "by": by})
        elif removed:
            items.append({**venue, "kind": "removed", "rank": 4, "date": max(e["date"] for e in removed),
                          "machines": [_label(e) for e in removed], "by": sorted({e["user"] for e in removed if e["user"]})})

        latest = {}
        for c in sorted(kinds["condition"], key=lambda e: e["id"]):
            latest[c["machine_id"]] = c         # keep the newest note per machine
        last_move = {}                          # a note about a machine since taken off the listing is about nothing
        for m in sorted(kinds["machine_added"] + kinds["machine_removed"], key=lambda e: e["id"]):
            last_move[m.get("machine_id")] = m["type"]
        for c in latest.values():
            if last_move.get(c["machine_id"]) == "machine_removed":
                continue
            s = status_of(c["comment"])
            items.append({**venue, "kind": "condition", "status": s, "rank": 5 if s == "amber" else 6,
                          "date": c["date"], "machine": _label(c), "comment": c["comment"], "user": c["user"],
                          "by": [c["user"]] if c["user"] else []})

    for i in items:
        arriving = i.get("machines", []) if i["kind"] in ("new_venue", "added", "rotation") else \
            [i["in"]] if i["kind"] == "swap" else []
        i["flags"] = {n: flags(n) for n in arriving if flags(n)}
        if i["flags"]:
            i["rank"] -= 0.05
    items.sort(key=lambda i: (i["rank"], i["location_name"]))
    return {"items": items, "confirmations": confirmations}


def _venue_md(i):
    where = f" in {i['city']}" if i["city"] and i["city"].lower() not in i["location_name"].lower() else ""
    return f"[{i['location_name']}]({i['link']}){where}"


def _join(names):
    names = list(names)
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


def to_markdown(digest, label, period):
    lines = [f"# Pinball changes: {label}, {period}", ""]
    if not digest["items"]:
        lines.append("Nothing changed on the map.")
    for i in digest["items"]:
        v = _venue_md(i)
        if i["kind"] == "new_venue":
            what = f" with {_join(i['machines'])}" if i["machines"] else ""
            lines.append(f"- **New venue:** {v}{what}.")
        elif i["kind"] == "swap" and i.get("correction"):
            lines.append(f"- **Correction:** {v} has {i['in']}, not {i['out']}.")
        elif i["kind"] == "swap":
            lines.append(f"- **Swap:** {v} replaced {i['out']} with {i['in']}.")
        elif i["kind"] == "returned":
            lines.append(f"- **Back on the map:** {v} still has {_join(i['machines'])}; taken off the listing on {i['gone_since']}.")
        elif i["kind"] == "added":
            n = len(i["machines"])
            head = "**New machine:**" if n == 1 else f"**{n} new machines:**"
            who = f" (thanks {_join(i['by'])})" if i.get("by") else ""
            lines.append(f"- {head} {v} added {_join(i['machines'])}.{who}")
        elif i["kind"] == "rotation":
            who = f" (thanks {_join(i['by'])})" if i.get("by") else ""
            lines.append(f"- **Rotation:** {v} brought in {_join(i['machines'])} and moved out {_join(i['out'])}.{who}")
        elif i["kind"] == "removed":
            n = len(i["machines"])
            head = "**Gone:**" if n == 1 else f"**{n} gone:**"
            lines.append(f"- {head} {v} removed {_join(i['machines'])}.")
        elif i["kind"] == "condition":
            flag = {"amber": "Needs a tech", "green": "Good news", "note": "Note"}[i["status"]]
            who = f" ({i['user']})" if i["user"] else ""
            lines.append(f"- **{flag}:** {i['machine']} at {v}: \"{i['comment']}\"{who}")
    lines += ["", f"Lineups confirmed unchanged at {digest['confirmations']} venue{'s' if digest['confirmations'] != 1 else ''}.",
              "", "Data from [Pinball Map](https://pinballmap.com), CC BY-SA 4.0. "
              "Each venue link opens its Pinball Map listing, where you can update it."]
    return "\n".join(lines) + "\n"


def save(area, day, digest, markdown):
    folder = DIGESTS / area
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{day}.md").write_text(markdown, encoding="utf-8")
    (folder / f"{day}.json").write_text(json.dumps(digest, indent=1), encoding="utf-8")
    return folder / f"{day}.md"

"""Build the public website into dist/.

  /                       this week, every state, Victoria first
  /zone/<key>/            one zone, the last four weeks
  /issues/                every email issue
  /issues/<date>/         one issue, as sent
  /about/                 what this is and where the data comes from
  /feed.xml               the issues as an Atom feed

Every venue links to its Pinball Map listing. Nothing here helps anyone find
somewhere to play; it says what changed, and sends people to Pinball Map to
look and to update.
"""
import datetime as dt
import html
import json
import re
import pathlib
import shutil

from . import mail, areas, digest, ifpa, issue, podcasts, render, store
from .config import ROOT, SITE

DIST = ROOT / "dist"
CSS_VERSION = __import__("hashlib").sha1((ROOT / "static" / "style.css").read_bytes()).hexdigest()[:8]
LAP_VERSION = __import__("hashlib").sha1(b"".join((ROOT / "static" / f).read_bytes() for f in ("lap.js", "lap-ui.js"))).hexdigest()[:8]
TABLE_VERSION = __import__("hashlib").sha1(b"".join((ROOT / "static" / f).read_bytes() for f in ("table.js", "table-ui.js"))).hexdigest()[:8]
e = html.escape
FONTS = ("https://fonts.googleapis.com/css2?family=Doto:wght@900"
         "&family=Instrument+Sans:wght@400;600;700&family=Barlow+Condensed:wght@600;700&display=swap")
FAVICON = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E"
           "%3Ccircle cx='16' cy='16' r='13' fill='%23ff7a1a'/%3E%3Ccircle cx='11.5' cy='11.5' r='3.5' "
           "fill='%23fff' fill-opacity='.75'/%3E%3C/svg%3E")


def u(path):
    return SITE["base_path"] + path


def absolute(path):
    return SITE["base_url"] + path


# ---------- pieces ----------

# machine id and full name -> the machine's page slug; filled in by build() before any page is written
MACHINE_PAGES = {"ids": {}, "names": {}}
VENUE_PAGES = {}            # location id -> slug, for the venues that have a page of their own
VENUE_PAGE_DAYS = 365       # a venue has a page while something has changed there in the last year
VENUE_INDEX_DAYS = 90       # and is on the venues index while something has changed in the last three months
FAULT_DAYS = 120            # a fault report older than this is too stale to call open
# Pinball Map venue id -> [(machine name, image, slug)] for machines that landed there in the last year
# and have not left since; filled in by build()
VENUE_ARRIVALS = {}
MASTHEAD = {"dmd": ""}   # the score and ticker under the wordmark, the same on every page
# Pinball Map machine id (as a string) -> catalogue record with the OPDB image; filled in by build()
CATALOGUE = {}


def venue_arrivals(events, catalogue, until, days=365):
    since = (dt.date.fromisoformat(until) - dt.timedelta(days=days)).isoformat()
    last = {}
    for ev in sorted(events.values(), key=lambda ev: (ev["date"], ev["id"])):
        if ev["type"] in ("machine_added", "machine_removed") and ev.get("machine_id") and ev.get("location_id"):
            last[(ev["location_id"], ev["machine_id"])] = ev
    out = {}
    for (vid, mid), ev in last.items():
        if ev["type"] != "machine_added" or ev["date"] < since:
            continue
        img = (catalogue.get(str(mid)) or {}).get("img")
        if img:
            out.setdefault(vid, []).append((ev["date"], ev["machine"], img, MACHINE_PAGES["ids"].get(mid)))
    return {vid: [x[1:] for x in sorted(v, reverse=True)[:4]] for vid, v in out.items()}


def machine_page_for(name, item=None):
    mid = ((item or {}).get("ids") or {}).get(name)
    slug = MACHINE_PAGES["ids"].get(mid) if mid else None
    return slug or MACHINE_PAGES["names"].get(name)


def machine(name, item=None):
    title, maker = render.split_machine(name)
    tail = f' <span class="mk">({e(maker)})</span>' if maker else ""
    slug = machine_page_for(name, item)
    label = (f'<a class="m" href="{u("/machines/" + slug + "/")}">{e(title)}</a>' if slug
             else f'<span class="m">{e(title)}</span>')
    return f'{label}{tail}'


def machines(names, item=None):
    return render.join(machine(n, item) for n in names)


def what(item):
    k = item["kind"]
    if k == "new_venue":
        return f"New to the map with {machines(item['machines'], item)}." if item["machines"] else "New to the map."
    if k == "swap" and item.get("correction"):
        return f"Now listed as {machine(item['in'], item)}, not {machine(item['out'], item)}."
    if k == "swap":
        return f"Swapped {machine(item['out'], item)} for {machine(item['in'], item)}."
    if k == "returned":
        return (f"{machines(item['machines'], item)} still here. Taken off the listing on "
                f"{e(render.day(item['gone_since']))}, now back.")
    if k == "rotation":
        return (f'<span class="io"><b>In</b>{machines(item["machines"], item)}</span>'
                f'<span class="io"><b>Out</b>{machines(item["out"], item)}</span>')
    if k == "added":
        return f"Added {machines(item['machines'], item)}."
    if k == "removed":
        return f"Removed {machines(item['machines'], item)}."
    return f'{machine(item["machine"], item)}<blockquote class="said">{e(item["comment"])}</blockquote>'


def art_strip(item, limit=6):
    """Backglass tiles for the machines a change mentions, the arrivals first."""
    if not SITE.get("machine_art") or not CATALOGUE:
        return ""
    k = item["kind"]
    if k == "swap":
        names = [(item["in"], False), (item["out"], True)]
    elif k == "condition":
        names = [(item["machine"], False)]
    else:
        gone = k == "removed"
        names = ([(n, gone) for n in item.get("machines") or []] + [(n, True) for n in item.get("out") or []])
    ids = item.get("ids") or {}
    tiles, seen = [], set()
    for name, leaving in names:
        mid = ids.get(name)
        img = (CATALOGUE.get(str(mid)) or {}).get("img") if mid else None
        if not img or img in seen:
            continue
        seen.add(img)
        slug = machine_page_for(name, item)
        cls = ' class="out"' if leaving else ""
        pic = f'<img src="{e(img)}" alt="{e(name)}" width="72" height="45" loading="lazy" decoding="async">'
        tiles.append(f'<a{cls} href="{u("/machines/" + slug + "/")}" title="{e(name)}">{pic}</a>' if slug
                     else f'<span{cls} title="{e(name)}">{pic}</span>')
        if len(tiles) == limit:
            break
    return f'<div class="art">{"".join(tiles)}</div>' if tiles else ""


def change(item):
    city = render.where(item)
    city_html = f' <span class="city">{e(city)}</span>' if city else ""
    by = item.get("by") or []
    credit = f" · via {e(render.join(by))}" if by else ""
    vslug = VENUE_PAGES.get(item.get("location_id"))
    pbm = f'<a href="{e(item["link"])}" title="See or update this listing at Pinball Map">'
    name = (f'<a href="{u("/venues/" + vslug + "/")}">{e(item["location_name"])}</a>' if vslug
            else f'{pbm}{e(item["location_name"])}</a>')
    return (f'<li class="change"><span class="tag {render.tone(item)}">{e(render.label(item))}</span>'
            f'<div><div class="venue">{name}{city_html}</div>'
            f'<div class="what">{what(item)}</div>{art_strip(item)}</div>'
            f'<div class="meta">{e(render.day(item["date"]))}{credit}</div></li>')


def zone_block(z, heading_link=True, when=True, more=False, tucked=False):
    title = (f'<a href="{u("/zone/" + z["zone"] + "/")}">{e(z["label"])}</a>' if heading_link else e(z["label"]))
    when_html = f'<span class="when">{e(render.span(z["since"], z["until"]))}</span>' if when else ""
    if z["items"]:
        body = '<ul class="changes">' + "".join(change(i) for i in z["items"]) + "</ul>"
    else:
        body = '<p class="quiet">Nothing changed on the map.</p>'
    conf = ""                                   # confirmations are counted in the data, not shown: a line about nothing happening
    more_html = (f'<p class="more"><a href="{u("/zone/" + z["zone"] + "/")}">The past month in {e(short(z["zone"]))}</a></p>'
                 if more else "")
    tuck = " data-quiet hidden" if tucked else ""     # a quiet state on the home page: there, but only shown when picked
    return (f'<section class="zone" id="{e(z["zone"])}"{tuck}><header><h2>{title}</h2>{when_html}</header>'
            f"{body}{conf}{more_html}</section>")


def comp_row(c, show_zone=True):
    kind = render.comp_kind(c)
    kind_html = f' <span class="pill">{e(kind)}</span>' if kind else ""
    sub = f' <span class="city">{e(c["event"])}</span>' if c["event"] else ""
    venue = e(c["venue"])
    if c.get("pbm_id"):
        pbm = (f'<a href="https://pinballmap.com/map?by_location_id={c["pbm_id"]}" '
               'title="See the machines here on Pinball Map">')
        vslug = VENUE_PAGES.get(c["pbm_id"])
        if vslug:                                 # the venue's page here first; its listing leads that page
            venue = f'<a href="{u("/venues/" + vslug + "/")}">{venue}</a>'
        else:
            venue = f'{pbm}{venue}</a>'
    where = ", ".join(x for x in (venue, e(c["city"])) if x)
    st = c["zone"] or "other"
    zone = f' <span class="st st-{e(st)}">{e(short(c["zone"]) if c["zone"] else "Elsewhere")}</span>' if show_zone else ""
    more = f' · <a href="{e(c["website"])}">Event page</a>' if c["website"] else ""
    fmt = f'<span class="d">{e(c["format"])}</span>' if c["format"] else ""
    strip = ""
    landed = VENUE_ARRIVALS.get(c.get("pbm_id")) if SITE.get("machine_art") else None
    if landed:
        tiles = "".join(
            (f'<a href="{u("/machines/" + slug + "/")}" title="{e(name)}">' if slug else f'<span title="{e(name)}">')
            + f'<img src="{e(img)}" alt="{e(name)}" width="64" height="40" loading="lazy" decoding="async">'
            + ("</a>" if slug else "</span>") for name, img, slug in landed)
        strip = f'<div class="landed"><span class="lbl">Landed here lately</span><div class="tiles">{tiles}</div></div>'
    photo = (f'<img class="cphoto" src="{e(c["photo"])}" alt="" width="72" height="72" loading="lazy">'
             if c.get("photo") else "")
    state_attr = f' data-state="{e(st)}"' if show_zone else ""   # the colour strip only where states mix
    return (f'<li class="comp{" has-photo" if photo else ""}"{state_attr}>'
            f'<span class="when">{e(render.comp_when(c))}</span>{photo}<div>'
            f'<a class="cname" href="{e(c["link"])}">{e(c["name"])}</a>{kind_html}{sub}'
            f'<div class="cwhere">{where}{zone}{more}</div>{fmt}{strip}</div></li>')


def comps_block(comps, since, until, title, empty, link=True):
    rows = "".join(comp_row(c, show_zone=False) for c in comps)
    body = f'<ul class="comps">{rows}</ul>' if comps else f'<p class="quiet">{e(empty)}</p>'
    more = (f'<p class="more"><a href="{u("/comps/")}">The comps calendar for Australia, and how to add it '
            f'to your own calendar</a></p>' if link else "")
    return (f'<section class="zone comps-zone"><header><h2>{e(title)}</h2>'
            f'<span class="when">{e(render.short_span(since, until))}</span></header>{body}{more}</section>')


STATE_ORDER = ["vic", "nsw", "qld", "sa", "wa", "tas", "nt"]


def _month_grid(year, month, comps_by_day, today):
    import calendar
    cal = calendar.Calendar(firstweekday=0)
    rows = []
    for week in cal.monthdatescalendar(year, month):
        if week[-1] < today:                      # a week that is over has nothing left to show
            continue
        cells = []
        for d in week:
            iso = d.isoformat()
            if d.month != month:
                cells.append('<td class="out"></td>')
                continue
            todays = comps_by_day.get(iso, [])
            cls = " past" if d < today else (" today" if d == today else "")
            marks = "".join(f'<a class="ev st-{e(c["zone"] or "other")}" data-state="{e(c["zone"] or "other")}" '
                            f'href="#d-{iso}" title="{e(c["name"])}"><span>{e(c["name"])}</span></a>' for c in todays)
            extra = '<span class="more-ev"></span>' if todays else ""
            num = (f'<a class="num" href="#d-{iso}">{d.day}</a>' if todays else f'<span class="num">{d.day}</span>')
            cells.append(f'<td class="day{cls}{" has" if todays else ""}" data-iso="{iso}">{num}<div class="evs">{marks}{extra}</div></td>')
        rows.append("<tr>" + "".join(cells) + "</tr>")
    head = "".join(f'<th scope="col"><span class="long">{n}</span><span class="short">{n[0]}</span></th>'
                   for n in ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"))
    title = dt.date(year, month, 1).strftime("%B %Y")
    return (f'<section class="month"><h2>{title}</h2><table class="cal"><thead><tr>{head}</tr></thead>'
            f'<tbody>{"".join(rows)}</tbody></table></section>')


def comps_page(comps, on):
    until = on + dt.timedelta(days=ifpa.DAYS_AHEAD)
    by_day, counts = {}, {}
    for c in comps:
        d0 = max(dt.date.fromisoformat(c["start"]), on)
        d1 = min(dt.date.fromisoformat(c["end"] or c["start"]), d0 + dt.timedelta(days=3))
        d = d0
        while d <= d1:                          # multi-day events mark each day, up to four
            by_day.setdefault(d.isoformat(), []).append(c)
            d += dt.timedelta(days=1)
        counts[c["zone"] or "other"] = counts.get(c["zone"] or "other", 0) + 1
    months, y, m = [], on.year, on.month
    while (y, m) <= (until.year, until.month):
        months.append(_month_grid(y, m, by_day, on))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    states = [z for z in STATE_ORDER if counts.get(z)]
    chips = (f'<button type="button" data-pick="" aria-pressed="true">All <span class="n">{len(comps)}</span></button>'
             + "".join(f'<button type="button" data-pick="{z}" aria-pressed="false"><i class="sw st-{z}"></i>'
                       f'{e(short(z))} <span class="n">{counts[z]}</span></button>' for z in states))
    days = []
    for iso in sorted(by_day):
        cs = by_day[iso]
        if iso != max(cs[0]["start"], on.isoformat()) and all(iso != max(c["start"], on.isoformat()) for c in cs):
            continue                              # continuing days show in the grid, not as list headings
        starting = [c for c in cs if max(c["start"], on.isoformat()) == iso]
        days.append(f'<section class="dayblock" id="d-{iso}"><h3>{e(render.long_day(iso).rsplit(" ", 1)[0])}</h3>'
                    f'<ul class="comps">{"".join(comp_row(c) for c in starting)}</ul></section>')
    base = SITE["base_url"]
    feed_links = "".join(f'<li><a class="sub st-{z}-b" href="webcal://{e(base.split("://", 1)[1])}/comps/{z}.ics">'
                         f'<i class="sw st-{z}"></i>{e(areas.LABELS[z])}</a></li>' for z in states)
    feeds = (f'<section class="feeds"><h2>Put the comps in your own calendar</h2>'
             '<p>Subscribe once and every IFPA comp in your state shows up in your phone\'s calendar, '
             'kept up to date each day. Tap your state:</p>'
             f'<ul class="feedlist">{feed_links}<li><a class="sub" href="webcal://{e(base.split("://", 1)[1])}/comps/all.ics">'
             'All of Australia</a></li></ul>'
             '<details><summary>Using Google Calendar on a computer?</summary><p>In Google Calendar choose '
             '<b>Other calendars</b>, then <b>From URL</b>, and paste your state\'s address:</p><ul class="urls">'
             + "".join(f'<li><code>{e(base)}/comps/{z}.ics</code></li>' for z in states + ["all"]) +
             '</ul></details></section>')
    if not comps:
        body = ('<p class="quiet">No upcoming IFPA events are listed yet. '
                'They appear here as directors add them to the IFPA calendar.</p>')
    else:
        body = (f'<div class="state-pick" id="calendar" role="group" aria-label="Show comps in">{chips}</div>'
                '<p class="cal-hint">One dot per comp, coloured by state. Tap a day.</p>'
                f'<div class="months dots">{"".join(months)}</div>'
                f'<div class="agenda">{"".join(days)}</div>'
                '<p class="quiet" id="none-here" hidden>No IFPA comps listed here in the next two months.</p>'
                f'{feeds}'
                '<script>(function(){var d=new Date(),iso=d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);'
                'document.querySelectorAll("td.day[data-iso]").forEach(function(td){var i=td.dataset.iso;'
                'td.classList.toggle("past",i<iso);td.classList.toggle("today",i===iso)});'
                # weeks that are over, and a month with none left, drop out even if this page was built yesterday
                'document.querySelectorAll(".cal tbody tr").forEach(function(tr){var d=[].slice.call(tr.querySelectorAll("td.day"));'
                'if(d.length&&d.every(function(td){return td.classList.contains("past")}))tr.hidden=true});'
                'document.querySelectorAll(".month").forEach(function(m){if(!m.querySelector("tbody tr:not([hidden])"))m.hidden=true});'
                'document.querySelectorAll(".dayblock").forEach(function(b){if(b.id.slice(2)<iso)b.remove()});})();</script>'
                '<script>(function(){var bs=[].slice.call(document.querySelectorAll("[data-pick]"));'
                'function pick(s){bs.forEach(function(b){b.setAttribute("aria-pressed",String(b.dataset.pick===s))});'
                'document.querySelectorAll(".comp[data-state],.ev[data-state]").forEach(function(x){x.hidden=!!s&&x.dataset.state!==s});'
                'var any=false;document.querySelectorAll(".dayblock").forEach(function(d){var v=!!d.querySelector(".comp:not([hidden])");d.hidden=!v;any=any||v});'
                'document.getElementById("none-here").hidden=any;'
                'document.querySelector(".months").classList.toggle("dots",!s);'
                'cap();try{localStorage.setItem("comps-state",s)}catch(e){}}'
                'function cap(){var lim=matchMedia("(max-width:700px)").matches||document.querySelector(".months.dots")?6:4;'
                'document.querySelectorAll("td.day").forEach(function(td){var v=[].slice.call(td.querySelectorAll(".ev:not([hidden])"));'
                'v.forEach(function(x,i){x.classList.toggle("over",i>=lim)});var m=td.querySelector(".more-ev");'
                'if(m)m.textContent=v.length>lim?"+"+(v.length-lim):"";td.classList.toggle("has",v.length>0)})}'
                'cap();addEventListener("resize",cap);'
                'bs.forEach(function(b){b.addEventListener("click",function(){pick(b.dataset.pick)})});'
                'var q=(location.search.match(/state=(\\w+)/)||[])[1],s0=q;if(s0===undefined){try{s0=localStorage.getItem("comps-state")}catch(e){}}'
                'if(s0&&bs.some(function(b){return b.dataset.pick===s0}))pick(s0);})();</script>')
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Comps</p>'
           '<p class="lede">Every IFPA-sanctioned tournament and league in Australia for the next two months.'
           '<small>From the IFPA calendar, updated every morning, with venues matched to Pinball Map so you can see '
           'what you\'ll be playing. Running a comp that is not here? Add it to the IFPA calendar and it appears the next day. '
           f'Festivals and expos have <a href="{u("/festivals/")}">their own page</a>.</small></p>')
    dmd = display(len(comps), plural(len(comps), "comp"), "next two months", [comp_line(c) for c in comps])
    return page("Pinball comps in Australia", body, path="/comps/", structured=comps_ld(comps),
                description="Upcoming pinball tournaments and leagues across Australia, by month and state.",
                box_extra=box, current="comps", dmd=dmd)


def _mins(m):
    if not m:
        return ""
    return f"{m // 60} hr {m % 60} min" if m >= 60 else f"{m} min"


def episode_row(ep, shows, show_name=True):
    show = shows.get(ep["show"], {})
    who = f'<span class="show">{e(show.get("name", ""))}</span>' if show_name else ""
    meta = " · ".join(x for x in (render.day(ep["date"]), _mins(ep.get("minutes"))) if x)
    summary = f'<p class="sum">{e(ep["summary"])}</p>' if ep.get("summary") else ""
    img = ep.get("image") or show.get("image")
    art = (f'<a class="eart" href="{e(ep["link"])}" tabindex="-1" aria-hidden="true">'
           f'<img src="{e(img)}" alt="" width="72" height="72" loading="lazy" decoding="async"></a>' if img else "")
    return (f'<li class="ep{" has-art" if art else ""}" data-show="{e(ep["show"])}">{art}<div>{who}'
            f'<a class="etitle" href="{e(ep["link"])}">{e(ep["title"])}</a>'
            f'<span class="d">{e(meta)}</span>{summary}</div></li>')


def podcasts_page(data):
    shows = {sh["key"]: sh for sh in data.get("shows", [])}
    cards = []
    for sh in data.get("shows", []):
        n = sum(1 for ep in data.get("episodes", []) if ep["show"] == sh["key"])
        follow = [f'<a href="{e(sh["link"])}">Website</a>' if sh.get("link") else "",
                  f'<a href="{e(sh["apple"])}">Apple Podcasts</a>' if sh.get("apple") else "",
                  f'<a href="{e(sh["spotify"])}">Spotify</a>' if sh.get("spotify") else "",
                  f'<a href="{e(sh["feed"])}">RSS</a>']
        img = (f'<img src="{e(sh["image"])}" alt="" width="120" height="120" loading="lazy">' if sh.get("image") else "")
        cards.append(f'<article class="show-card">{img}<div><h2>{e(sh["name"])}</h2>'
                     f'<p>{e(sh.get("about", ""))}</p><p class="follow">{" · ".join(x for x in follow if x)}'
                     f'<span class="n"> · {n} episodes</span></p></div></article>')
    picks = ""
    if len(shows) > 1:
        picks = ('<div class="ed-pick" role="group" aria-label="Show"><span class="lbl">Show</span>'
                 '<button type="button" data-sh="" aria-pressed="true">Both</button>'
                 + "".join(f'<button type="button" data-sh="{e(k)}" aria-pressed="false">{e(v["name"])}</button>'
                           for k, v in shows.items()) + "</div>")
    eps = "".join(episode_row(ep, shows) for ep in data.get("episodes", []))
    script = ('<script>(function(){var b=[].slice.call(document.querySelectorAll("button[data-sh]"));'
              'b.forEach(function(x){x.addEventListener("click",function(){var s=x.dataset.sh;'
              'b.forEach(function(y){y.setAttribute("aria-pressed",String(y===x))});'
              'document.querySelectorAll(".ep").forEach(function(li){li.hidden=!!s&&li.dataset.show!==s})})})})();</script>'
              if picks else "")
    body = (f'<div class="shows">{"".join(cards)}</div>'
            f'<h2 class="eps-h">Latest episodes</h2>{picks}<ul class="eps">{eps}</ul>{script}'
            if shows else '<p class="quiet">No podcasts yet.</p>')
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Podcasts</p>'
           '<p class="lede">Australia\'s pinball podcasts, as each episode lands.'
           '<small>Every episode links to the show itself, so the hosts get your listen. '
           'Making an Australian pinball podcast that is not here? Tell me and I\'ll add it.</small></p>')
    episodes = sorted(data.get("episodes", []), key=lambda ep: ep["date"], reverse=True)
    dmd = display(len(shows), plural(len(shows), "show"), f"latest {render.day(episodes[0]['date'])}" if episodes else "no episodes yet",
                  [f"{shows.get(ep['show'], {}).get('name', '').upper()}  {render.day(ep['date']).upper()}  {ep['title'].upper()}"
                   for ep in episodes])
    return page("Australian pinball podcasts", body, path="/podcasts/", description="Australian pinball podcasts and their latest episodes.",
                box_extra=box, current="podcasts", dmd=dmd)


def signup():
    user = SITE.get("buttondown_username")
    if not user:
        return ('<div class="signup"><h2>The Thursday email</h2>'
                '<p class="soon">Sign-ups open soon. Every Thursday, the week\'s changes in every state, '
                'in time to plan the weekend.</p></div>')
    # Nothing is ticked for the reader: a pre-ticked Victoria stayed ticked for people who play elsewhere.
    picks = "".join(f'<label><input type="checkbox" name="tag" value="{k}"> {e(areas.SHORT[k])}</label>'
                    for k in ["vic"] + [k for k, _ in areas.STATES])
    return (f'<form class="signup" id="signup" action="https://buttondown.com/api/emails/embed-subscribe/{e(user)}" method="post" target="_blank">'
            '<h2>The Thursday email</h2>'
            '<p>All of Australia, with the biggest news from your state up top. '
            'Free. One click to leave.</p>'
            '<div class="row"><label class="sr" for="em" hidden>Email address</label>'
            '<input id="em" type="email" name="email" required placeholder="you@example.com" autocomplete="email">'
            '<button type="submit">Subscribe</button></div>'
            f'<fieldset id="zones-ask"><legend>Where do you play? <small>You get every state either way; this picks what leads your copy.</small></legend>'
            f'<div class="zones-pick">{picks}</div></fieldset>'
            '<input type="hidden" name="embed" value="1"></form>'
            + SIGNUP_SCRIPT.replace("PLAY", u("/play/")))


# The state question is always in view: it tells a reader the email is about where they play.
# Buttondown opens in a new tab; this tab says thanks, and once, quietly, offers the table.
SIGNUP_SCRIPT = """<script>(function(){var form=document.getElementById("signup");
form.addEventListener("submit",function(){setTimeout(function(){var seen=false;try{seen=!!localStorage.getItem("ptw-egg")}catch(e){}
form.innerHTML='<h2>Thanks</h2><p>Buttondown has opened in a new tab to confirm your address. The first email lands on Thursday.</p>'
+(seen?'':'<p class="egg">While you wait, there is a <a href="PLAY">machine out the back</a>.</p>');
try{localStorage.setItem("ptw-egg","1")}catch(e){}},400)})})();</script>"""


def short(label):
    """Chip-sized name for a zone, given its key or its label."""
    if label in areas.SHORT:
        return areas.SHORT[label]
    for key, full in areas.LABELS.items():
        if full == label:
            return areas.SHORT[key]
    return label.split(":")[0]


def chips(current, counts):
    here = ' aria-current="page"'
    links = [f'<a href="{u("/")}" data-z=""{here if current == "home" else ""}>All states</a>']
    for z in issue.zone_order():
        n = counts.get(z, 0)
        if n == 0 and z not in SITE["email_zones"] and current != z:
            continue                              # quiet zones elsewhere stay off the strip
        cur = ' aria-current="page"' if current == z else ""
        links.append(f'<a href="{u("/zone/" + z + "/")}" data-z="{z}"{cur}>{e(short(z))}'
                     f'<span class="n">{n}</span></a>')
    return ('<nav class="states" aria-label="Zones">' + "".join(links) + "</nav>"
            # On a desktop the strip must be one line: shave the type a little, only if it does not fit.
            '<script>(function(){var c=document.querySelector(".states");function fit(){if(window.innerWidth<760)'
            '{c.style.fontSize="";return}var s=15;c.style.fontSize=s+"px";while(c.scrollWidth>c.clientWidth&&s>10)'
            '{s-=0.5;c.style.fontSize=s+"px"}}fit();addEventListener("resize",fit);'
            'if(document.fonts)document.fonts.ready.then(fit)})();</script>')


def ld(obj):
    """Structured data for search engines, as a JSON-LD block."""
    return f'<script type="application/ld+json">{json.dumps(obj, ensure_ascii=False)}</script>'


def analytics_tag():
    """Page counts with GoatCounter when site.json names an account: no cookies, nothing that identifies a reader."""
    code = SITE.get("goatcounter")
    if not code:
        return ""
    return (f'<script data-goatcounter="https://{e(code)}.goatcounter.com/count" async '
            f'src="https://gc.zgo.at/count.js"></script>')


def verification_tags():
    tags = []
    if SITE.get("google_site_verification"):
        tags.append(f'<meta name="google-site-verification" content="{e(SITE["google_site_verification"])}">')
    if SITE.get("bing_verification"):
        tags.append(f'<meta name="msvalidate.01" content="{e(SITE["bing_verification"])}">')
    return "\n".join(tags)


_EXTERNAL = re.compile(r'<a (?![^>]*\btarget=)([^>]*?\bhref="(https?://[^"]+)"[^>]*)>')


def new_tab(html):
    """Every link off this site opens in a new tab, so the reader keeps their place here."""
    own = SITE["base_url"].rstrip("/")
    def fix(m):
        if m.group(2).startswith(own):
            return m.group(0)
        return f'<a {m.group(1)} target="_blank" rel="noopener">'
    return _EXTERNAL.sub(fix, html)


def page(title, body, *, path, description, box_extra="", nav="", current=None, dmd="", structured=None):
    full = f"{title} · {SITE['name']}" if title else SITE["name"]
    body, box_extra, nav, dmd = (new_tab(x) for x in (body, box_extra, nav, dmd))
    dmd = dmd or MASTHEAD["dmd"]
    cur = lambda key: ' aria-current="page"' if current == key else ""
    wm = (f'<h1 class="wm"><a href="{u("/")}">{e(SITE["name"])}</a></h1>' if current == "home"
          else f'<a class="wm" href="{u("/")}">{e(SITE["name"])}</a>')
    intro = f'<div class="intro">{box_extra}</div>' if box_extra else ""
    return f"""<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(full)}</title>
<meta name="description" content="{e(description)}">
<meta property="og:title" content="{e(full)}">
<meta property="og:description" content="{e(description)}">
<meta property="og:url" content="{e(absolute(path))}">
<meta property="og:image" content="{e(absolute('/share.png'))}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="{e(absolute(path))}">
<link rel="alternate" type="application/atom+xml" title="{e(SITE['name'])}" href="{u('/feed.xml')}">
<link rel="icon" href="{FAVICON}">
<link rel="apple-touch-icon" href="{u('/icon.png')}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="{u('/style.css')}?v={CSS_VERSION}">
{verification_tags()}
{ld(structured) if structured else ""}
</head>
<body>
<header class="mast"><div class="wrap">
<div class="dmd-panel{" big" if dmd else ""}">{wm}{dmd}</div>
<nav class="sections" aria-label="Site"><a href="{u('/')}"{cur('home')}>This week</a><a href="{u('/comps/')}"{cur('comps')}>Comps</a><a href="{u('/festivals/')}"{cur('festivals')}>Festivals</a><a href="{u('/venues/')}"{cur('venues')}>Venues</a><a href="{u('/machines/')}"{cur('machines')}>Machines</a><a href="{u('/podcasts/')}"{cur('podcasts')}>Podcasts</a><a href="{u('/issues/')}"{cur('issues')}>Emails</a><a href="{u('/about/')}"{cur('about')}>About</a></nav>
</div></header>
<main><div class="wrap">
{intro}
{nav}
{body}
</div></main>
<footer class="foot"><div class="wrap">
<p>Data from <a href="https://pinballmap.com" target="_blank" rel="noopener">Pinball Map</a>, CC BY-SA 4.0, built from what Australian players submit. Comps from the <a href="https://www.ifpapinball.com" target="_blank" rel="noopener">IFPA</a> calendar. Machine artwork from the <a href="https://opdb.org" target="_blank" rel="noopener">Open Pinball Database</a>.</p>
</div></footer>
{analytics_tag()}
</body>
</html>
"""


# ---------- pages ----------

NEAR_DAYS = 60


def near_data(events, comps, on):
    """Everything the near-me box needs, rendered once here so the page has one renderer."""
    until = (on - dt.timedelta(days=1)).isoformat()
    since = (on - dt.timedelta(days=NEAR_DAYS - 1)).isoformat()
    recent = [ev for ev in store.between(events, since, until) if ev.get("lat") is not None]
    items = []
    for i in digest.build(recent)["items"]:
        if i.get("lat") is None:
            continue
        items.append({"d": i["date"], "lat": round(i["lat"], 4), "lon": round(i["lon"], 4),
                      "k": i["kind"], "html": change(i)})
    soon = ifpa.between(comps, on.isoformat(), (on + dt.timedelta(days=30)).isoformat())
    comp_rows = [{"d": c["start"], "e": c["end"] or c["start"], "lat": round(c["lat"], 4), "lon": round(c["lon"], 4),
                  "html": comp_row(c)} for c in soon if c.get("lat") is not None]
    return {"built": on.isoformat(), "since": since, "items": items, "comps": comp_rows}


def near_box():
    return ('<section class="near" id="near" hidden>'
            '<header><h2 id="near-title">Near you</h2><button type="button" class="near-change" id="near-change">Change</button></header>'
            '<div class="near-controls">'
            '<label>Within <select id="near-km"><option value="25">25 km</option>'
            '<option value="50" selected>50 km</option><option value="100">100 km</option><option value="250">250 km</option></select></label>'
            '<label>Last <select id="near-days"><option value="7">week</option><option value="30" selected>month</option>'
            '<option value="60">two months</option></select></label></div>'
            '<div id="near-body"></div></section>'
            '<section class="near-ask" id="near-ask">'
            '<h2>Pinball near you</h2>'
            '<p>Pick your suburb, or use your location.</p>'
            '<form class="row" id="near-form" autocomplete="off">'
            '<div class="ac"><input type="text" id="near-q" placeholder="Suburb or postcode" aria-label="Suburb or postcode" '
            'role="combobox" aria-expanded="false" aria-controls="near-list" aria-autocomplete="list" inputmode="search">'
            '<ul id="near-list" class="ac-list" role="listbox" hidden></ul></div>'
            '<button type="submit">Show</button>'
            '<button type="button" class="ghost" id="near-geo">Use my location</button></form>'
            '<p class="near-note" id="near-note" hidden></p></section>')


NEAR_SCRIPT = r"""<script>(function(){var FOLD=3,FAR=5;
var ask=document.getElementById("near-ask"),box=document.getElementById("near"),body=document.getElementById("near-body"),
title=document.getElementById("near-title"),note=document.getElementById("near-note"),q=document.getElementById("near-q"),
km=document.getElementById("near-km"),days=document.getElementById("near-days"),data=null,here=null;
function load(cb){if(data)return cb();fetch(NEAR_URL).then(function(r){return r.json()}).then(function(d){data=d;cb()})}
var subs=null,subsLoading=null,list=document.getElementById("near-list"),sel=-1,matches=[];
function loadSubs(cb){if(subs)return cb();if(!subsLoading)subsLoading=fetch(SUBURBS_URL).then(function(r){return r.json()}).then(function(d){subs=d});subsLoading.then(cb)}
function norm(t){return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")}
function find(t){t=norm(t.trim());if(!t)return[];var out=[];
if(/^\d+$/.test(t)){for(var i=0;i<subs.length&&out.length<8;i++)if(subs[i][1].indexOf(t)===0)out.push(subs[i]);return out}
var starts=[],words=[];for(var i=0;i<subs.length;i++){var n=norm(subs[i][0]);if(n.indexOf(t)===0)starts.push(subs[i]);else if(n.indexOf(" "+t)>-1)words.push(subs[i]);if(starts.length>=8)break}
return starts.concat(words).slice(0,8)}
function render(){list.innerHTML="";matches.forEach(function(m,i){var li=document.createElement("li");li.setAttribute("role","option");li.id="near-opt-"+i;
li.setAttribute("aria-selected",String(i===sel));li.innerHTML='<b>'+m[0]+'</b> <span>'+m[2]+' '+m[1]+'</span>';
li.addEventListener("mousedown",function(ev){ev.preventDefault();choose(m)});list.appendChild(li)});
list.hidden=!matches.length;q.setAttribute("aria-expanded",String(!!matches.length))}
function choose(m){here={name:m[0]+" "+m[1],lat:m[3],lon:m[4]};q.value=m[0]+" "+m[2]+" "+m[1];matches=[];render();load(show)}
q.addEventListener("input",function(){loadSubs(function(){matches=find(q.value);sel=-1;render()})});
q.addEventListener("focus",function(){loadSubs(function(){})});
q.addEventListener("blur",function(){setTimeout(function(){matches=[];render()},150)});
q.addEventListener("keydown",function(ev){if(!matches.length)return;if(ev.key==="ArrowDown"){sel=(sel+1)%matches.length;render();ev.preventDefault()}
else if(ev.key==="ArrowUp"){sel=(sel-1+matches.length)%matches.length;render();ev.preventDefault()}
else if(ev.key==="Enter"&&sel>=0){choose(matches[sel]);ev.preventDefault()}else if(ev.key==="Escape"){matches=[];render()}});
function dist(a,b,c,d){var R=6371,x=(c-a)*Math.PI/180,y=(d-b)*Math.PI/180,s=Math.sin(x/2)*Math.sin(x/2)+Math.cos(a*Math.PI/180)*Math.cos(c*Math.PI/180)*Math.sin(y/2)*Math.sin(y/2);return 2*R*Math.asin(Math.sqrt(s))}
function fmt(d){var t=new Date(d+"T00:00:00");return t.toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short"})}
function show(){if(!here||!data)return;var r=+km.value,n=+days.value,cut=new Date(Date.now()-n*864e5).toISOString().slice(0,10);
data.items.forEach(function(i){i.km=dist(here.lat,here.lon,i.lat,i.lon)});data.comps.forEach(function(c){c.km=dist(here.lat,here.lon,c.lat,c.lon)});
var recent=data.items.filter(function(i){return i.d>=cut}),items=recent.filter(function(i){return i.km<=r}),comps=data.comps.filter(function(c){return c.km<=r});
function far(list,n){return list.filter(function(x){return x.km>r}).sort(function(a,b){return a.km-b.km}).slice(0,n).map(function(x){var li=x.html.replace(/^<li class="/,'<li class="far ');if(li===x.html)li=li.replace(/^<li/,'<li class="far"');return li.replace(/^(<li[^>]*>)/,'$1<span class="km">'+Math.round(x.km)+' km</span>')})}
title.textContent=(here.name?"Near "+here.name:"Near you")+" · "+r+" km";
var span=n==7?"week":n==30?"month":"two months",h='<h3>Changes in the last '+span+"</h3>";
if(items.length)h+='<ul class="changes">'+items.map(function(i){return i.html}).join("")+"</ul>";
else{var fi=far(recent,FAR);h+=fi.length?'<p class="quiet">Nothing has changed within '+r+' km this '+span+'. The closest changes further out:</p><ul class="changes">'+fi.join("")+"</ul>":'<p class="quiet">Nothing has changed on the map anywhere in the last '+span+'. Try a longer stretch.</p>'}
var fc=comps.length?[]:far(data.comps,FOLD);
if(comps.length||fc.length){h+='<h3>Comps in the next 30 days</h3>';if(!comps.length)h+='<p class="quiet">No comps within '+r+' km. The closest further out:</p>';
h+='<ul class="comps">'+(comps.length?comps.map(function(c,i){return i<FOLD?c.html:c.html.replace(/^<li/,"<li hidden")}):fc).join("")+"</ul>";
if(comps.length>FOLD)h+='<button type="button" class="near-more">Show '+(comps.length-FOLD)+' more comp'+(comps.length-FOLD==1?"":"s")+'</button>'}
if(here.osm)h+='<p class="credit-osm">Suburb found with <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>.</p>';
body.innerHTML=h;box.hidden=false;ask.hidden=true;try{localStorage.setItem("near",JSON.stringify(here))}catch(e){}}
function pick(name){var key=name.trim().toLowerCase();if(!key)return;
var m=subs?find(name)[0]:null;if(m){choose(m);return}
note.hidden=false;note.textContent="Looking up "+name.trim()+"\u2026";
fetch("https://nominatim.openstreetmap.org/search?countrycodes=au&format=jsonv2&limit=1&q="+encodeURIComponent(name.trim()),{headers:{"Accept":"application/json"}})
.then(function(r){return r.json()}).then(function(rows){if(!rows.length)throw 0;var r=rows[0];
here={name:name.trim().replace(/\b\w/g,function(c){return c.toUpperCase()}),lat:+r.lat,lon:+r.lon,osm:true};note.hidden=true;show()})
.catch(function(){note.hidden=false;note.textContent="Could not find that suburb. Try the nearest town, or use your location."})}
document.getElementById("near-form").addEventListener("submit",function(ev){ev.preventDefault();loadSubs(function(){load(function(){pick(q.value)})})});
document.getElementById("near-geo").addEventListener("click",function(){if(!navigator.geolocation){note.hidden=false;note.textContent="Your browser does not share location. Type a suburb instead.";return}
navigator.geolocation.getCurrentPosition(function(pos){load(function(){here={name:"",lat:pos.coords.latitude,lon:pos.coords.longitude};show()})},
function(){note.hidden=false;note.textContent="Location was not shared. Type a suburb instead."},{timeout:8000})});
document.getElementById("near-change").addEventListener("click",function(){box.hidden=true;ask.hidden=false;q.focus();try{localStorage.removeItem("near")}catch(e){}});
km.addEventListener("change",show);days.addEventListener("change",show);
body.addEventListener("click",function(ev){var b=ev.target.closest(".near-more");if(!b)return;body.querySelectorAll(".comps li[hidden]").forEach(function(li){li.hidden=false});b.remove()});
var saved=null;try{saved=JSON.parse(localStorage.getItem("near")||"null")}catch(e){}
if(saved&&saved.lat){here=saved;load(show)}
})();</script>"""


def home(weeks, counts, built_on, comps=()):
    total = render.count_changes(weeks)
    active = [z for z in weeks if z["items"]]
    quiet = [z for z in weeks if not z["items"]]
    short_span = render.short_span(weeks[0]["since"], weeks[0]["until"])
    box = ('<section class="card"><p>New venues, machines landing and leaving, swaps, and what needs a tech, '
           'across Australia. Plus every IFPA comp, the local podcasts, and what changed near you. '
           'Updated every morning.</p></section>'
           + highlights_strip(weeks)
           + signup())
    soon_until = (built_on + dt.timedelta(days=7)).isoformat()
    home = issue.home_zone()
    soon = ifpa.between(list(comps), built_on.isoformat(), soon_until, {home})
    # The machine moves are the point of the page: states first, then the comps, then the podcasts.
    # The state strip sits right above the state sections it leads to; a quiet state shows as 0 on it.
    # On this page a state chip brings that state to the top rather than leaving; its own page is one link further.
    blocks = near_box() + chips("home", counts)
    blocks += ('<div id="zones">' + "".join(zone_block(z, when=False, more=True) for z in active)
               + "".join(zone_block(z, when=False, more=True, tucked=True) for z in quiet) + "</div>" + HOME_STATES_SCRIPT)
    blocks += comps_block(soon, built_on.isoformat(), soon_until, f"Comps in {areas.SHORT[home]}",
                          f"No IFPA comps listed in {areas.SHORT[home]} in the next seven days.") if comps else ""
    pods = podcasts.load()
    fresh = podcasts.between(pods, (built_on - dt.timedelta(days=14)).isoformat(), built_on.isoformat())
    if fresh:
        shows = {sh["key"]: sh for sh in pods.get("shows", [])}
        blocks += (f'<section class="zone pods-zone"><header><h2>New on the podcasts</h2></header>'
                   f'<ul class="eps">{"".join(episode_row(ep, shows) for ep in fresh)}</ul>'
                   f'<p class="more"><a href="{u("/podcasts/")}">Every Australian pinball podcast</a></p></section>')
    blocks += (f'<script>var NEAR_URL={json.dumps(u("/near.json"))},SUBURBS_URL={json.dumps(u("/suburbs.json"))};</script>'
               + NEAR_SCRIPT)
    lines = [comp_line(c) for c in soon[:6]]
    for z in active:
        for i in z["items"]:
            lines.append(attract_line(i, z["zone"]))
    for ep in fresh[:4]:
        show = {sh["key"]: sh for sh in pods.get("shows", [])}.get(ep["show"], {}).get("name", "")
        lines.append(f"{show.upper()}  NEW EPISODE  {ep['title'].upper()}")
    MASTHEAD["dmd"] = display(total, plural(total, "change"), short_span, lines, egg=True)
    return page("", blocks, path="/", description=SITE["tagline"], box_extra=box,
                current="home", structured=site_ld())


# The chips stay real links to the state pages (for search engines, and a modified click still follows them);
# a plain click reorders this page instead, and the pick is remembered with the comps and machines pages.
HOME_STATES_SCRIPT = r"""<script>(function(){var box=document.getElementById("zones"),nav=document.querySelector(".states");
if(!box||!nav)return;var links=[].slice.call(nav.querySelectorAll("a[data-z]")),order=[].slice.call(box.children);
function pick(z,save){links.forEach(function(a){if(a.dataset.z===z)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current")});
order.forEach(function(s){box.appendChild(s);s.hidden=s.hasAttribute("data-quiet")});
var s=z&&document.getElementById(z);if(s&&s.parentNode===box){box.insertBefore(s,box.firstChild);s.hidden=false}
if(save){try{localStorage.setItem("comps-state",z)}catch(e){}}}
links.forEach(function(a){a.addEventListener("click",function(ev){if(ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.button)return;
ev.preventDefault();pick(a.dataset.z,true)})});
var z0="";try{z0=localStorage.getItem("comps-state")||""}catch(e){}
if(z0&&links.some(function(a){return a.dataset.z===z0}))pick(z0,false)})();</script>"""


def site_ld():
    org = {"@type": "Organization", "name": SITE["name"], "url": absolute("/"), "logo": absolute("/icon.png")}
    return {"@context": "https://schema.org", "@type": "WebSite", "name": SITE["name"], "url": absolute("/"),
            "description": SITE["tagline"], "inLanguage": "en-AU", "publisher": org}


def load_festivals():
    """The one hand-kept list on the site: the festivals and expos, from their organisers' pages."""
    path = store.DATA / "festivals.json"
    return json.loads(path.read_text()) if path.exists() else []


def _fest_span(a, b, long=False):
    a, b = dt.date.fromisoformat(a), dt.date.fromisoformat(b)
    m = "%B" if long else "%b"
    if a == b:
        return f"{a.day} {a:{m}} {a:%Y}"
    if a.month == b.month:
        return f"{a.day} to {b.day} {b:{m}} {b:%Y}"
    return f"{a.day} {a:{m}} to {b.day} {b:{m}} {b:%Y}"


def festivals(on):
    """Each festival as (sort date, dated?, entry). A festival with dates still ahead shows them; one
    whose next dates are not out yet shows when it was last held and the year it is due back."""
    out = []
    for f in load_festivals():
        nxt, last = f.get("next"), f.get("last")
        if nxt and nxt[1] < on.isoformat():           # its dated edition has been and gone: it becomes the last one
            nxt, last = None, nxt
        if nxt:
            out.append((nxt[0], True, {**f, "next": nxt, "last": last}))
        elif last:
            a = dt.date.fromisoformat(last[0])
            due = a.replace(year=a.year + 1) if a.replace(year=a.year + 1) >= on else a.replace(year=on.year + 1)
            out.append((due.isoformat(), False, {**f, "next": None, "last": last, "due": due.year}))
    return sorted(out, key=lambda x: x[0])


def festivals_block(on):
    """One card per festival: the organiser's own logo (served from their site, with the name on a
    display tile if it ever goes missing), the dates, the place, and the way to their pages."""
    cards = []
    for _, dated, f in festivals(on):
        to = f.get("link") or f.get("facebook")
        fallback = "var p=this.parentNode;p.className=\'fest-img dmdtile\';p.removeAttribute(\'style\');p.textContent=this.alt"
        if f.get("image") and f.get("image_size"):
            # Part of a larger picture, such as the wordmark on a poster: shown through a 16:10 window.
            # The hidden copy is only there to notice a broken link and fall back to the name tile.
            style = f'background:{e(f.get("image_bg") or "#ffffff")}'
            inner = (f'<span class="fest-crop" role="img" aria-label="{e(f["name"])}" style="background-image:url({e(f["image"])});'
                     f'background-size:{e(f["image_size"])} auto;background-position:{e(f.get("image_pos") or "50% 50%")}"></span>'
                     f'<img src="{e(f["image"])}" alt="{e(f["name"])}" style="display:none" onerror="{fallback}">')
            cls = "fest-img crop"
        elif f.get("image"):
            fit = "cover" if f.get("image_fit") == "cover" else "contain"
            style = f'background:{e(f.get("image_bg") or "#ffffff")}'
            pos = f';object-position:{e(f["image_pos"])}' if f.get("image_pos") else ""
            inner = (f'<img src="{e(f["image"])}" alt="{e(f["name"])}" loading="lazy" decoding="async" style="object-fit:{fit}{pos}" '
                     f'onerror="{fallback}">')
            cls = f"fest-img {fit}"
        else:
            style, inner, cls = "", e(f["name"]), "fest-img dmdtile"
        tile = (f'<a class="{cls}" href="{e(to)}"{" style=" + chr(34) + style + chr(34) if style else ""}>{inner}</a>' if to
                else f'<span class="{cls}"{" style=" + chr(34) + style + chr(34) if style else ""}>{inner}</span>')
        where = ", ".join(x for x in (f.get("venue"), f.get("town"), f.get("state")) if x)
        if dated:
            when, note = _fest_span(*f["next"]), ""
        else:
            when = f'{f["due"]} TBC'
            note = f'Last held {_fest_span(*f["last"], long=True)}.' + (f' Expected {e(f["expected"])}.' if f.get("expected") else "")
        links = " · ".join(x for x in (f'<a href="{e(f["link"])}">Website</a>' if f.get("link") else "",
                                       f'<a href="{e(f["facebook"])}">Facebook</a>' if f.get("facebook") else "") if x)
        cards.append(f'<li class="fest">{tile}<div class="fest-body"><span class="when">{e(when)}</span>'
                     f'<span class="cname">{e(f["name"])}</span><span class="cwhere">{e(where)}</span>'
                     f'{"<span class=d>" + note + "</span>" if note else ""}'
                     f'{"<span class=fest-links>" + links + "</span>" if links else ""}</div></li>')
    if not cards:
        return '<p class="quiet">No festivals listed yet.</p>'
    return f'<ul class="fest-grid">{"".join(cards)}</ul>'


def festivals_page(on):
    rows = festivals(on)
    dated = [(d, f) for d, has, f in rows if has]
    lines = [f"{f['name'].upper()}  {f['town'].upper()}, {f['state']}  "
             + (_fest_span(*f["next"]).upper() if has else f"{f['due']} TBC") for _, has, f in rows]
    span = f"next {render.day(dated[0][0])}" if dated else "dates to come"
    body = (festivals_block(on)
            + '<p class="fest-note">Playing for rankings? The tournaments and leagues are on the '
              f'<a href="{u("/comps/")}">comps page</a>.</p>')
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Festivals</p>'
           '<p class="lede">Australia\'s pinball festivals and expos: the weekends worth travelling for.'
           '<small>This is the one list here kept by hand, from the organisers\' own pages, so check with them before you book. '
           f'Where next year\'s dates are not out yet, it shows when the festival was last on. Missing one? <a href="mailto:{e(SITE["contact"])}">Tell me</a> and I\'ll add it.</small></p>')
    return page("Pinball festivals and expos in Australia", body, path="/festivals/", structured=festivals_ld(on) or None,
                description="Australia's pinball festivals and expos, with dates as the organisers announce them.",
                box_extra=box, current="festivals", dmd=display(len(rows), plural(len(rows), "festival"), span, lines))


def festivals_ld(on):
    """Festivals with dates set, as schema.org Events."""
    out = []
    for _, dated, f in festivals(on):
        if not dated:
            continue
        out.append({"@context": "https://schema.org", "@type": "Festival", "name": f["name"], "startDate": f["next"][0], "endDate": f["next"][1],
                    "eventStatus": "https://schema.org/EventScheduled", "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
                    "location": {"@type": "Place", "name": f.get("venue") or f["town"],
                                 "address": {"@type": "PostalAddress", "addressLocality": f["town"], "addressRegion": f["state"], "addressCountry": "AU"}},
                    **({"url": f["link"]} if f.get("link") else {})})
    return out


def comps_ld(comps, limit=100):
    """Each upcoming comp as a schema.org Event, so a date and place can show in search results."""
    from .mail import STATE_CODE
    out = []
    for c in comps[:limit]:
        place = {"@type": "Place", "name": c["venue"] or c["city"] or c["name"],
                 "address": {"@type": "PostalAddress", "addressLocality": c["city"], "addressRegion": areas.state_code(c["zone"], c.get("lat"), c.get("lon")), "addressCountry": "AU"}}
        ev = {"@context": "https://schema.org", "@type": "Event", "name": c["name"], "startDate": c["start"], "endDate": c["end"] or c["start"],
              "eventStatus": "https://schema.org/EventScheduled", "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
              "location": place, "url": c["website"] or c["link"]}
        if c.get("format"):
            ev["description"] = c["format"]
        if c.get("director"):
            ev["organizer"] = {"@type": "Person", "name": c["director"]}
        out.append(ev)
    return out


def issue_ld(iss):
    from . import mail
    org = {"@type": "Organization", "name": SITE["name"], "url": absolute("/"), "logo": {"@type": "ImageObject", "url": absolute("/icon.png")}}
    return {"@context": "https://schema.org", "@type": "Article", "headline": mail.subject(iss),
            "datePublished": f"{iss['date']}T07:00:00+10:00", "dateModified": f"{iss['date']}T07:00:00+10:00",
            "author": org, "publisher": org, "image": absolute("/share.png"), "mainEntityOfPage": absolute(f"/issues/{iss['date']}/"),
            "description": f"What changed in pinball across Australia, {render.span(iss['since'], iss['until'])}."}


def highlights_strip(weeks, limit=8):
    """The week's best changes with artwork, as cards under the masthead: the same ranking the
    email subject uses. Four show at a time on a desktop and rotate; a phone swipes through all."""
    from . import mail
    cards = []
    order = mail.ranked({"zones": weeks})
    # A new venue has several machines to be pictured by; an arrival has one. So the venue's card
    # steps aside: it takes the first of its pictures that no arrival's card is already showing.
    taken = {a[1] for a in (mail.lead_art(i) for _, _, i in order if i["kind"] != "new_venue") if a}
    for text, score, item in order:
        art = mail.lead_art(item)                 # the picture of the machine the headline names, or no card
        if art and item["kind"] == "new_venue":
            art = next((t for t in mail.art_for(item) if not t[3] and t[1] not in taken), art)
        if not art:
            continue
        mid, img, name, _, _, _ = art
        label, tone = mail.headline_label(text)
        slug = machine_page_for(name, item)       # the card is the machine, so it opens the machine's page
        vslug = VENUE_PAGES.get(item.get("location_id"))
        href = u("/machines/" + slug + "/") if slug else u("/venues/" + vslug + "/") if vslug else item["link"]
        cards.append(f'<a class="hl" href="{e(href)}"><img src="{e(img)}" alt="{e(name)}" loading="lazy" decoding="async">'
                     f'<span class="hl-tag"><span class="tag {tone}">{e(label)}</span></span>'
                     f'<strong>{e(text)}</strong><span class="hl-state">{e(areas.SHORT[item["zone"]])}'
                     f'{" · " + e(mail.notable(item)) if mail.notable(item) else ""}</span></a>')
        if len(cards) == limit:
            break
    if not cards:
        return ""
    arrows = ('<span class="hl-nav"><button type="button" id="hl-prev" aria-label="Previous">&#8249;</button>'
              '<button type="button" id="hl-next" aria-label="Next">&#8250;</button></span>' if len(cards) > 4 else "")
    return (f'<section class="hls"><div class="hls-head"><h2>Latest changes across Australia</h2>{arrows}</div>'
            f'<div class="hl-row" id="hl-row">{"".join(cards)}</div></section>' + HL_SCRIPT)


HL_SCRIPT = r"""<script>(function(){var row=document.getElementById("hl-row");if(!row||row.children.length<5)return;
if(matchMedia("(max-width: 700px)").matches)return;
var paused=false,timer=null;row.addEventListener("mouseenter",function(){paused=true});row.addEventListener("mouseleave",function(){paused=false});
function clean(){for(var i=0;i<row.children.length;i++)row.children[i].classList.remove("in")}
function next(){clean();row.appendChild(row.firstElementChild);row.children[3].classList.add("in")}
function prev(){clean();row.insertBefore(row.lastElementChild,row.firstElementChild);row.children[0].classList.add("in")}
function arm(){clearInterval(timer);if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
timer=setInterval(function(){if(!paused&&!document.hidden)next()},7000)}
document.getElementById("hl-next").addEventListener("click",function(){next();arm()});
document.getElementById("hl-prev").addEventListener("click",function(){prev();arm()});
arm()})();</script>"""


def display(n, what, span, lines, egg=False):
    """The score and ticker under the wordmark: one number, what it counts, a span, and the lines the ticker types.
    Every page uses the same shape, so the panel never changes height between pages."""
    sid = ' id="score"' if egg else ""
    score = (f'<p class="score"{sid}><b>{n}</b> <span class="what">{e(what)}</span> · <span class="span">{e(span)}</span></p>'
             '<p class="dmd" id="dmd" aria-hidden="true" hidden><span id="dmd-text"></span></p>')
    if egg:                                     # an unmarked way to the table: three taps on the score
        score += (f'<script>(function(){{var n=0,t=0;document.getElementById("score").addEventListener("click",function(){{var now=Date.now();'
                  f'n=now-t<900?n+1:1;t=now;if(n>=3)location.href={json.dumps(u("/play/"))}}})}})();</script>')
    return score + f'<script>var ATTRACT={json.dumps(list(lines)[:40], ensure_ascii=False)};</script>' + ATTRACT_SCRIPT


def plural(n, word):
    return f"{word}s" if n != 1 else word


def comp_line(c):
    when = render.day(c["start"]).upper()
    where = ", ".join(x for x in (c["venue"], c["city"]) if x).upper()
    return (f"{where}  COMP {when}  " if where else f"COMP {when}  ") + c["name"].upper()


def move_line(ev):
    title = render.split_machine(ev["machine"])[0].upper()
    verb = "LANDED AT" if ev["type"] == "machine_added" else "LEFT"
    where = ", ".join(x for x in (ev["location_name"], ev.get("city")) if x).upper()
    return f"{title}  {verb} {where}"


def attract_line(i, zone):
    """One DMD line per change, venue first: the venue is the news, the machine is the detail."""
    where = (i["location_name"] + (" IN " + i["city"] if render.where(i) else "")).upper()
    title = lambda n: render.split_machine(n)[0].upper()
    k = i["kind"]
    if k == "new_venue":
        first = f"  WITH {title(i['machines'][0])}" if i.get("machines") else ""
        return f"{where} IS NEW ON THE MAP{first}"
    if k == "swap":
        return f"{where} NOW HAS {title(i['in'])}"
    if k in ("rotation", "added"):
        names = [title(n) for n in i["machines"][:2]]
        more = f" AND {len(i['machines']) - 2} MORE" if len(i["machines"]) > 2 else ""
        return f"{where} NOW HAS {' AND '.join(names)}{more}"
    if k == "removed":
        return f"{where} HAS LOST {title(i['machines'][0])}"
    if k == "returned":
        return f"{where} STILL HAS {title(i['machines'][0])}"
    status = {"amber": "NEEDS A TECH", "green": "IS FIXED", "note": "NOTE"}[i["status"]]
    return f"{where}  {title(i['machine'])} {status}"


ATTRACT_SCRIPT = r"""<script>(function(){
if(!ATTRACT.length||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
var box=document.getElementById("dmd"),el=document.getElementById("dmd-text"),tick=null,i=0,paused=false;
box.hidden=false;
function type(text,done){el.style.transition="none";el.style.transform="none";el.textContent="";var j=0;clearInterval(tick);
tick=setInterval(function(){if(paused)return;el.textContent=text.slice(0,++j)+(j<text.length?"\u2588":"");
if(j>=text.length){clearInterval(tick);var over=el.scrollWidth-box.clientWidth;
if(over>0){setTimeout(function(){el.style.transition="transform "+(over/55)+"s linear";el.style.transform="translateX(-"+over+"px)";
setTimeout(done,over/55*1000+1600)},700)}else setTimeout(done,3200)}},26)}
function loop(){type(ATTRACT[i%ATTRACT.length],function(){i++;loop()})}
box.addEventListener("mouseenter",function(){paused=true});box.addEventListener("mouseleave",function(){paused=false});
document.addEventListener("visibilitychange",function(){paused=document.hidden});
setTimeout(loop,900);
})();</script>"""


def zone_page(z, events, until, counts):
    weeks = []
    end = dt.date.fromisoformat(until)
    for n in range(4):
        weeks.append(issue.week(events, z, (end - dt.timedelta(days=7 * n)).isoformat()))
    label = areas.LABELS[z]
    box = (f'<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">{e(short(z))}</p>'
           f'<p class="lede">The last four weeks of changes on Pinball Map in {e(label)}.</p>')
    body = "".join(zone_block({**w, "label": "Week to " + render.day(w["until"])}, heading_link=False) for w in weeks)
    n = len(weeks[0]["items"])
    dmd = display(n, plural(n, "change"), render.short_span(weeks[0]["since"], weeks[0]["until"]),
                  [attract_line(i, z) for w in weeks for i in w["items"]])
    return page(f"Pinball in {short(z)} this week", body, path=f"/zone/{z}/", description=f"What changed in pinball in {label}.",
                box_extra=box, nav=chips(z, counts), current=z, dmd=dmd)


def issue_page(iss):
    zones = issue.email_zones(iss)
    n = render.count_changes(zones)
    box = (f'<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">{e(render.long_day(iss["date"]))}</p>'
           f'<p class="lede">The email for {e(render.span(iss["since"], iss["until"]))}. '
           f'{n} change{"s" if n != 1 else ""} across Australia.</p>')
    active, quiet = mail.sections(iss)
    body = ""
    for z, items, ic in active:
        body += zone_block(z, when=False)
        body += comps_block(ic, iss["date"], iss.get("comps_until", iss["date"]), f"Comps this week in {areas.SHORT[z['zone']]}",
                            "", link=False) if ic else ""
    if quiet:
        body += (f'<p class="allquiet"><strong>Quiet on the map:</strong> '
                 f'{render.join(e(short(z["label"])) for z in quiet)}.</p>')
    dmd = display(n, plural(n, "change"), render.short_span(iss["since"], iss["until"]),
                  [attract_line(i, z["zone"]) for z, items, _ in active for i in items])
    html_ = page(render.long_day(iss["date"]), body, path=f"/issues/{iss['date']}/", structured=issue_ld(iss),
                 description=f"{SITE['name']} for {render.long_day(iss['date'])}.", box_extra=box, current="issues", dmd=dmd)
    twin = f'<link rel="alternate" type="text/markdown" href="{u("/issues/" + iss["date"] + ".md")}">'
    return html_.replace("</head>", twin + "\n</head>", 1)


def issues_page(dates):
    rows, lines = [], []
    for d in dates:
        iss = issue.load(d)
        n = render.count_changes(issue.email_zones(iss))
        rows.append(f'<li><a href="{u("/issues/" + d + "/")}">{e(render.long_day(d))}</a>'
                    f'<span class="n">{n} change{"s" if n != 1 else ""}</span></li>')
        lines.append(f"{render.long_day(d).upper()}  {n} {plural(n, 'CHANGE')}")
    body = ('<div class="prose">' + ('<ul class="issues">' + "".join(rows) + "</ul>" if rows else
            '<p class="muted">The first email goes out on the next Thursday.</p>') + "</div>")
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Emails</p>'
           '<p class="lede">Every Thursday email, as it went out.</p>')
    dmd = display(len(dates), plural(len(dates), "email"), f"since {render.day(min(dates))}" if dates else "none yet", lines) if dates else ""
    return page("Emails", body, path="/issues/", description="Every Thursday email, as it went out.", box_extra=box, current="issues", dmd=dmd)


import re as _re


def _edition(name):
    title, _ = render.split_machine(name)
    m = _re.search(r"\(([^()]*)\)\s*$", title)
    return m.group(1) if m else "Standard"


def _plain_title(name):
    title, _ = render.split_machine(name)
    return _re.sub(r"\s*\([^()]*\)\s*$", "", title).strip()


def slug(text):
    import unicodedata
    t = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return _re.sub(r"[^a-z0-9]+", "-", t).strip("-") or "machine"


def machine_groups(events, until, catalogue=None):
    """Every title that has ever landed or left, editions together, newest first.

    Editions are tied together by Pinball Map's own machine groups, so Stern's
    Godzilla Pro, Premium and LE share a page while Sega's 1998 Godzilla gets
    its own. Machines with no group stand alone; without a catalogue, the
    name is the fallback.
    """
    catalogue = catalogue or {}
    groups = {}
    for ev in events.values():
        if ev["type"] not in ("machine_added", "machine_removed") or not ev["machine"] or ev["date"] > until:
            continue
        base = digest.base_title(ev["machine"])
        if not base:
            continue
        info = catalogue.get(str(ev.get("machine_id"))) or {}
        key = f"g{info['group']}" if info.get("group") else (f"m{ev['machine_id']}" if info else f"t{base}")
        g = groups.setdefault(key, {"titles": {}, "events": [], "editions": set(), "makers": set(),
                                    "group_id": info.get("group")})
        plain = _plain_title(ev["machine"])
        g["titles"][plain] = g["titles"].get(plain, 0) + 1
        g["editions"].add(_edition(ev["machine"]))
        if ev.get("machine_id"):
            g.setdefault("edition_ids", {}).setdefault(_edition(ev["machine"]), ev["machine_id"])
        maker = render.split_machine(ev["machine"])[1]
        if maker:
            g["makers"].add(maker)
        g["events"].append(ev)
    for g in groups.values():
        # the shortest common name: "Cactus Canyon", not "Cactus Canyon Continued"
        g["title"] = min(g["titles"], key=lambda t: (len(t), -g["titles"][t]))
        g["events"].sort(key=lambda ev: (ev["date"], ev["id"]), reverse=True)
        g["machine_id"] = next((ev["machine_id"] for ev in g["events"] if ev["machine_id"]), None)
        g["latest"], g["first"] = g["events"][0]["date"], g["events"][-1]["date"]
        g["ins"] = sum(1 for ev in g["events"] if ev["type"] == "machine_added")
    ordered = sorted(groups.values(), key=lambda g: (g["latest"], len(g["events"])), reverse=True)
    names = {}
    for g in ordered:
        names.setdefault(slug(g["title"]), []).append(g)
    for base, gs in names.items():
        for g in gs:
            if len(gs) == 1:
                g["slug"] = base
            else:                                  # same name, different machines: say whose and when
                maker = sorted(g["makers"])[0] if g["makers"] else ""
                g["slug"] = slug(f"{g['title']} {maker}")
        seen = {}
        for g in gs:
            seen[g["slug"]] = seen.get(g["slug"], 0) + 1
            if seen[g["slug"]] > 1:
                g["slug"] = f"{g['slug']}-{seen[g['slug']]}"
    return ordered


def _editions_text(g):
    return " · ".join(sorted(g["editions"], key=lambda x: (x != "Standard", x)))


def _makers_text(g):
    makers = sorted({m.split(",")[0].strip() for m in g["makers"]})
    return ", ".join(makers)


def _move_row(ev):
    tone = "new" if ev["type"] == "machine_added" else "gone"
    pills = ""                       # on a title page "new release" would repeat on every row
    rare = " rare" if tone == "new" and any(f != "New release" for f in digest.flags(ev["machine"])) else ""
    zone = areas.zone_of(ev["lat"], ev["lon"])
    where = f' <span class="city">{e(ev["city"])}{", " + e(short(zone)) if zone else ""}</span>'
    pbm = (f'<a href="https://pinballmap.com/map?by_location_id={ev["location_id"]}" '
           'title="See or update this listing at Pinball Map">')
    vslug = VENUE_PAGES.get(ev["location_id"])
    venue = (f'<a href="{u("/venues/" + vslug + "/")}">{e(ev["location_name"])}</a>' if vslug
             else f'{pbm}{e(ev["location_name"])}</a>')
    return (f'<li data-ed="{e(_edition(ev["machine"]))}" data-state="{e(zone or "other")}">'
            f'<span class="tag {tone}">{"In" if tone == "new" else "Out"}</span><div>'
            f'<span class="ed{rare}">{e(_edition(ev["machine"]))}</span>{pills} '
            f'{"at" if tone == "new" else "from"} {venue}{where}'
            f'<span class="d">{e(render.day(ev["date"]))}</span></div></li>')


def _art(g, catalogue):
    """(edition, image url, width, height) for each edition we have art for, Pro and Standard first."""
    if not SITE.get("machine_art") or not catalogue:
        return []
    order = {"Standard": 0, "Pro": 1, "Premium": 2, "LE": 3}
    out = []
    for ed, mid in sorted((g.get("edition_ids") or {}).items(), key=lambda kv: (order.get(kv[0], 4), kv[0])):
        m = catalogue.get(str(mid)) or {}
        if m.get("img"):
            out.append((ed, m["img"], m.get("w") or 640, m.get("h") or 400))
    return out


def _moves_text(g):
    n = len(g["events"])
    first, last = render.month(g["first"]), render.month(g["latest"])
    if n == 1:
        return f"One move in Australia on Pinball Map: it {'landed' if g['ins'] else 'left'} in {first}."
    span = f"all in {first}" if first == last else f"from {first} to {last}"
    return f"{n} moves in Australia on Pinball Map, {g['ins']} in and {n - g['ins']} out, {span}."


def _now_link(g):
    """Pinball Map filtered to Australia: every edition when the machine has a group."""
    if g.get("group_id"):
        return f"https://pinballmap.com/map?by_machine_group_id={g['group_id']}&by_country=AU"
    if g["machine_id"]:
        return f"https://pinballmap.com/map?by_machine_id={g['machine_id']}&by_country=AU"
    return "https://pinballmap.com/map?by_country=AU"


FOLD_TITLES = 40      # the machines list shows this many before a button unrolls the rest


def _move_text(ev):
    """One move as a line: 'Pro landed at Thirsty Crow Brewery, Wagga Wagga, NSW · Tue 3 Nov'."""
    from .mail import STATE_CODE
    zone = areas.zone_of(ev["lat"], ev["lon"])
    where = ", ".join(x for x in (ev["location_name"], ev.get("city"), areas.state_code(zone, ev["lat"], ev["lon"])) if x)
    verb = "landed at" if ev["type"] == "machine_added" else "left"
    return f'{e(_edition(ev["machine"]))} {verb} {e(where)} · {e(render.day(ev["date"]))}'


def _latest_moves(g):
    """The latest move anywhere (key "") and the latest in each state, as [date, line]."""
    out = {}
    for ev in g["events"]:                      # newest first already
        zone = areas.zone_of(ev["lat"], ev["lon"]) or "other"
        for key in ("", zone):
            if key not in out:
                out[key] = [ev["date"], _move_text(ev)]
    return out


def machines_page(groups, catalogue=None):
    rows, moves = [], {}
    for i, g in enumerate(groups):
        art = _art(g, catalogue)
        thumb = (f'<img class="thumb" src="{e(art[0][1])}" alt="" width="96" height="{round(96 * art[0][3] / art[0][2])}" '
                 f'loading="lazy" decoding="async">' if art else "")
        moves[g["slug"]] = _latest_moves(g)
        rows.append(f'<li class="title-row{" has-art" if art else ""}{" fold" if i >= FOLD_TITLES else ""}"{" hidden" if i >= FOLD_TITLES else ""} '
                    f'data-slug="{e(g["slug"])}" data-name="{e(g["title"].lower())} {e(_makers_text(g).lower())}">{thumb}'
                    f'<a href="{u("/machines/" + g["slug"] + "/")}"><span class="t">{e(g["title"])}</span></a>'
                    f'<span class="mk">{e(_makers_text(g))}</span>'
                    f'<span class="sub">{moves[g["slug"]][""][1]}</span></li>')
    first = min((g["first"] for g in groups), default=None)
    since = f" since {render.month(first)}" if first else ""
    zones = [z for z in issue.zone_order()]
    picks = ('<nav class="states picks" aria-label="State"><button type="button" data-st="" aria-pressed="true">All states</button>'
             + "".join(f'<button type="button" data-st="{z}" aria-pressed="false">{e(short(z))}</button>' for z in zones) + "</nav>")
    labels = {z: areas.LABELS[z] for z in zones}
    data = json.dumps({"moves": moves, "labels": labels, "fold": FOLD_TITLES}, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    body = ('<div class="finder"><label for="q">Find a machine</label>'
            '<input id="q" type="search" placeholder="Godzilla, Pokémon, Twilight Zone" autocomplete="off"></div>'
            + picks +
            f'<p class="count" id="count">{len(groups)} titles have landed or left somewhere in Australia{e(since)}. Most recent move first.</p>'
            f'<ul class="title-list" id="titles">{"".join(rows)}</ul>'
            + (f'<button type="button" class="near-more" id="unfold">Show all {len(groups)} titles</button>' if len(groups) > FOLD_TITLES else "")
            + '<p class="quiet" id="none" hidden>Nothing by that name has moved on Pinball Map in Australia. '
            '<a href="https://pinballmap.com">Pinball Map</a> can tell you where it is now.</p>'
            f'<script>var MACHINES={data};</script>'
            + MACHINES_SCRIPT)
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Machines</p>'
           '<p class="lede">Every machine that has landed somewhere or left, across Australia. '
           'Pro, Premium and LE together, so you can follow where each edition went.'
           '<small>For where a machine is right now, each title links to Pinball Map.</small></p>')
    recent = sorted((ev for g in groups for ev in g["events"]), key=lambda ev: ev["date"], reverse=True)
    dmd = display(len(groups), plural(len(groups), "title"), f"since {render.month(first)}" if first else "so far",
                  [move_line(ev) for ev in recent[:40]])
    return page("Pinball machines across Australia", body, path="/machines/", description="Which pinball machines have landed and left around Australia.",
                box_extra=box, current="machines", dmd=dmd)


MACHINES_SCRIPT = r"""<script>(function(){
var f=function(x){return x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"")};
var M=MACHINES.moves,L=MACHINES.labels,FOLD=MACHINES.fold,st="",open=false;
var q=document.getElementById("q"),ul=document.getElementById("titles"),c=[].slice.call(ul.children),
n=document.getElementById("none"),k=document.getElementById("count"),k0=k.textContent,u=document.getElementById("unfold"),
sb=[].slice.call(document.querySelectorAll(".picks button")),score=document.querySelector(".score"),
sn=score&&score.querySelector("b"),ss=score&&score.querySelector(".span"),s0=ss&&ss.textContent;
c.forEach(function(x,i){x._n=f(x.dataset.name);x._i=i});
function show(){
  var t=f(q.value.trim()),list=[];
  c.forEach(function(x){var mv=(M[x.dataset.slug]||{})[st];var h=!!mv&&(!t||x._n.indexOf(t)>-1);
    x.hidden=!h;if(h){x.querySelector(".sub").innerHTML=mv[1];list.push([mv[0],x])}});
  list.sort(function(a,b){return a[0]<b[0]?1:a[0]>b[0]?-1:a[1]._i-b[1]._i});
  list.forEach(function(p,i){ul.appendChild(p[1]);if(!t&&!open&&i>=FOLD)p[1].hidden=true});
  var all=list.length;n.hidden=all>0;
  k.textContent=t?(all==1?"1 title matches.":all+" titles match."):st?all+" title"+(all==1?"":"s")+" have moved in "+L[st]+". Most recent move first.":k0;
  if(u){u.hidden=open||!!t||all<=FOLD;u.textContent="Show all "+all+" titles"}
  if(sn&&!t){sn.textContent=all;ss.textContent=st?L[st]:s0}
}
sb.forEach(function(b){b.addEventListener("click",function(){st=b.dataset.st;
  sb.forEach(function(y){y.setAttribute("aria-pressed",String(y===b))});
  try{localStorage.setItem("comps-state",st)}catch(e){}show()})});
q.addEventListener("input",show);if(u)u.addEventListener("click",function(){open=true;show()});
var q0=(location.search.match(/state=(\w+)/)||[])[1],s1=q0;if(s1===undefined){try{s1=localStorage.getItem("comps-state")||""}catch(e){s1=""}}
var b0=sb.filter(function(b){return b.dataset.st===s1})[0];if(b0&&s1){b0.click()}
})();</script>"""


def title_page(g, catalogue=None):
    by_year = {}
    for ev in g["events"]:
        by_year.setdefault(ev["date"][:4], []).append(ev)
    years = "".join(f'<section class="year"><h2>{y}</h2><ul class="moves">{"".join(_move_row(ev) for ev in evs)}</ul></section>'
                    for y, evs in by_year.items())
    n = len(g["events"])
    box = (f'<p class="wordmark" style="font-size:clamp(1.5rem,6vw,2.6rem)">{e(g["title"])}</p>'
           f'<p class="lede">{e(_makers_text(g))}.{" Editions seen: " + e(_editions_text(g)) + "." if len(g["editions"]) > 1 else ""}'
           f'<small>{e(_moves_text(g))}</small></p>'
           f'<p><a class="cta" href="{e(_now_link(g))}">Where it is now, on Pinball Map</a></p>')
    art = _art(g, catalogue)
    counts = {}
    for ev in g["events"]:
        counts[_edition(ev["machine"])] = counts.get(_edition(ev["machine"]), 0) + 1
    order = {"Standard": 0, "Pro": 1, "Premium": 2, "LE": 3}
    eds = sorted(counts, key=lambda x: (order.get(x, 4), x))
    gallery = ""
    if art:
        figs = "".join(f'<button type="button" class="art-pick" data-ed="{e(ed)}" aria-pressed="false" '
                       f'title="Show only the {e(ed)}"><img src="{e(src)}" alt="{e(g["title"])} {e(ed)} artwork" '
                       f'width="{w}" height="{h}" loading="lazy" decoding="async"><span class="cap">{e(ed)}</span></button>'
                       for ed, src, w, h in art)
        gallery = f'<div class="art gallery">{figs}</div>'
    st_counts = {}
    for ev in g["events"]:
        z = areas.zone_of(ev["lat"], ev["lon"]) or "other"
        st_counts[z] = st_counts.get(z, 0) + 1
    states = [z for z in STATE_ORDER if st_counts.get(z)]
    picker = ""
    if len(eds) > 1:
        picker += ('<div class="ed-pick" role="group" aria-label="Edition"><span class="lbl">Edition</span>'
                   f'<button type="button" data-ed="" aria-pressed="true">All <span class="n">{len(g["events"])}</span></button>'
                   + "".join(f'<button type="button" data-ed="{e(ed)}" aria-pressed="false">{e(ed)} '
                             f'<span class="n">{counts[ed]}</span></button>' for ed in eds) + "</div>")
    if len(states) > 1:
        picker += ('<div class="ed-pick" role="group" aria-label="State"><span class="lbl">State</span>'
                   f'<button type="button" data-st="" aria-pressed="true">All</button>'
                   + "".join(f'<button type="button" data-st="{z}" aria-pressed="false"><i class="sw st-{z}"></i>'
                             f'{e(short(z))} <span class="n">{st_counts[z]}</span></button>' for z in states) + "</div>")
    script = ""
    if picker:
        script = ('<p class="quiet" id="none-here" hidden>No moves for that combination.</p>'
                  '<script>(function(){var ed="",st="";var eb=[].slice.call(document.querySelectorAll("button[data-ed]")),'
                  'sb=[].slice.call(document.querySelectorAll("button[data-st]"));'
                  'function show(){eb.forEach(function(x){x.setAttribute("aria-pressed",String(x.dataset.ed===ed))});'
                  'sb.forEach(function(x){x.setAttribute("aria-pressed",String(x.dataset.st===st))});'
                  'var any=false;document.querySelectorAll(".moves li").forEach(function(li){'
                  'li.hidden=(!!ed&&li.dataset.ed!==ed)||(!!st&&li.dataset.state!==st);any=any||!li.hidden});'
                  'document.querySelectorAll(".year").forEach(function(y){y.hidden=!y.querySelector("li:not([hidden])")});'
                  'document.getElementById("none-here").hidden=any}'
                  'eb.forEach(function(x){x.addEventListener("click",function(){'
                  'ed=(x.getAttribute("aria-pressed")=="true"&&x.dataset.ed)?"":x.dataset.ed;show()})});'
                  'sb.forEach(function(x){x.addEventListener("click",function(){'
                  'st=(x.getAttribute("aria-pressed")=="true"&&x.dataset.st)?"":x.dataset.st;'
                  'try{localStorage.setItem("comps-state",st)}catch(e){}show()})});'
                  'var s0="";try{s0=localStorage.getItem("comps-state")||""}catch(e){}'
                  'if(s0&&sb.some(function(x){return x.dataset.st===s0})){st=s0;show()}})();</script>')
    body = f'<p class="more"><a href="{u("/machines/")}">All machines</a></p>{gallery}{picker}{years}{script}'
    first, last = render.month(g["first"]), render.month(g["latest"])
    dmd = display(n, plural(n, "move"), first if first == last else f"{first} to {last}",
                  [move_line(ev) for ev in sorted(g["events"], key=lambda ev: ev["date"], reverse=True)])
    return page(g["title"], body, path=f"/machines/{g['slug']}/",
                description=f"Where {g['title']} has landed and left in Australia, edition by edition.",
                box_extra=box, current="machines", dmd=dmd)


def play_page():
    body = ('<div class="pin" id="pin"></div>'
            '<p class="keys"><b>Flippers</b> left and right arrows, Z and /, or the shift keys. <b>Launch</b> hold space, then let go. '
            'On a phone, press the left or right side of the table. Hold and let go to launch.</p>'
            '<p class="muted">Five shots: two orbits, two ramps and the centre. Make all five, then shoot the centre for Thursday Multiball. '
            'The M, A and P lanes at the top raise the bonus. Three balls, and no saver outside multiball.</p>'
            f'<script src="{u("/table.js")}?v={TABLE_VERSION}"></script>'
            f'<script src="{u("/table-ui.js")}?v={TABLE_VERSION}"></script>')
    return page("Out the back", body, path="/play/", description="A pinball table. Two orbits, two ramps, three pops and a multiball.",
                box_extra='<p class="wordmark">Out the back</p><p class="lede">You found the machine. Three balls. Your best score stays in this browser.</p>',
                current="play")


def lap_page():
    """The second table, The Big Lap, at an address nothing links to while it is being tried out."""
    body = ('<div class="pin" id="pin"></div>'
            '<p class="keys"><b>Flippers</b> left and right arrows, Z and /, or the shift keys. The left button also works the third flipper, up top. '
            '<b>Launch</b> hold space, then let go. On a phone, press the left or right side of the table. Hold and let go to launch.</p>'
            '<p class="muted">Drive to light the roadhouse, and each roadhouse starts a job in the next state: eight stops, then the Big Lap. '
            'Bash the crate open and lock two balls for Unboxing Multiball. An arrow\'s colour says what its shot is worth: '
            'red is a jackpot, green a lock, gold the lap.</p>'
            f'<script src="{u("/lap.js")}?v={LAP_VERSION}"></script>'
            f'<script src="{u("/lap-ui.js")}?v={LAP_VERSION}"></script>')
    html_ = page("The Big Lap", body, path="/play/lap/", description="A pinball table: a lap of Australia on Highway One.",
                 box_extra='<p class="wordmark">The Big Lap</p><p class="lede">A lap of Australia on Highway One. Three flippers, three balls. Your best score stays in this browser.</p>',
                 current="play")
    return html_.replace("<head>", '<head>\n<meta name="robots" content="noindex">', 1)


def moved(to):
    """A page that has moved: sends people on, and tells search engines to forget the old address."""
    return (f'<!doctype html>\n<html lang="en-AU">\n<head>\n<meta charset="utf-8">\n<meta name="robots" content="noindex">\n'
            f'<meta http-equiv="refresh" content="0; url={e(u(to))}">\n<link rel="canonical" href="{e(absolute(to))}">\n'
            f'<title>Moved</title>\n</head>\n<body><p><a href="{e(u(to))}">This page has moved.</a></p></body>\n</html>\n')


def about_page():
    counted = (' Page views are counted with <a href="https://www.goatcounter.com">GoatCounter</a>: no cookies, '
               'and nothing that identifies you.' if SITE.get("goatcounter") else "")
    body = f"""<div class="prose">
<p class="contact">Something wrong, or something to add? Tell me: <a href="mailto:{e(SITE['contact'])}">{e(SITE['contact'])}</a></p>
<h2>What this is</h2>
<p>A weekly list of what changed in Australian pinball: new venues, machines landing and leaving, swaps, and player notes on what needs a tech. It exists so people hear about the new game at the pub down the road, and so an Edithvale player knows whether Campbellfield is worth the drive on Saturday.</p>
<h2>Where it comes from</h2>
<p>Every line was submitted to <a href="https://pinballmap.com">Pinball Map</a> by a player. Each morning this site asks what changed around Australia, sorts it by state and tidies it: a machine out and a new edition of the same game in becomes a swap, a new venue and its first machines become one line. Nothing is added by hand, so it is only as good as what people submit. The one exception is the <a href="{u('/festivals/')}">festivals list</a>, which comes from the organisers' own pages. If a lineup was different or a machine was off, update the listing on Pinball Map and it is here the next morning.</p>
<p>This is not a map and will not help you find somewhere to play. Pinball Map does that, and every venue here links straight to its listing.</p>
<p class="muted">Suburbs and postcodes for the near-you search come from Matthew Proctor's public-domain <a href="https://www.matthewproctor.com/australian_postcodes">Australian Postcodes</a> list. The code is open on <a href="https://github.com/glenat-gif/pinball-diff">GitHub</a>.{counted}</p>
</div>"""
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">About</p>'
           '<p class="lede">Made by Glen, a Melbourne player, from what Australian players put on Pinball Map.</p>')
    return page("About", body, path="/about/", description="What this is and where the data comes from.",
                box_extra=box, current="about")


# ---------- venues ----------
# Not a place to find somewhere to play: Pinball Map is that, and its terms say so. These pages are the
# history of a venue (what came, what went, what was reported) and an index ranked by activity, never by
# distance. Every venue page leads with the link to its Pinball Map listing for what is there now.

def venue_groups(events, until):
    """Each venue where something has changed in the last year, with everything recorded there, newest first."""
    by = {}
    for ev in events.values():
        if ev["date"] <= until and ev.get("location_id"):
            by.setdefault(ev["location_id"], []).append(ev)
    cutoff = (dt.date.fromisoformat(until) - dt.timedelta(days=VENUE_PAGE_DAYS)).isoformat()
    out = []
    for lid, evs in by.items():
        real = sorted((x for x in evs if x["type"] != "venue_confirmed"), key=lambda x: (x["date"], x["id"]), reverse=True)
        newest = max(evs, key=lambda x: (x["date"], x["id"]))
        zone = areas.zone_of(newest["lat"], newest["lon"])
        if not real or real[0]["date"] < cutoff or not zone:
            continue
        out.append({"id": lid, "name": newest["location_name"], "city": newest["city"] or "", "lat": newest["lat"], "lon": newest["lon"],
                    "zone": zone, "state": areas.state_code(zone, newest["lat"], newest["lon"]), "events": real,
                    "first": real[-1]["date"], "latest": real[0]["date"], "link": digest.ATTRIB.format(id=lid)})
    taken = {}
    for g in sorted(out, key=lambda g: g["id"]):          # a name used twice gets its town, then its id
        for cand in (slug(g["name"]), slug(f'{g["name"]} {g["city"]}'), slug(f'{g["name"]} {g["city"]} {g["id"]}')):
            if cand not in taken:
                break
        taken[cand] = g["id"]
        g["slug"] = cand
    return out


def open_faults(g, until):
    """Notes here whose machine's latest word is a fault: no fix reported since, and the machine not taken off."""
    last_move, last_note = {}, {}
    for ev in sorted(g["events"], key=lambda x: (x["date"], x["id"])):
        key = ev.get("machine_id") or ev.get("machine")
        if ev["type"] in ("machine_added", "machine_removed"):
            last_move[key] = ev
        elif ev["type"] == "condition":
            last_note[key] = ev
    cutoff = (dt.date.fromisoformat(until) - dt.timedelta(days=FAULT_DAYS)).isoformat()
    out = []
    for key, note in last_note.items():
        mv = last_move.get(key)
        gone = mv and mv["type"] == "machine_removed" and (mv["date"], mv["id"]) > (note["date"], note["id"])
        if digest.status_of(note["comment"]) == "amber" and note["date"] >= cutoff and not gone:
            out.append(note)
    return sorted(out, key=lambda x: (x["date"], x["id"]), reverse=True)


def _venue_place(g):
    town = g["city"] if g["city"] and g["city"].lower() not in g["name"].lower() else ""
    return ", ".join(x for x in (town, g["state"]) if x)


def _venue_row(ev):
    """One line of a venue's history."""
    who = f' · via {e(ev["user"])}' if ev.get("user") else ""
    d = f'<span class="d">{e(render.day(ev["date"]))}{who}</span>'
    if ev["type"] == "venue_added":
        return f'<li><span class="tag venue">New</span><div>Added to Pinball Map.{d}</div></li>'
    name = machine(ev["machine"], {"ids": {ev["machine"]: ev.get("machine_id")}})
    if ev["type"] == "machine_added":
        return f'<li><span class="tag new">In</span><div>{name}{d}</div></li>'
    if ev["type"] == "machine_removed":
        return f'<li><span class="tag gone">Out</span><div>{name}{d}</div></li>'
    st = digest.status_of(ev["comment"])
    label, tone = {"amber": ("Fault", "trouble"), "green": ("Fixed", "good"), "note": ("Note", "note")}[st]
    return (f'<li><span class="tag {tone}">{label}</span><div>{name}'
            f'<blockquote class="said">{e(ev["comment"])}</blockquote>{d}</div></li>')


def venue_page(g, comps, until):
    n = len(g["events"])
    place = _venue_place(g)
    by_year = {}
    for ev in g["events"]:
        by_year.setdefault(ev["date"][:4], []).append(ev)
    years = "".join(f'<section class="year"><h2>{y}</h2><ul class="moves vmoves">{"".join(_venue_row(ev) for ev in evs)}</ul></section>'
                    for y, evs in by_year.items())
    landed = VENUE_ARRIVALS.get(g["id"]) if SITE.get("machine_art") else None
    strip = ""
    if landed:
        tiles = "".join(
            (f'<a href="{u("/machines/" + ms + "/")}" title="{e(name)}">' if ms else f'<span title="{e(name)}">')
            + f'<img src="{e(img)}" alt="{e(name)}" width="96" height="60" loading="lazy" decoding="async">'
            + ("</a>" if ms else "</span>") for name, img, ms in landed)
        strip = f'<div class="landed vlanded"><span class="lbl">Landed here lately</span><div class="tiles">{tiles}</div></div>'
    faults = open_faults(g, until)
    fault_html = ""
    if faults:
        fault_html = ('<section class="zone"><header><h2>Faults reported, no fix logged</h2></header>'
                      f'<ul class="moves vmoves">{"".join(_venue_row(ev) for ev in faults)}</ul>'
                      f'<p class="fest-note">Been fixed? Say so on <a href="{e(g["link"])}">its Pinball Map listing</a> '
                      'and it shows here the next morning.</p></section>')
    here = [c for c in comps if c.get("pbm_id") == g["id"]]
    comps_html = (f'<section class="zone comps-zone"><header><h2>Comps here</h2></header>'
                  f'<ul class="comps">{"".join(comp_row(c, show_zone=False) for c in here[:8])}</ul></section>') if here else ""
    since = render.month(g["first"])
    box = (f'<p class="wordmark" style="font-size:clamp(1.5rem,6vw,2.6rem)">{e(g["name"])}</p>'
           f'<p class="lede">{e(", ".join(x for x in (g["city"], g["state"]) if x))}. What has come and gone here.'
           f'<small>{n} change{"s" if n != 1 else ""} logged on Pinball Map since {e(since)}. '
           'This page is the history; for what is on the floor right now, use the Pinball Map listing.</small></p>'
           f'<p><a class="cta" href="{e(g["link"])}">See what is here now, on Pinball Map</a></p>')
    body = f'<p class="more"><a href="{u("/venues/")}">All venues</a></p>{strip}{fault_html}{comps_html}{years}'
    moves = [ev for ev in g["events"] if ev["type"] in ("machine_added", "machine_removed")]
    dmd = display(n, plural(n, "change"), f"since {since}", [move_line(ev) for ev in moves[:40]] or [g["name"].upper()])
    title = f'Pinball at {g["name"]}' + (f', {place}' if place else "")
    return page(title, body, path=f"/venues/{g['slug']}/",
                description=f"What has come and gone at {g['name']}: machines in and out, fault reports and comps.",
                box_extra=box, current="venues", dmd=dmd)


def _venue_summary(g, until):
    """What has been happening at a venue in the last three months, for the index."""
    since = (dt.date.fromisoformat(until) - dt.timedelta(days=VENUE_INDEX_DAYS)).isoformat()
    recent = [ev for ev in g["events"] if ev["date"] >= since]
    moves = [ev for ev in recent if ev["type"] in ("machine_added", "machine_removed")]
    new = next((ev for ev in recent if ev["type"] == "venue_added"), None)
    notes = [ev for ev in recent if ev["type"] == "condition"]
    return {"moves": moves, "new": new, "notes": notes, "faults": open_faults(g, until), "any": bool(moves or new or notes)}


def venues_page(groups, until, catalogue=None):
    rows = []
    for g in groups:
        a = _venue_summary(g, until)
        if a["any"]:
            rows.append((g, a))
    rows.sort(key=lambda r: (len(r[1]["moves"]) + (1 if r[1]["new"] else 0), r[0]["latest"]), reverse=True)
    items = []
    for i, (g, a) in enumerate(rows):
        bits = []
        if a["new"]:
            bits.append(f'New on the map {render.day(a["new"]["date"])}')
        if a["moves"]:
            m = a["moves"][0]
            verb = "landed" if m["type"] == "machine_added" else "left"
            bits.append(f'{len(a["moves"])} machine change{"s" if len(a["moves"]) != 1 else ""}')
            bits.append(f'Latest: {render.split_machine(m["machine"])[0]} {verb}, {render.day(m["date"])}')
        elif a["notes"] and not a["new"]:
            bits.append(f'{len(a["notes"])} player note{"s" if len(a["notes"]) != 1 else ""}')
        fault = (f'<span class="sub fault">{len(a["faults"])} fault report{"s" if len(a["faults"]) != 1 else ""} with no fix logged</span>'
                 if a["faults"] else "")
        img = ""
        if SITE.get("machine_art") and catalogue:
            for m in a["moves"]:
                pic = (catalogue.get(str(m.get("machine_id"))) or {}).get("img") if m["type"] == "machine_added" else None
                if pic:
                    img = f'<img class="thumb" src="{e(pic)}" alt="" width="96" height="60" loading="lazy" decoding="async">'
                    break
        fold = i >= FOLD_TITLES
        items.append(f'<li class="title-row venue-row{" has-art" if img else ""}"{" hidden" if fold else ""} data-zone="{e(g["zone"])}">{img}'
                     f'<a href="{u("/venues/" + g["slug"] + "/")}"><span class="t">{e(g["name"])}</span></a>'
                     f'<span class="mk">{e(_venue_place(g))}</span>'
                     f'<span class="sub">{e(" · ".join(bits))}</span>{fault}</li>')
    zones = [z for z in issue.zone_order()]
    picks = ('<nav class="states picks" aria-label="State"><button type="button" data-st="" aria-pressed="true">All states</button>'
             + "".join(f'<button type="button" data-st="{z}" aria-pressed="false">{e(short(z))}</button>' for z in zones) + "</nav>")
    data = json.dumps({"labels": {z: areas.LABELS[z] for z in zones}, "fold": FOLD_TITLES}, ensure_ascii=False)
    n = len(items)
    body = (picks +
            f'<p class="count" id="count">{n} venue{"s" if n != 1 else ""} have had a change in the last three months. Busiest first.</p>'
            f'<ul class="title-list" id="venues">{"".join(items)}</ul>'
            + (f'<button type="button" class="near-more" id="unfold">Show all {n} venues</button>' if n > FOLD_TITLES else "")
            + '<p class="quiet" id="none" hidden>Nothing has changed at a venue there in the last three months.</p>'
            f'<script>var VENUES={data};</script>' + VENUES_SCRIPT)
    box = ('<p class="wordmark" style="font-size:clamp(1.6rem,6vw,2.6rem)">Venues</p>'
           '<p class="lede">Where the machines are moving: venues ranked by what has changed in the last three months.'
           '<small>Each one opens its history here: what came, what went, and what players reported. This is not a list of places to play. '
           'For that, and for what is at a venue right now, use <a href="https://pinballmap.com">Pinball Map</a>.</small></p>')
    lines = [f'{g["name"].upper()}  {len(a["moves"])} {plural(len(a["moves"]), "CHANGE")}' for g, a in rows[:40] if a["moves"]]
    return page("Pinball venues in Australia: what has changed", body, path="/venues/",
                description="Australian pinball venues ranked by recent activity: machines in and out, new venues and fault reports.",
                box_extra=box, current="venues", dmd=display(n, plural(n, "venue"), "last three months", lines))


VENUES_SCRIPT = r"""<script>(function(){
var L=VENUES.labels,FOLD=VENUES.fold,st="",open=false,ul=document.getElementById("venues"),c=[].slice.call(ul.children),
k=document.getElementById("count"),k0=k.textContent,u=document.getElementById("unfold"),none=document.getElementById("none"),
sb=[].slice.call(document.querySelectorAll(".picks button")),score=document.querySelector(".score"),
sn=score&&score.querySelector("b"),ss=score&&score.querySelector(".span"),s0=ss&&ss.textContent,n0=sn&&sn.textContent;
function show(){var n=0;c.forEach(function(x){var h=!st||x.dataset.zone===st;x.hidden=!h||(!open&&n>=FOLD);if(h)n++});
k.textContent=st?n+" venue"+(n==1?" in "+L[st]+" has":"s in "+L[st]+" have")+" had a change in the last three months. Busiest first.":k0;
k.hidden=n===0;none.hidden=n>0;if(u){u.hidden=open||n<=FOLD;u.textContent="Show all "+n+" venues"}
if(sn){sn.textContent=st?n:n0;ss.textContent=st?L[st]:s0}}
sb.forEach(function(b){b.addEventListener("click",function(){st=b.dataset.st;
sb.forEach(function(y){y.setAttribute("aria-pressed",String(y===b))});try{localStorage.setItem("comps-state",st)}catch(e){}show()})});
if(u)u.addEventListener("click",function(){open=true;show()});
var q0=(location.search.match(/state=(\w+)/)||[])[1],s1=q0;if(s1===undefined){try{s1=localStorage.getItem("comps-state")||""}catch(e){s1=""}}
var b0=sb.filter(function(b){return b.dataset.st===s1})[0];if(b0&&s1)b0.click();
})();</script>"""


def feed(dates):
    entries = []
    for d in dates[:20]:
        iss = issue.load(d)
        n = render.count_changes(issue.email_zones(iss))
        url = absolute(f"/issues/{d}/")
        entries.append(f"<entry><title>{e(render.long_day(d))}: {n} changes</title><link href=\"{e(url)}\"/>"
                       f"<id>{e(url)}</id><updated>{d}T07:00:00+10:00</updated>"
                       f"<summary>What changed in pinball across Australia, {e(render.span(iss['since'], iss['until']))}.</summary></entry>")
    updated = f"{dates[0]}T07:00:00+10:00" if dates else "2026-10-01T07:00:00+10:00"
    return (f'<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'
            f"<title>{e(SITE['name'])}</title><link href=\"{e(absolute('/'))}\"/><id>{e(absolute('/'))}</id>"
            f"<updated>{updated}</updated>{''.join(entries)}</feed>\n")


PAGES = {}        # path -> lastmod, for the sitemap; filled by write()


def write(rel, text, lastmod=None):
    path = DIST / rel.lstrip("/")
    if rel.endswith("/"):
        path = path / "index.html"
        PAGES[rel] = lastmod
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def sitemap(on):
    today = on.isoformat()
    rows = "".join(f"<url><loc>{e(absolute(p))}</loc><lastmod>{PAGES[p] or today}</lastmod></url>" for p in PAGES)
    return f'<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{rows}</urlset>\n'


ROBOTS = """# Everyone is welcome, search engines and assistants alike. The data is CC BY-SA 4.0 from Pinball Map.
User-agent: *
Allow: /

Sitemap: SITEMAP
"""


FULL_ISSUES = 26      # how many past issues llms-full.txt carries in full; older ones stay one link away in llms.txt


def issue_md(iss, level=1):
    """One issue as plain Markdown: what an assistant, or someone's own tools, would rather read than the page."""
    from . import mail
    body = "\n".join(l for l in mail.markdown(iss).split("\n") if not l.startswith("<!--")).strip()
    if level > 1:      # nested under a heading in a longer file: push the issue's own headings down
        body = re.sub(r"^(#+) ", lambda m: "#" * (len(m.group(1)) + level - 1) + " ", body, flags=re.M)
    return "\n".join(["#" * level + f" {SITE['name']}, {render.long_day(iss['date'])}", "",
                      f"**{mail.subject(iss)}**", "", body, "", f"On the site: {absolute('/issues/' + iss['date'] + '/')}", ""])


def llms_txt(dates=()):
    from . import mail
    issues = [f"- [{render.long_day(d)}]({absolute('/issues/' + d + '.md')}): {mail.subject(issue.load(d))}" for d in dates]
    lines = [f"# {SITE['name']}", "", f"> {SITE['tagline']} New venues, machines landing and leaving, swaps, and player notes on",
             "> machines that need a tech, grouped by state, with the week's IFPA comps and the Australian pinball podcasts.",
             "> Built each morning from what players submit to Pinball Map. Not a venue finder: every venue links to its Pinball Map listing.", "",
             "## Pages", "",
             f"- [This week]({absolute('/')}): every change across Australia in the last week, by state, plus a suburb search",
             f"- [Comps]({absolute('/comps/')}): upcoming IFPA tournaments and leagues, with calendar feeds",
             f"- [Festivals]({absolute('/festivals/')}): Australia's pinball festivals and expos, with dates as organisers announce them",
             f"- [Venues]({absolute('/venues/')}): venues ranked by recent change, each with its history; not a place finder, Pinball Map is that",
             f"- [Machines]({absolute('/machines/')}): every machine that has landed somewhere or left, with where it is now",
             f"- [Podcasts]({absolute('/podcasts/')}): Australian pinball podcasts and their latest episodes",
             f"- [Emails]({absolute('/issues/')}): the Thursday email, every issue",
             f"- [About]({absolute('/about/')})", "",
             "## Data", "",
             f"- [Everything in one file]({absolute('/llms-full.txt')}): the current week's changes and comps, then past issues in full, as plain text",
             f"- [Feed]({absolute('/feed.xml')}): Atom feed of issues",
             f"- [Comps calendar]({absolute('/comps/all.ics')}): iCalendar of upcoming comps", "",
             "Data from Pinball Map (https://pinballmap.com), CC BY-SA 4.0. Comps from the IFPA calendar. Machine artwork from the Open Pinball Database.", ""]
    if issues:
        at = lines.index("## Data")
        lines[at:at] = ["## Issues", "", "Every Thursday email as Markdown, newest first. Each line is that week's headline.", ""] + issues + [""]
    return "\n".join(lines)


def llms_full(weeks, comps, on, dates=()):
    from . import mail
    soon_until = (on + dt.timedelta(days=7)).isoformat()
    out = [f"# {SITE['name']}: {render.span(weeks[0]['since'], weeks[0]['until'])}", "",
           SITE["tagline"], "", "Every venue below links to its Pinball Map listing, which is the place to check hours and the current lineup.", ""]
    for z in weeks:
        if not z["items"]:
            continue
        out += [f"## {z['label']}", ""] + [mail.line(i) for i in z["items"]] + [""]
    soon = ifpa.between(list(comps), on.isoformat(), soon_until)
    if soon:
        out += ["## Comps in the next seven days", ""] + [mail.comp_line(c) + f" _{areas.SHORT[c['zone']]}_" for c in soon] + [""]
    quiet = [areas.SHORT[z["zone"]] for z in weeks if not z["items"]]
    if quiet:
        out += [f"Quiet on the map: {render.join(quiet)}.", ""]
    if dates:
        out += ["---", "", "# Past issues", "",
                "Each Thursday email as it went out, newest first"
                + (f". The latest {FULL_ISSUES} are here in full; llms.txt links to every one." if len(dates) > FULL_ISSUES else "."), ""]
        for d in dates[:FULL_ISSUES]:
            out += [issue_md(issue.load(d), level=2)]
    out += ["---", "", "Data from Pinball Map (https://pinballmap.com), CC BY-SA 4.0, submitted by Australian players. Comps from the IFPA calendar.",
            f"Site: {absolute('/')}", ""]
    return "\n".join(out)


def build(on=None):
    on = on or issue.today()
    until = (on - dt.timedelta(days=1)).isoformat()
    events = store.load()
    catalogue = store.load_machines()
    groups = machine_groups(events, until, catalogue)
    MACHINE_PAGES["ids"].clear(); MACHINE_PAGES["names"].clear()
    for g in groups:
        for ev in g["events"]:
            if ev.get("machine_id"):
                MACHINE_PAGES["ids"][ev["machine_id"]] = g["slug"]
            MACHINE_PAGES["names"].setdefault(ev["machine"], g["slug"])
    VENUE_ARRIVALS.clear()
    VENUE_ARRIVALS.update(venue_arrivals(events, catalogue, until))
    CATALOGUE.clear()
    CATALOGUE.update(catalogue or {})
    venues = venue_groups(events, until)
    VENUE_PAGES.clear()
    VENUE_PAGES.update({g["id"]: g["slug"] for g in venues})
    weeks = [issue.week(events, z, until) for z in issue.zone_order()]
    counts = {w["zone"]: len(w["items"]) for w in weeks}
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir()
    PAGES.clear()
    MASTHEAD["dmd"] = ""
    shutil.copy(ROOT / "static" / "style.css", DIST / "style.css")
    for name in ("icon.png", "share.png", "email-head.png"):
        shutil.copy(ROOT / "static" / name, DIST / name)
    shutil.copy(store.DATA / "suburbs.json", DIST / "suburbs.json")
    comps = ifpa.enrich(ifpa.load(), ifpa.venues_from_events(events))
    write("/", home(weeks, counts, on, comps))
    write("/near.json", json.dumps(near_data(events, comps, on), ensure_ascii=False, separators=(",", ":")))
    upcoming = ifpa.between(comps, on.isoformat(), "9999-12-31")
    write("/comps/", comps_page(upcoming, on))
    write("/festivals/", festivals_page(on))
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for z in STATE_ORDER:
        write(f"/comps/{z}.ics", ifpa.ics([c for c in upcoming if c["zone"] == z],
                                          f"Pinball comps: {areas.LABELS[z]}", stamp))
    write("/comps/all.ics", ifpa.ics(upcoming, "Pinball comps: Australia", stamp))
    for z in issue.zone_order():
        write(f"/zone/{z}/", zone_page(z, events, until, counts))
    dates = issue.published_dates()
    for d in dates:
        write(f"/issues/{d}/", issue_page(issue.load(d)), lastmod=d)
        write(f"/issues/{d}.md", issue_md(issue.load(d)))
    write("/issues/", issues_page(dates))
    write("/machines/", machines_page(groups, catalogue))
    for g in groups:
        write(f"/machines/{g['slug']}/", title_page(g, catalogue))
    write("/venues/", venues_page(venues, until, catalogue))
    for g in venues:
        write(f"/venues/{g['slug']}/", venue_page(g, upcoming, until), lastmod=g["latest"])
    write("/podcasts/", podcasts_page(podcasts.load()))
    write("/about/", about_page())
    write("/play/", play_page())
    write("/play/new/", moved("/play/"))
    PAGES.pop("/play/new/", None)        # where the table was tried out; kept so that address still lands somewhere
    write("/play/lap/", lap_page())
    PAGES.pop("/play/lap/", None)        # not in the sitemap: nothing links to it yet
    for name in ("table.js", "table-ui.js", "lap.js", "lap-ui.js"):
        shutil.copy(ROOT / "static" / name, DIST / name)
    write("/feed.xml", feed(dates))
    write("/sitemap.xml", sitemap(on))
    write("/robots.txt", ROBOTS.replace("SITEMAP", absolute("/sitemap.xml")))
    write("/llms.txt", llms_txt(dates))
    write("/llms-full.txt", llms_full(weeks, comps, on, dates))
    (DIST / ".nojekyll").write_text("", encoding="utf-8")
    host = SITE["base_url"].split("://", 1)[1]
    if "github.io" not in host:
        (DIST / "CNAME").write_text(host + "\n", encoding="utf-8")
    return DIST

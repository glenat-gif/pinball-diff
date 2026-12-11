"""Checks for the website and the email. Run with:  python -m unittest discover tests -v

Builds the whole site and an issue from the real fixture week into a
temporary folder, with the network replaced by a fake Buttondown.
"""
import datetime as dt
import io
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from pbmdiff import ifpa, issue, mail, render, site, store  # noqa: E402

SUBS = json.loads((ROOT / "tests" / "fixtures" / "melbourne_week.json").read_text(encoding="utf-8"))["user_submissions"]
ON = dt.date(2026, 10, 1)            # a Thursday; the fixture week ends the day before


class Built(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = pathlib.Path(self.tmp.name)
        self.patches = [mock.patch.object(store, "EVENTS", t / "events.jsonl"),
                        mock.patch.object(issue, "ISSUES", t / "issues"),
                        mock.patch.object(site, "DIST", t / "dist"),
                        mock.patch.object(issue, "today", lambda: ON),
                        mock.patch.object(ifpa, "COMPS", t / "comps.json")]   # never read the real calendar
        for p in self.patches:
            p.start()
        store.add(SUBS)
        self.events = store.load()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()


class SiteTests(Built):
    def test_every_page_builds_and_every_venue_leads_to_its_pinball_map_listing(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        home = (dist / "index.html").read_text()
        for s in SUBS:
            if s["submission_type"] != "confirm_location":
                # one click on: the venue's name opens its page here, and that page leads with its listing
                vslug = site.VENUE_PAGES[s["location_id"]]
                self.assertIn(f'href="/venues/{vslug}/"', home)
                venue = (dist / "venues" / vslug / "index.html").read_text()
                self.assertIn(f'class="cta" href="https://pinballmap.com/map?by_location_id={s["location_id"]}"', venue)
        for page in ["about/index.html", "issues/index.html", "zone/vic/index.html",
                     "zone/nsw/index.html", "feed.xml", "style.css", ".nojekyll"]:
            self.assertTrue((dist / page).exists(), page)

    def test_links_carry_the_pages_base_path(self):
        with mock.patch.dict(site.SITE, {"base_path": "/pinball-diff", "base_url": "https://glenat-gif.github.io/pinball-diff"}):
            dist = site.build(on=dt.date(2026, 10, 3))
        home = (dist / "index.html").read_text()
        self.assertRegex(home, r'href="/pinball-diff/style\.css\?v=[0-9a-f]{8}"')
        self.assertIn('href="/pinball-diff/zone/vic/"', home)
        self.assertNotIn('href="/zone/', home)
        self.assertFalse((dist / "CNAME").exists())

    def test_custom_domain_build_is_rooted_and_has_cname(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        home = (dist / "index.html").read_text()
        self.assertIn('href="/zone/vic/"', home)
        self.assertIn('href="https://pinballthisweek.au/"', home)
        self.assertEqual((dist / "CNAME").read_text().strip(), "pinballthisweek.au")
        self.assertTrue((dist / "comps" / "vic.ics").exists())

    def test_text_from_players_is_escaped(self):
        evil = dict(SUBS[5], id=999999, comment="<script>alert(1)</script>")
        store.add([evil])
        home = (site.build(on=dt.date(2026, 10, 3)) / "index.html").read_text()
        self.assertNotIn("<script>alert", home)
        self.assertIn("&lt;script&gt;", home)

    def test_signup_waits_until_there_is_a_buttondown_account(self):
        with mock.patch.dict(site.SITE, {"buttondown_username": ""}):
            home = (site.build(on=dt.date(2026, 10, 3)) / "index.html").read_text()
        self.assertIn("Sign-ups open soon", home)
        with mock.patch.dict(site.SITE, {"buttondown_username": "pinballthisweek"}):
            home = (site.build(on=dt.date(2026, 10, 3)) / "index.html").read_text()
        self.assertIn('action="https://buttondown.com/api/emails/embed-subscribe/pinballthisweek"', home)
        self.assertIn('name="tag" value="vic"> Victoria', home)          # offered first, ticked by the reader
        self.assertNotIn(" checked", home.split('id="zones-ask"', 1)[1].split("</fieldset>", 1)[0])
        self.assertIn('<fieldset id="zones-ask"><legend>', home)         # in view before a character is typed
        self.assertLess(home.index('id="near-ask"'), home.index('class="states"'))   # the state strip leads the state sections


class CorrectionTests(unittest.TestCase):
    BACK = {"kind": "returned", "location_name": "Kingpin Melbourne", "city": "Melbourne", "lat": -37.8, "lon": 144.96,
            "link": "https://pinballmap.com/map?by_location_id=5", "date": "2026-11-27", "gone_since": "2026-11-25",
            "machines": ["Pokémon (Pro) (Stern, 2026)"], "by": ["gommy"]}
    FIX = {"kind": "swap", "correction": True, "location_name": "Kingpin Melbourne", "city": "Melbourne", "lat": -37.8, "lon": 144.96,
           "link": "https://pinballmap.com/map?by_location_id=5", "date": "2026-11-26", "by": ["j_coolstar"],
           "in": "Iron Maiden: Legacy of the Beast (Pro) (Stern, 2018)", "out": "Iron Maiden: Legacy of the Beast (Premium) (Stern, 2018)"}

    def test_corrections_are_never_the_headline(self):
        self.assertIsNone(mail._headline(self.BACK, "vic", True))
        self.assertIsNone(mail._headline(self.FIX, "vic", True))
        self.assertEqual(mail.ranked({"zones": [{"zone": "vic", "items": [self.BACK, self.FIX]}]}), [])

    def test_corrections_read_as_corrections_everywhere(self):
        self.assertEqual((render.label(self.BACK), render.tone(self.BACK)), ("Back on the map", "good"))
        self.assertEqual((render.label(self.FIX), render.tone(self.FIX)), ("Correction", "note"))
        self.assertIn("still here. Taken off the listing on", site.what(self.BACK))
        self.assertIn("Now listed as", site.what(self.FIX))
        self.assertIn("still here", mail._h_what(self.BACK))
        self.assertIn("Now listed as", mail._h_what(self.FIX))
        self.assertIn("STILL HAS POKÉMON", site.attract_line(self.BACK, "vic"))
        self.assertIn("still here", mail.line(self.BACK))


class LeadArtTests(unittest.TestCase):
    ITEM = {"kind": "added", "location_name": "The Bearded Tit", "city": "Redfern", "lat": -33.892, "lon": 151.2,
            "machines": ["Foo Fighters (Pro) (Stern, 2023)", "Black Knight: Sword of Rage (LE) (Stern, 2019)"],
            "flags": {"Black Knight: Sword of Rage (LE) (Stern, 2019)": ["Limited Edition"]},
            "ids": {"Foo Fighters (Pro) (Stern, 2023)": 1, "Black Knight: Sword of Rage (LE) (Stern, 2019)": 2}}
    CAT = {"1": {"img": "https://img.opdb.org/foo-medium.jpg", "w": 640, "h": 400},
           "2": {"img": "https://img.opdb.org/bk-medium.jpg", "w": 640, "h": 400}}

    def test_the_picture_is_of_the_machine_the_headline_names(self):
        with mock.patch.object(mail, "_catalogue", lambda: self.CAT), mock.patch.dict(mail.SITE, {"machine_art": True}):
            self.assertIn("Black Knight: Sword of Rage", mail._headline(self.ITEM, "nsw", False)[0])
            self.assertEqual(mail.lead_art(self.ITEM)[1], "https://img.opdb.org/bk-medium.jpg")
            self.assertEqual([a[1] for a in mail.art_for(self.ITEM)],                      # the lead first, the rest after
                             ["https://img.opdb.org/bk-medium.jpg", "https://img.opdb.org/foo-medium.jpg"])

    def test_no_picture_beats_the_wrong_picture(self):
        only_foo = {"1": self.CAT["1"]}
        with mock.patch.object(mail, "_catalogue", lambda: only_foo), mock.patch.dict(mail.SITE, {"machine_art": True}):
            self.assertIsNone(mail.lead_art(self.ITEM))                                    # Black Knight has no artwork
            self.assertEqual(len(mail.art_for(self.ITEM)), 1)                              # the row still shows Foo Fighters


class VenueTests(Built):
    def test_venues_have_history_pages_and_an_activity_index(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        page = (dist / "venues" / "railway-hotel-south-melbourne" / "index.html").read_text()
        self.assertIn("See what is here now, on Pinball Map", page)                    # the listing leads the page
        self.assertRegex(page, r'class="cta" href="https://pinballmap\.com/map\?by_location_id=\d+"')
        self.assertIn('class="tag new">In<', page)
        self.assertIn('class="tag gone">Out<', page)
        index = (dist / "venues" / "index.html").read_text()
        self.assertIn('href="/venues/railway-hotel-south-melbourne/"', index)
        self.assertIn("This is not a list of places to play", index)
        self.assertIn("Busiest first", index)
        self.assertNotIn("near me", index.lower())                                     # ranked by activity, never by distance
        self.assertIn("/venues/railway-hotel-south-melbourne/", (dist / "sitemap.xml").read_text())

    def test_change_rows_open_the_venue_page(self):
        home = (site.build(on=dt.date(2026, 10, 3)) / "index.html").read_text()
        row = home.split('href="/venues/railway-hotel-south-melbourne/"', 1)[1].split("</li>", 1)[0]
        self.assertNotIn("by_location_id", row)             # the listing is one click on, leading the venue's page

    def test_machine_pages_and_comps_go_to_the_venue_page_first(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        page = (dist / "machines" / "cactus-canyon" / "index.html").read_text()
        row = page.split('href="/venues/railway-hotel-south-melbourne/"', 1)[1].split("</li>", 1)[0]
        self.assertNotIn("by_location_id", row)
        with mock.patch.dict(site.VENUE_PAGES, {77: "some-pub"}, clear=True):
            comp = {"name": "Monthly Meet", "venue": "Some Pub", "city": "Fitzroy", "zone": "vic", "pbm_id": 77, "event": "",
                    "website": "https://example.org/e", "format": "", "link": "https://example.org/i", "start": "2026-10-08",
                    "end": "", "type": "Tournament"}
            row = site.comp_row(comp)
            self.assertIn('<a href="/venues/some-pub/">Some Pub</a>', row)
            self.assertNotIn("by_location_id", row)
            row = site.comp_row({**comp, "pbm_id": 78})                                # a venue with no page keeps its direct link
            self.assertIn('by_location_id=78" title="See the machines here on Pinball Map">Some Pub</a>', row)

    def test_open_faults_are_the_latest_word_on_a_machine(self):
        base = {"location_id": 9, "location_name": "Test Bar", "city": "Fitzroy", "lat": -37.8, "lon": 144.98, "user": "x"}
        fault = {**base, "id": 1, "date": "2026-10-19", "type": "condition", "machine_id": 5, "machine": "Deadpool (Pro) (Stern, 2018)",
                 "comment": "Left flipper not working"}
        fixed = {**fault, "id": 2, "date": "2026-10-28", "comment": "Issues fixed."}
        gone = {**base, "id": 3, "date": "2026-10-30", "type": "machine_removed", "machine_id": 5, "machine": fault["machine"], "comment": ""}
        g = lambda evs: {"events": evs}
        self.assertEqual(len(site.open_faults(g([fault]), "2026-11-29")), 1)
        self.assertEqual(site.open_faults(g([fault, fixed]), "2026-11-29"), [])          # someone said it was fixed
        self.assertEqual(site.open_faults(g([fault, gone]), "2026-11-29"), [])           # or the machine has gone
        self.assertEqual(site.open_faults(g([fault]), "2027-06-01"), [])                 # or the report is too old to trust


class CalendarTests(unittest.TestCase):
    def test_weeks_that_are_over_are_left_out(self):
        grid = site._month_grid(2026, 11, {}, dt.date(2026, 11, 30))
        self.assertEqual(grid.count("<tr>"), 2)                      # the heading row, and the week holding the 30th
        self.assertIn('data-iso="2026-11-30"', grid)
        self.assertNotIn('data-iso="2026-11-16"', grid)
        self.assertEqual(site._month_grid(2026, 12, {}, dt.date(2026, 11, 30)).count("<tr>"), 6)   # December whole


class FestivalTests(Built):
    LIST = [{"name": "Dated Fest", "venue": "The Hall", "town": "Adelaide", "state": "SA", "last": ["2026-07-03", "2026-07-05"],
             "next": ["2027-07-08", "2027-07-11"], "expected": "", "link": "https://example.org/dated",
             "facebook": "https://www.facebook.com/datedfest", "image": "https://example.org/logo.png"},
            {"name": "Waiting Fest", "venue": "", "town": "Newcastle", "state": "NSW", "last": ["2026-09-19", "2026-09-20"],
             "next": None, "expected": "the third weekend of September", "link": ""},
            {"name": "Gone Fest", "venue": "", "town": "Hobart", "state": "TAS", "last": None,
             "next": ["2026-08-01", "2026-08-02"], "expected": "", "link": ""}]

    def test_dated_festivals_show_dates_and_the_rest_say_tbc(self):
        with mock.patch.object(site, "load_festivals", lambda: self.LIST):
            rows = site.festivals(dt.date(2026, 11, 27))
            self.assertEqual([f["name"] for _, _, f in rows], ["Dated Fest", "Gone Fest", "Waiting Fest"])   # by when they are due
            html_ = site.festivals_block(dt.date(2026, 11, 27))
            self.assertIn("8 to 11 Jul 2027", html_)
            self.assertIn('href="https://example.org/dated"', html_)
            self.assertIn('<img src="https://example.org/logo.png" alt="Dated Fest"', html_)       # the organiser's own logo
            self.assertIn('<a href="https://www.facebook.com/datedfest">Facebook</a>', html_)
            self.assertIn('<span class="fest-img dmdtile">Waiting Fest</span>', html_)             # no logo, no link: its name on a tile
            self.assertIn("2027 TBC", html_)
            self.assertIn("Last held 19 to 20 September 2026. Expected the third weekend of September.", html_)
            self.assertIn("Last held 1 to 2 August 2026.", html_)          # its dated edition has passed: now it waits too
            self.assertEqual([x["name"] for x in site.festivals_ld(dt.date(2026, 11, 27))], ["Dated Fest"])

    def test_a_festival_can_show_part_of_a_poster(self):
        cropped = [{**self.LIST[0], "image_size": "242%", "image_pos": "98% 99%"}]
        with mock.patch.object(site, "load_festivals", lambda: cropped):
            html_ = site.festivals_block(dt.date(2026, 11, 27))
            self.assertIn('background-size:242% auto;background-position:98% 99%', html_)          # a window onto part of a poster
            self.assertIn('style="display:none" onerror=', html_)                                  # and a way to notice it has gone

    def test_festivals_have_their_own_page(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        fests = (dist / "festivals" / "index.html").read_text()
        self.assertIn("Australian Pinball Expo", fests)
        self.assertIn('href="/festivals/" aria-current="page">Festivals</a>', fests)     # in the nav, and marked
        self.assertIn('"@type": "Festival"', fests)
        comps = (dist / "comps" / "index.html").read_text()
        self.assertNotIn("Australian Pinball Expo", comps)                                # a different crowd
        self.assertIn('href="/festivals/">their own page</a>', comps)
        self.assertIn("/festivals/", (dist / "sitemap.xml").read_text())


class NewVenueRankTests(unittest.TestCase):
    VENUE = {"kind": "new_venue", "location_name": "Varsity Ringwood", "city": "Ringwood", "lat": -37.816, "lon": 145.225,
             "machines": ["Godzilla (Pro) (Stern, 2021)", "Pokémon (Pro) (Stern, 2026)"],
             "flags": {"Pokémon (Pro) (Stern, 2026)": ["New release"]},
             "ids": {"Godzilla (Pro) (Stern, 2021)": 1, "Pokémon (Pro) (Stern, 2026)": 2}}
    LANDED = {"kind": "added", "location_name": "Timezone Highpoint", "city": "Maribyrnong", "lat": -37.77, "lon": 144.89,
              "machines": ["Pokémon (Pro) (Stern, 2026)"], "flags": {"Pokémon (Pro) (Stern, 2026)": ["New release"]},
              "ids": {"Pokémon (Pro) (Stern, 2026)": 2}}

    def test_a_new_venue_outranks_any_single_arrival(self):
        plain = {**self.VENUE, "flags": {}}
        for local in (True, False):
            self.assertGreater(mail._headline(plain, "vic", local)[1], mail._headline(self.LANDED, "vic", True)[1] - 1)
            self.assertGreater(mail._headline(self.VENUE, "vic", local)[1], mail._headline(self.LANDED, "vic", True)[1])
        self.assertGreater(mail._headline(self.VENUE, "vic", True)[1], mail._headline(plain, "vic", True)[1])

    def test_a_new_venue_is_pictured_by_its_rarest_machine(self):
        cat = {"1": {"img": "https://img.opdb.org/godzilla-medium.jpg", "w": 640, "h": 400},
               "2": {"img": "https://img.opdb.org/pokemon-medium.jpg", "w": 640, "h": 400}}
        with mock.patch.object(mail, "_catalogue", lambda: cat), mock.patch.dict(mail.SITE, {"machine_art": True}):
            self.assertEqual(mail.lead_art(self.VENUE)[1], "https://img.opdb.org/pokemon-medium.jpg")
            self.assertEqual(mail.lead_art({**self.VENUE, "flags": {}})[1], "https://img.opdb.org/godzilla-medium.jpg")


class StateCodeTests(unittest.TestCase):
    def test_canberra_is_act_and_queanbeyan_is_nsw(self):
        from pbmdiff import areas
        self.assertEqual(areas.state_code("nsw", -35.2146, 149.1300), "ACT")     # Mitchell
        self.assertEqual(areas.state_code("nsw", -35.3549, 149.2320), "NSW")     # Queanbeyan, across the border
        self.assertEqual(areas.state_code("nsw", -32.9270, 151.7760), "NSW")     # Newcastle
        self.assertEqual(areas.state_code("nsw"), "NSW")                         # no coordinates: the zone's own code
        self.assertEqual(areas.state_code("vic", -37.8, 144.9), "VIC")

    def test_headlines_name_the_act(self):
        item = {"kind": "added", "location_name": "Capital Pinball", "city": "Mitchell", "lat": -35.2146, "lon": 149.13,
                "machines": ["Avatar: The Battle for Pandora (CE) (Jersey Jack, 2024)"], "flags": {}}
        self.assertIn("Mitchell, ACT", mail._headline(item, "nsw", False)[0])


class HomeStatesTests(Built):
    def test_state_chips_reorder_the_home_page_and_stay_links(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        home = (dist / "index.html").read_text()
        self.assertIn('<div id="zones">', home)
        self.assertIn('href="/zone/nsw/" data-z="nsw"', home)             # still a link to the state page
        self.assertIn('data-z=""', home)                                    # "All states" restores the order
        self.assertIn("The past month in ", home)                           # the way to a state's own page
        zones = home.split('<div id="zones">', 1)[1]
        for z in site.issue.zone_order():                                   # every state has a section to bring up
            self.assertIn(f'<section class="zone" id="{z}"', zones, z)
        self.assertIn("data-quiet hidden", zones)                           # quiet ones wait until picked


class AnalyticsTests(Built):
    def test_page_counts_only_when_an_account_is_named(self):
        with mock.patch.dict(site.SITE, {"goatcounter": ""}):
            dist = site.build(on=dt.date(2026, 10, 3))
            self.assertNotIn("goatcounter", (dist / "index.html").read_text())
            self.assertNotIn("goatcounter", (dist / "about" / "index.html").read_text().lower())
        with mock.patch.dict(site.SITE, {"goatcounter": "example"}):
            dist = site.build(on=dt.date(2026, 10, 3))
            for rel in ("index.html", "comps/index.html", "machines/index.html", "about/index.html"):
                self.assertIn('data-goatcounter="https://example.goatcounter.com/count"', (dist / rel).read_text(), rel)
            self.assertIn("no cookies", (dist / "about" / "index.html").read_text())


class LinkTests(Built):
    def test_every_link_off_the_site_opens_in_a_new_tab(self):
        import re
        dist = site.build(on=dt.date(2026, 10, 3))
        for html in dist.rglob("*.html"):
            for m in re.finditer(r'<a [^>]*href="https?://[^"]+"[^>]*>', html.read_text()):
                tag = m.group(0)
                if site.SITE["base_url"] in tag:
                    continue
                self.assertIn('target="_blank"', tag, (html.name, tag[:120]))
                self.assertIn('rel="noopener"', tag, (html.name, tag[:120]))


class MachineTests(Built):
    def test_machines_index_and_title_pages(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        index = (dist / "machines" / "index.html").read_text()
        self.assertEqual(index.count('<span class="t">Cactus Canyon</span>'), 1)   # original and remake together
        self.assertIn('href="/machines/cactus-canyon/"', index)
        page = (dist / "machines" / "cactus-canyon" / "index.html").read_text()
        self.assertIn("Remake Special", page)
        self.assertIn('class="tag new">In<', page)
        self.assertIn('class="tag gone">Out<', page)
        self.assertRegex(page, r"https://pinballmap\.com/map\?by_machine_(group_)?id=\d+&amp;by_country=AU")
        self.assertIn("<h2>2026</h2>", page)

    def test_machines_index_shows_the_latest_move_and_a_state_pick(self):
        dist = site.build(on=dt.date(2026, 10, 3))
        index = (dist / "machines" / "index.html").read_text()
        self.assertRegex(index, r'<span class="sub">[^<]+ (landed at|left) [^<]+ · \w{3} \d+ \w{3}</span>')
        self.assertIn('data-slug="cactus-canyon"', index)
        self.assertIn('class="states picks"', index)
        self.assertIn('data-st="vic"', index)
        data = json.loads(index.split("var MACHINES=", 1)[1].split(";</script>", 1)[0].replace("<\\/", "</"))
        moves = data["moves"]["cactus-canyon"]
        self.assertIn("", moves)                          # the latest move anywhere
        self.assertTrue(any(k for k in moves if k), moves)  # and one per state it moved in
        self.assertIn("Most recent move first.", index)

    def test_machine_art_only_when_switched_on(self):
        from pbmdiff import digest
        cat = {str(s["machine_id"]): {"img": "https://img.opdb.org/x-medium.jpg", "w": 640, "h": 400,
                                      "group": digest.base_title(s["machine_name"])}
               for s in SUBS if s.get("machine_id")}
        with mock.patch.object(store, "load_machines", lambda: cat):
            with mock.patch.dict(site.SITE, {"machine_art": False}):
                page = (site.build(on=dt.date(2026, 10, 3)) / "machines" / "cactus-canyon" / "index.html").read_text()
            self.assertNotIn("img.opdb.org", page)
            with mock.patch.dict(site.SITE, {"machine_art": True}):
                dist = site.build(on=dt.date(2026, 10, 3))
            page = (dist / "machines" / "cactus-canyon" / "index.html").read_text()
            self.assertIn('src="https://img.opdb.org/x-medium.jpg"', page)
            self.assertIn("Open Pinball Database", page)
            self.assertIn('class="thumb"', (dist / "machines" / "index.html").read_text())

    def test_same_name_different_machines_get_separate_pages(self):
        evs = {}
        for i, (mid, name) in enumerate([(774, "Godzilla (Sega, 1998)"), (3415, "Godzilla (Pro) (Stern, 2021)"),
                                         (3417, "Godzilla (LE) (Stern, 2021)")]):
            evs[i] = {"id": i, "type": "machine_added", "date": "2026-01-0" + str(i + 1), "machine": name,
                      "machine_id": mid, "location_id": 1, "location_name": "X", "city": "", "lat": -37.8, "lon": 145.0}
        cat = {"774": {"group": None}, "3415": {"group": 88}, "3417": {"group": 88}}
        groups = site.machine_groups(evs, "2026-12-31", cat)
        self.assertEqual(len(groups), 2)
        stern = next(g for g in groups if "LE" in g["editions"])
        self.assertEqual(stern["editions"], {"Pro", "LE"})
        self.assertEqual(sorted(g["slug"] for g in groups), ["godzilla-sega-1998", "godzilla-stern-2021"])

    def test_machine_names_in_the_week_link_to_their_pages(self):
        home = (site.build(on=dt.date(2026, 10, 3)) / "index.html").read_text()
        self.assertIn('<a class="m" href="/machines/cactus-canyon/">Cactus Canyon</a>', home)
        self.assertIn('<a class="m" href="/machines/ghostbusters/">Ghostbusters (Pro)</a>', home)
        self.assertIn('<span class="m">Venom (LE)</span>', home)     # only condition notes, so no page

    def test_title_rows_carry_edition_and_state(self):
        page = (site.build(on=dt.date(2026, 10, 3)) / "machines" / "cactus-canyon" / "index.html").read_text()
        self.assertIn('data-ed="Remake Special" data-state="vic"', page)

    def test_near_data_and_attract_lines(self):
        import json as _json
        dist = site.build(on=dt.date(2026, 10, 3))
        near = _json.loads((dist / "near.json").read_text())
        self.assertTrue(all({"d", "lat", "lon", "k", "html"} <= set(i) for i in near["items"]))
        subs = _json.loads((dist / "suburbs.json").read_text())
        self.assertIn(["Rowville", "3178", "VIC", -37.921, 145.2425], subs)
        home = (dist / "index.html").read_text()
        self.assertIn("var ATTRACT=", home)
        self.assertIn("MORWELL HOTEL IS NEW ON THE MAP  WITH GHOSTBUSTERS (PRO)", home)
        self.assertIn("RAILWAY HOTEL SOUTH MELBOURNE NOW HAS CACTUS CANYON (REMAKE SPECIAL)", home)
        self.assertIn("FORTRESS MELBOURNE  VENOM (LE) NEEDS A TECH", home)
        self.assertIn("BLACK JACKS CAFE DE WHEELS IN ALBURY  DEVIL RIDERS NEEDS A TECH", home)
        self.assertIn('id="near-form"', home)
        self.assertIn('property="og:image" content="https://pinballthisweek.au/share.png"', home)
        self.assertTrue((dist / "share.png").exists() and (dist / "icon.png").exists())
        # Near-you panel lists machine changes before comps, and folds comps past the first few.
        script = site.NEAR_SCRIPT
        self.assertLess(script.index("Changes in the last"), script.index("Comps in the next 30 days"))
        self.assertIn("var FOLD=3", script)
        self.assertIn('class="near-more"', script)
        # An empty circle widens to the closest changes further out, each tagged with its distance.
        self.assertIn("The closest changes further out", script)
        self.assertIn('class="km"', script)
        self.assertNotIn('value="10">10 km', home)

    def test_email_rows_carry_machine_art(self):
        from pbmdiff import mail
        mail._CATALOGUE = {"5": {"img": "https://img.example/a"}, "6": {"img": "https://img.example/b"}}
        site.SITE["machine_art"] = True
        item = {"kind": "rotation", "date": "2026-10-10", "location_name": "The Pub", "link": "https://pinballmap.com/map?by_location_id=1",
                "machines": ["Godzilla (Stern, 2021)"], "out": ["Taxi (Williams, 1988)"],
                "ids": {"Godzilla (Stern, 2021)": 5, "Taxi (Williams, 1988)": 6}, "zone": "vic", "city": "Fitzroy"}
        row = mail._h_item(item)
        self.assertIn('src="https://img.example/a"', row)
        self.assertIn("opacity:.45", row)                                    # Taxi is leaving
        self.assertLess(row.index("img.example/a"), row.index("img.example/b"))
        self.assertIn("by_machine_id=5&amp;by_country=AU", row)
        # The arrival's tile sits in the left column where the label used to be; the label becomes a pill.
        self.assertLess(row.index("img.example/a"), row.index("Rotation"))
        self.assertIn('width="96" height="60"', row)
        self.assertIn("border-radius:9px", row)
        # Without art the label stays in the left column.
        mail._CATALOGUE = {}
        self.assertIn("&#9679; Rotation", mail._h_item(item))
        mail._CATALOGUE = None

    def test_email_leads_with_a_hero_when_the_best_item_has_art(self):
        from pbmdiff import mail
        iss = issue.ensure_latest(self.events, on=ON)
        mail._CATALOGUE = {}
        self.assertIsNone(mail.hero(iss))                                     # no catalogue: no hero
        lead = iss["zones"][0]["items"][0]
        self.assertEqual(lead["kind"], "swap")
        lead["ids"] = {lead["in"]: 5}
        mail._CATALOGUE = {"5": {"img": "https://img.example/cc", "w": 600, "h": 600}}
        site.SITE["machine_art"] = True
        text, item = mail.hero(iss)
        self.assertIs(item, lead)
        self.assertTrue(text.startswith("Cactus Canyon (Remake Special) lands at"))
        page = mail.html(iss)
        self.assertIn('width="360" height="360"', page)                        # a square backglass fills the height
        self.assertLess(page.index("img.example/cc"), page.index(">Victoria<"))
        # One national hero, shown once and left out of its state's list; the reader's state block is lifted
        # to the top by a Buttondown condition and skipped in its usual place.
        self.assertEqual(page.count("img.example/cc"), 1)
        self.assertIn("{% if 'vic' in subscriber.tags %}", page)                # Victoria lifted when tagged
        self.assertIn("{% if 'vic' not in subscriber.tags %}", page)            # and skipped below when it was
        self.assertNotIn("via dolphin61", page)                                 # no date or credit line in the email
        mail._CATALOGUE = None

    def test_flags_leave_the_text_and_sit_by_the_label(self):
        from pbmdiff import mail
        item = {"kind": "added", "date": "2026-10-27", "location_name": "Surly's Newcastle", "city": "Newcastle", "zone": "nsw",
                "link": "https://pinballmap.com/map?by_location_id=1", "machines": ["Pokémon (Pro) (Stern, 2026)"],
                "flags": {"Pokémon (Pro) (Stern, 2026)": ["New release"]}, "ids": {}}
        row = mail._h_item(item)
        self.assertNotIn("NEW RELEASE", row)                       # not in the sentence any more
        self.assertEqual(mail.notable(item), "New release")       # but the hero and cards can say it once
        item["flags"] = {"Godzilla (Premium) (Stern, 2021)": ["Premium"]}
        self.assertEqual(mail.notable(item), "")                  # the edition is already in the name
        self.assertNotIn('class="pill"', site.change(item))

    def test_a_plain_player_note_renders_in_the_email(self):
        from pbmdiff import mail
        item = {"kind": "condition", "status": "note", "date": "2026-10-27", "location_name": "Koko Amusement", "city": "Sydney",
                "link": "https://pinballmap.com/map?by_location_id=15747", "machine": "King Kong (Premium) (Stern, 2025)",
                "comment": "Ball gets stuck in the right lane", "ids": {}, "zone": "nsw"}
        row = mail._h_item(item)                       # used to raise KeyError: 'note' and sink the Thursday draft
        self.assertIn("Koko Amusement", row); self.assertIn("Ball gets stuck", row)

    def test_a_headline_about_a_landing_is_labelled_landed(self):
        from pbmdiff import mail
        # A rotation row says Rotation with In and Out; its headline is about the machine that landed.
        self.assertEqual(mail.headline_label("Transformers (Premium) lands in Penrith"), ("Landed", "new"))
        self.assertEqual(mail.headline_label("New venue: AB Hotel in Glebe"), ("New venue", "venue"))
        self.assertEqual(mail.headline_label("Taxi leaves The Pub"), ("Gone", "gone"))
        self.assertEqual(mail.headline_label("Godzilla (Pro) needs a tech at Kingpin"), ("Needs a tech", "trouble"))

    def test_the_readers_state_is_lifted_and_the_order_is_otherwise_site_order(self):
        from pbmdiff import mail
        iss = issue.ensure_latest(self.events, on=ON)
        nsw = {"zone": "nsw", "label": "New South Wales and the ACT", "since": iss["since"], "until": iss["until"], "confirmations": 0,
               "items": [{"kind": "added", "rank": 2.9, "date": "2026-09-28", "location_id": 8, "location_name": "Some Pub", "city": "Glebe",
                          "link": "https://pinballmap.com/map?by_location_id=8", "machines": ["Fish Tales (Williams, 1992)"], "flags": {}, "by": [], "ids": {}}]}
        iss["zones"] = [z for z in iss["zones"] if z["zone"] == "vic"] + [nsw]
        mail._CATALOGUE = {}
        page = mail.html(iss)
        lifted = page.index("{% if 'vic' in subscriber.tags %}")
        self.assertLess(lifted, page.index("{% elif 'nsw' in subscriber.tags %}"))          # the lift chain, in site order
        self.assertIn("{% if 'nsw' not in subscriber.tags or 'vic' in subscriber.tags %}", page)   # NSW skipped below only when it was lifted
        self.assertLess(page.index(">Victoria<"), page.index(">New South Wales and the ACT<"))   # usual order underneath
        mail._CATALOGUE = None

    def test_change_rows_carry_machine_art(self):
        site.CATALOGUE.clear()
        site.CATALOGUE.update({"5": {"img": "https://img.example/a", "w": 640, "h": 400},
                               "6": {"img": "https://img.example/b", "w": 640, "h": 400}})
        site.SITE["machine_art"] = True
        item = {"kind": "rotation", "date": "2026-10-10", "location_name": "The Pub", "link": "https://pinballmap.com/map?by_location_id=1",
                "machines": ["Godzilla (Stern, 2021)"], "out": ["Taxi (Williams, 1988)"],
                "ids": {"Godzilla (Stern, 2021)": 5, "Taxi (Williams, 1988)": 6}, "zone": "vic", "city": "Fitzroy"}
        html = site.change(item)
        self.assertIn('<div class="art">', html)
        self.assertIn('src="https://img.example/a"', html)
        self.assertIn('class="out"', html)           # the machine leaving is dimmed
        self.assertLess(html.index("img.example/a"), html.index("img.example/b"))  # arrivals first
        site.CATALOGUE.clear()
        self.assertNotIn('class="art"', site.change(item))  # no catalogue, no tiles

    def test_search_and_assistant_files(self):
        import xml.etree.ElementTree as ET
        iss = issue.ensure_latest(self.events, on=ON)
        iss["email"] = {"status": "draft", "id": "em_1"}; issue.save(iss)        # a published issue, so its page exists
        dist = site.build(on=ON)
        sm = ET.fromstring((dist / "sitemap.xml").read_text())
        locs = [u.find("{http://www.sitemaps.org/schemas/sitemap/0.9}loc").text for u in sm]
        self.assertIn("https://pinballthisweek.au/", locs)
        self.assertIn("https://pinballthisweek.au/comps/", locs)
        self.assertTrue(any("/issues/2026-10-01/" in l for l in locs))
        self.assertNotIn("https://pinballthisweek.au/near.json", locs)
        self.assertIn("Sitemap: https://pinballthisweek.au/sitemap.xml", (dist / "robots.txt").read_text())
        self.assertIn("# Pinball This Week", (dist / "llms.txt").read_text())
        full = (dist / "llms-full.txt").read_text()
        self.assertIn("## Victoria", full); self.assertIn("Railway Hotel South Melbourne", full); self.assertIn("CC BY-SA", full)
        # past issues: one Markdown file each, listed in llms.txt and carried in full in llms-full.txt
        md = (dist / "issues" / "2026-10-01.md").read_text()
        self.assertTrue(md.startswith("# Pinball This Week, Thursday 1 October 2026"))
        self.assertIn("## Victoria", md); self.assertNotIn("<!--", md); self.assertIn("https://pinballthisweek.au/issues/2026-10-01/", md)
        self.assertIn("(https://pinballthisweek.au/issues/2026-10-01.md)", (dist / "llms.txt").read_text())
        self.assertIn("# Past issues", full); self.assertIn("## Pinball This Week, Thursday 1 October 2026", full); self.assertIn("### Victoria", full)
        self.assertFalse(any(l.endswith(".md") for l in locs))                     # twins of pages, not pages: out of the sitemap
        self.assertIn('<link rel="alternate" type="text/markdown" href="/issues/2026-10-01.md">', (dist / "issues" / "2026-10-01" / "index.html").read_text())
        home = (dist / "index.html").read_text()
        import json as _json
        ld = _json.loads(home.split('<script type="application/ld+json">')[1].split("</script>")[0])
        self.assertEqual(ld["@type"], "WebSite")
        issue_page = (dist / "issues" / "2026-10-01" / "index.html").read_text()
        art = _json.loads(issue_page.split('<script type="application/ld+json">')[1].split("</script>")[0])
        self.assertEqual(art["@type"], "Article"); self.assertIn("2026-10-01", art["datePublished"])
        self.assertIn("<title>Pinball in Victoria this week", (dist / "zone" / "vic" / "index.html").read_text())

    def test_play_page_exists_with_the_table(self):
        dist = site.build(on=ON)
        play = (dist / "play" / "index.html").read_text()
        self.assertIn('<div class="pin" id="pin">', play)
        self.assertNotIn("noindex", play)
        for name in ("table.js", "table-ui.js"):
            self.assertIn(f'src="/{name}?v=', play)
            self.assertTrue((dist / name).exists())
        self.assertFalse((dist / "pinball.js").exists())                        # the old table is gone
        self.assertNotIn("matter", play.lower())
        self.assertIn('href="/play/"', (dist / "index.html").read_text())

    def test_the_second_table_is_built_but_stays_out_of_sight(self):
        dist = site.build(on=ON)
        lap = (dist / "play" / "lap" / "index.html").read_text()
        self.assertIn('<div class="pin" id="pin">', lap)
        self.assertIn('<meta name="robots" content="noindex">', lap)
        for name in ("lap.js", "lap-ui.js"):
            self.assertIn(f'src="/{name}?v=', lap)
            self.assertTrue((dist / name).exists())
        self.assertNotIn("/play/lap/", (dist / "sitemap.xml").read_text())      # nothing points at it yet
        self.assertNotIn("/play/lap/", (dist / "index.html").read_text())
        self.assertNotIn("lap.js", (dist / "play" / "index.html").read_text())  # the first table is untouched

    def test_the_address_the_table_was_tried_at_sends_people_on(self):
        dist = site.build(on=ON)
        old = (dist / "play" / "new" / "index.html").read_text()
        self.assertIn('http-equiv="refresh" content="0; url=/play/"', old)
        self.assertIn('<meta name="robots" content="noindex">', old)
        self.assertNotIn("/play/new/", (dist / "sitemap.xml").read_text())

    def test_slugs_drop_accents(self):
        self.assertEqual(site.slug("Pokémon"), "pokemon")
        self.assertEqual(site.slug("Elvira's House of Horrors"), "elvira-s-house-of-horrors")

    def test_flags_mark_rarer_editions_and_new_games(self):
        from pbmdiff import digest
        self.assertEqual(digest.flags("Venom (LE) (Stern, 2023)", 2026), ["Limited Edition"])
        self.assertEqual(digest.flags("Pokemon (Premium) (Stern, 2026)", 2026), ["Premium", "New release"])
        self.assertEqual(digest.flags("Attack from Mars (Bally, 1995)", 2026), [])


class IssueTests(Built):
    def test_issue_is_made_once_on_the_issue_day(self):
        made = issue.ensure_latest(self.events, on=ON)
        self.assertEqual(made["date"], "2026-10-01")
        self.assertEqual((made["since"], made["until"]), ("2026-09-24", "2026-09-30"))
        self.assertIsNone(issue.ensure_latest(self.events, on=ON + dt.timedelta(days=2)))
        self.assertEqual(issue.latest_issue_date(ON + dt.timedelta(days=6)), ON)

    def test_no_stale_issue_is_made(self):
        self.assertIsNone(issue.ensure_latest(self.events, on=ON + dt.timedelta(days=4)))
        self.assertEqual(issue.all_dates(), [])

    def test_archive_lists_only_issues_that_reached_buttondown(self):
        iss = issue.ensure_latest(self.events, on=ON)
        self.assertEqual(issue.published_dates(), [])
        iss["email"] = {"status": "skipped"}
        issue.save(iss)
        self.assertEqual(issue.published_dates(), [])
        iss["email"] = {"status": "draft", "id": "em_1"}
        issue.save(iss)
        self.assertEqual(issue.published_dates(), ["2026-10-01"])

    def test_email_leads_with_victoria_and_reads_cleanly(self):
        iss = issue.ensure_latest(self.events, on=ON)
        md = mail.markdown(iss)
        self.assertIn("## Victoria", md)
        self.assertIn("Railway Hotel South Melbourne", md)
        self.assertIn("Albury", md)                          # Northern Victoria
        self.assertNotIn("Morwell", md)                      # added after the issue week closed
        self.assertIn("CC BY-SA 4.0", md)
        self.assertTrue(md.startswith("<!-- buttondown-editor-mode: plaintext -->"))
        self.assertNotIn("\n---\n", md.split("\n", 1)[0])   # Buttondown rejects a body that opens with ---
        self.assertEqual(mail.subject(iss), "Cactus Canyon (Remake Special) lands at Railway Hotel South Melbourne, VIC")
        page = mail.html(iss)
        self.assertTrue(page.startswith("<!-- buttondown-editor-mode: fancy -->"))
        self.assertIn("PINBALL THIS WEEK", page)
        self.assertIn("Railway Hotel South Melbourne", page)
        self.assertIn("Needs a tech", page)
        self.assertIn("Pinball near you", page)
        self.assertIn("across Australia", page)
        self.assertNotIn("<script", page)

    def test_every_state_is_in_the_email_and_the_subject_favours_home(self):
        iss = issue.ensure_latest(self.events, on=ON)
        nsw = {"zone": "nsw", "label": "New South Wales and the ACT", "since": iss["since"], "until": iss["until"],
               "confirmations": 0, "items": [
                   {"kind": "added", "rank": 2.9, "date": "2026-09-28", "location_id": 7, "location_name": "Barcadia", "city": "Northbridge",
                    "link": "https://pinballmap.com/map?by_location_id=7", "machines": ["Transformers (LE) (Stern, 2026)"],
                    "flags": {"Transformers (LE) (Stern, 2026)": ["Limited Edition", "New release"]}, "by": ["bt"]},
                   {"kind": "added", "rank": 2.9, "date": "2026-09-28", "location_id": 8, "location_name": "Some Pub", "city": "Glebe",
                    "link": "https://pinballmap.com/map?by_location_id=8", "machines": ["Fish Tales (Williams, 1992)"], "flags": {}, "by": []}]}
        iss["zones"] = [z for z in iss["zones"] if z["zone"] == "vic"] + [nsw]
        self.assertEqual(issue.highlights(iss), [])                      # nothing is outside the email any more
        md = mail.markdown(iss)
        self.assertNotIn("## Around Australia", md)
        self.assertLess(md.index("## Victoria"), md.index("## New South Wales and the ACT"))
        self.assertIn("Some Pub", md)                                     # plain interstate arrivals are in, not just highlights
        self.assertIn("Transformers (LE)", mail.html(iss))
        # A limited-edition new release interstate outranks a plain local swap; the home state only wins ties.
        self.assertEqual(mail.subject(iss), "Transformers (LE) lands in Northbridge, NSW")
        iss["zones"][1]["items"][0]["flags"] = {}
        # ...and a second headline only rides along when the pair stays under 100 characters.
        self.assertEqual(mail.subject(iss), "Cactus Canyon (Remake Special) lands at Railway Hotel South Melbourne, VIC")
        iss["zones"][0]["items"] = []
        self.assertEqual(mail.subject(iss), "Transformers (LE) lands in Northbridge, NSW, and Fish Tales lands in Glebe, NSW")
        iss["zones"] = iss["zones"][:1]
        self.assertEqual(mail.subject(iss), "This week in Australian pinball")


class DeliverTests(Built):
    def fake(self, seen):
        def opener(req, timeout):
            seen.append((req.full_url, req.headers, json.loads(req.data)))
            return io.BytesIO(b'{"id": "em_123"}')
        return opener

    def test_drafts_once_and_never_twice(self):
        iss = issue.ensure_latest(self.events, on=ON)
        seen = []
        self.assertIn("drafted", mail.deliver(iss, key="k", opener=self.fake(seen)))
        self.assertEqual(seen[0][0], "https://api.buttondown.com/v1/emails")
        self.assertEqual(seen[0][1]["Authorization"], "Token k")
        self.assertEqual(seen[0][2]["status"], "draft")
        again = issue.load("2026-10-01")
        self.assertIn("already handled", mail.deliver(again, key="k", opener=self.fake(seen)))
        self.assertEqual(len(seen), 1)

    def test_redraft_rewrites_only_a_draft(self):
        iss = issue.ensure_latest(self.events, on=ON)
        seen = []
        def opener(req, timeout):
            seen.append((req.get_method(), req.full_url, json.loads(req.data)))
            return io.BytesIO(b'{"id": "em_1"}')
        self.assertIn("not redrafted", mail.redraft(iss, key="k", opener=opener))     # nothing in Buttondown yet
        mail.deliver(iss, key="k", opener=opener)
        self.assertIn("redrafted", mail.redraft(issue.load("2026-10-01"), key="k", opener=opener))
        self.assertEqual(seen[-1][0], "PATCH")
        self.assertTrue(seen[-1][1].endswith("/emails/em_1"))
        self.assertIn("PINBALL THIS WEEK", seen[-1][2]["body"])

    def test_send_mode_sends(self):
        iss = issue.ensure_latest(self.events, on=ON)
        seen = []
        with mock.patch.dict(mail.SITE, {"email_mode": "send"}):
            mail.deliver(iss, key="k", opener=self.fake(seen))
        self.assertEqual(seen[0][2]["status"], "about_to_send")

    def test_without_a_key_nothing_is_sent_or_recorded(self):
        iss = issue.ensure_latest(self.events, on=ON)
        with mock.patch.dict("os.environ", {}, clear=True):
            self.assertIn("no BUTTONDOWN_API_KEY", mail.deliver(iss))
        self.assertIsNone(issue.load("2026-10-01")["email"])

    def test_quiet_week_and_stale_issue_send_nothing(self):
        quiet = issue.make({}, ON)
        issue.save(quiet)
        self.assertIn("quiet", mail.deliver(quiet, key="k", opener=self.fake([])))
        old = issue.make(self.events, ON - dt.timedelta(days=7))
        issue.save(old)
        self.assertIn("too old", mail.deliver(old, key="k", opener=self.fake([])))


class RenderTests(unittest.TestCase):
    def test_machine_names_split_into_title_and_maker(self):
        self.assertEqual(render.split_machine("Venom (LE) (Stern, 2023)"), ("Venom (LE)", "Stern, 2023"))
        self.assertEqual(render.split_machine("Mystery Game"), ("Mystery Game", ""))


if __name__ == "__main__":
    unittest.main()

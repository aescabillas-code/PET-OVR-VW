# PAT (PET Automation Tool): Streamlit + MongoDB Atlas (single Python file)

```
Browser ── Streamlit page ── component (web/pet_station.html + web/shim.js)
                │  requests ride on the Streamlit connection (about once a second, instantly on a save)
                ▼
        streamlit_app.py  ──►  MongoDB Atlas (database "pet_station")
```

* `streamlit_app.py` holds everything on the Python side: Atlas connection, storage, sync protocol and the page.
  There is no separate API server and the browser never talks to MongoDB, so it works on Streamlit Community Cloud.
* The HTML app is PAT (PET Automation Tool). `web/shim.js` gives it the storage it expects, backed by MongoDB: cases, checklists and
  documentation, orders, revisits, activity history, announcements and acknowledgements, mentions/notices, shift
  schedule, alert settings, required checklist items, profile password hashes (`config/profileHashes`) and the shared alert audio.
* Live updates: every reply carries a change counter per collection; a screen refetches only what changed.
* Not saved on purpose: simulation data and per-device preferences (signed-in profile, volume, device-only audio).

## Run

```bash
pip install -r requirements.txt
cp .env.example .env          # set MONGODB_PASSWORD to your Atlas database user's password
streamlit run streamlit_app.py
```

In Atlas, open **Network Access** and allow your IP address (use `0.0.0.0/0` while testing; on Streamlit Community Cloud
you need that, since its IP changes).

The sidebar shows the storage status. The app itself stays quiet when saving works; a small badge at the bottom-left appears only if MongoDB is not connected or a storage error occurs.
If MongoDB drops out or is briefly unreachable, the app keeps working and reconnects by itself (see *Connection
resilience* below); nothing typed is lost. Only a configuration problem (wrong password, bad connection string) makes it
fall back to memory only (nothing is saved); fix the setting and press **Retry connection**.

**Streamlit Community Cloud:** App settings → Secrets, same values as `.streamlit/secrets.toml.example`.
Never commit `.env` or `secrets.toml`.

## What's in the app

* **Cases:** Add Case asks whether you are entering an Aruba, AT&T or Foundation case, plus the day/time the case was received on the PET queue. A Foundation case is entered with its **SFDC Case ID** (that is its case ID) and its case detail has the SFDC Case ID only, no RITM. Inside the case: severity beside the Case ID, case status (FE Name, Tracking Number, Service Window, Scheduled, TR2, Resolved), multiple SFDC Case IDs, RITM number (Aruba), model number, lift required, maintenance window (start and end can be edited; every edit is written to the case history), part ordered / part delivered / CE arrival times. Closing needs all of these, then asks whether the SLA was met or missed (with the responsible party if missed). A RITM reminder pops up after closing.
* **Reports (Settings → Reports):** styled weekly Excel report, a report builder (choose, rename and reorder columns, save templates) and a dashboard with graphs.
* **Timezone and Data:** Settings → Timezone and Data sets the timezone for case times and the shift schedule (shared by everyone; a manager/coordinator changes it). Default is each device's own timezone.
* **Account names:** the same tab holds the account list. A manager/coordinator uploads an Excel or CSV file (one account name per row in the first column; a header row, blanks and duplicates are skipped; a template can be downloaded) and it replaces the previous list. The list feeds the optional **Account name** dropdown in Add Case and in Case Details (the account can be changed later and is logged). Accounts already saved on cases are kept if the list is replaced. The list is stored in the shared database as `config/accounts` (or on the device in local mode). Account Name is also available as a column in the report builder.
* **Bulk case upload (Timezone and Data → Upload cases):** a manager/coordinator uploads an Excel/CSV file; *Template* downloads `PET_Bulk_Case_Entry_Template.xlsx` with every case field plus the **case type** (Aruba / AT&T / Foundation), dropdowns and an Instructions sheet. Case type, case number (SFDC Case ID for Foundation), account name (must be in the account list) and the received time are needed per row; the rest is needed before a case can be closed. A preview lists rows with problems (skipped). **Only one reminder alert is created for the whole upload** and the new owners get **no assignment notification**.
* **Real account names:** accounts in the app/database are pseudonyms. Put the real names in Streamlit secrets as an `[ACCOUNT_REAL_NAMES]` table (`"Pseudonym" = "Real name"`, see `.streamlit/secrets.toml.example`) or as JSON in the `ACCOUNT_REAL_NAMES` variable. When an Excel report is downloaded the server swaps pseudonyms for real names (only for the accounts in that report); the screen, preview and database keep pseudonyms.
* **Same case number, several SFDC IDs:** in a bulk upload, rows that share an Aruba (or AT&T) case number are combined into one case holding all their SFDC IDs (blank fields are filled from the later rows; a different account on the same number is rejected).
* **Daily trend report (Reports → Daily trend):** created vs closed per day with pending cases at end of each day (chart + table), SFDC IDs received per day, average time to close, pending cases by age, and how long each case stayed in every bucket (average, longest, and a per-case table; the Excel timeline has one row per SFDC ID). *Download Daily Excel Report* gives three sheets (Daily trend with the chart image, Time in bucket, Case timeline) with real account names. Status changes are now timestamped (`sh` on the case); cases whose status was set earlier show their whole age in the current bucket.
* **One row per SFDC ID:** in the weekly report and the report builder (when the SFDC/HPE Case ID column is included), a case with several SFDC IDs gets one row per ID; the other columns repeat and the case count stays per case.
* **Layout:** the Settings window is wider so all tabs (including Reports and Simulation) sit on one line (they scroll sideways on a narrow screen). The case table starts with the **Account Name** column and no longer shows the revisit reason (just a Revisit badge). The weekly report lists the **AT&T Case Number** right after the account name.
* **Weekly report:** **Account Name** is the first column and every report view can be filtered by account.
* **Agent Status:** shows each agent's log-in time for the current shift. New cases go round robin; an agent who had a shift yesterday, got no case then and none today is preferred when it is a tie.
* **EOD support:** staff whose name, role or shift contains "EOD" are not listed in the Agent Status panel or counted in Available/Unavailable.
* **Closing:** account name is now also required before a case can be closed.
* **Instant load:** all saved data is sent with the first page render, so the dashboard fills immediately.
* **Case ownership:** a case stays with its owner until it is closed; there is no hand-over at the end of a shift and no balancing (since Dec 2). Marking yourself *Unavailable* only excludes you from new assignments. While the owner is on PTO, OFF or absent and an alarm or maintenance window comes up, the POC on duty has the case temporarily. Managers and POCs can transfer a case by hand.
* **Alarms:** every reminder rings twice, a warning before the ETA (editable, default 5 min) and again at the ETA.
  Agents can press *Later* to snooze (editable, default 5 min). Only alarms that trigger while a screen is open are
  shown; nothing old is replayed after a refresh or when someone opens the app.
* **Sounds:** one sound per alert type (Settings → Alerts), used by every alert including the simulation.
  A sound stops the moment its alert is closed, acknowledged or completed. No sound is embedded in the app.
* **Simulation:** runs only on the screen that started it and writes nothing to the database.
* **Shift schedule:** the PET Team layout (names in column A, SUN–SAT across the top, a time / OFF / PTO per day).
  The *Template* button downloads `templates/PET_Shift_Schedule_Template.xlsx` from the repo (the server reads the file on every download): to change the template, replace that file on GitHub and redeploy. A built-in copy is only used if the repo file cannot be reached.
* **Shift schedule saving:** every change (new person, name, role, each day, availability, delete, upload) is written to `config/staff` at once; a late echo of an older save can no longer overwrite a newer edit. *Export current* produces the same look as the template (dark header, orange/green shifts, pink OFF, dark-green PTO).
* **Checklist:** *Acknowledge* opens the alarm form (documentation required) for required items and for any item that has a reminder; +1 min / +5 min / +15 min / +1 hr add up on each click; the add field clears after adding.
* **Maintenance window:** enter the start first and set the end later (closing needs the end). Once a window exists, **Update maintenance window** records a new current window (as many times as needed): the original window and every earlier update are kept and shown as Original / Update 1, 2… / Current, and all of them appear in the report for RCA. **Edit maintenance window** only corrects the current window in place (typos).
* **Announcements:** there is no separate recipient picker: write `@everyone` to notify the whole team, or `@mention` specific people from the shift schedule (an announcement needs at least one of the two), tag cases, paste or upload images and GIFs (shared assets), emoji picker.
* **Sign-in:** a new sign-in starts clean; alerts queued or sent before it are not shown.
* **Dashboard:** header, "Operations Overview", stat cards (Total / Active / Due Reminders / Completed), the PET Cases table and the Agent & Agent Status panel follow the supplied design. Cases are sorted by next reminder (nearest first, no-reminder cases last) and the table has its own scroll bar. Filters for status, owner and reminder sit above the table.
* **Records:** only case updates are recorded (the Action History button was removed; `act` keeps case updates only).
* **Theme:** a shared image skin now travels inside `config/theme` itself (compressed), so other screens no longer download it separately; the base font is 14px.
* **Login page:** the app opens on this page when no profile is saved; a refresh keeps the signed-in profile (it is checked against the schedule/accounts first), and the header shows the profile in use. The team picture (a web picture and a mobile picture, with the sides filled on wide screens) is the way in. Every face is clickable. There is no close button: the dashboard can only be reached by selecting a profile or signing in (HPE email).
  * The two faces in the front are the managers: the woman is **Joerolyn Franquelli**, the man is **Jose Teves**. They are always in the shift schedule as managers and cannot be removed from it.
  * Any other face starts without a name. Clicking it asks only *Whose face is this?*: pick your name from the **shift schedule** (names already claimed are hidden) and the face becomes your profile for everyone; you are signed in straight away. Claims are stored in the `seat` collection.
  * From the next login, clicking your claimed face asks whether you want to add a password (*Not now* / *Set a password*; it asks again next time while none is set). Once a password is set, clicking that face shows a password pop-up every time before the profile opens. Password hashes stay in `config/profileHashes` (same as before).
  * *Sign in with HPE email* and *Sign up* (under the picture) are for people who are not on the shift schedule: sign up with full name, `@hpe.com` email and a password, then sign in. Accounts are stored in the `acct` collection. A name that is on the shift schedule cannot sign up; those people click their face. Members can see all cases but have no manager/coordinator rights.
  * The chosen profile is remembered on the device and changes only when another profile is selected (profile button in the header → login page).
* **Coordinators:** the old shared *Coordinator* profile is gone. A manager gives the coordinator role to a profile that already exists (a claimed face or a signed-up account) in *Settings → Profiles*; there can be several coordinators and only a manager can assign or remove them (`config/coordinators`). A coordinator keeps their own profile and gets the lead rights (add cases, edit the schedule, required checklist, reports, shared theme) and receives the coordinator alerts. The role changes on a signed-in screen as soon as the manager changes it.
* **Settings → Profiles** (manager / coordinator): list of profiles with their face, password and coordinator box; managers can also release a face, clear a profile's password or delete an account.
* **Mobile:** compact header, 2x2 tiles, stacked cases and agent panels, page scrolls normally and the case table scrolls sideways.
* **Case modal:** laid out as in the supplied design (priority / case ID / severity / status bar, owner card, Case Information + Transfer Details, Case Details, Work / Part Orders, Revisit, Checklists, Case History). The maintenance window end is optional but required to close the case. The simulation seeds a case with a start-only window and an announcement with a mention and case tag, and the Available / Unavailable toggle works for the simulated agent (restored when the simulation stops).
* **Date / time picker:** every date, time and date-time field opens a calendar with a searchable time list (type `9:30`, `930` or `9:23 AM`) and OK / Cancel / Now / Clear buttons. A maintenance window may start and end at the same moment.
* **Required checklist alerts:** in Settings > Required checklist every item has an alarm time (minutes after the case is added, with +1 min / +5 min / +15 min / +1 hr buttons that add up). The first item always keeps an alert; the others are optional. Stored in `config/requiredItems` as `{text,min}` (older plain-text items still work).
* **Theme on pop-ups:** colour themes and the image skin also apply to the pop-up modals (overlay tint, buttons, section headers, announcement colour; the image skin appears behind the pop-ups and in the case / settings headers). The default theme keeps the original pop-up look.
* **Theme (details):** Settings → Theme. Colour presets, a custom colour, an image skin (the app takes the image's colours) and
  font/size. A manager/coordinator can apply it to everyone; anyone can still use their own on their screen.

## Welcome page

After a sign-in (not after a refresh, which still opens straight on the dashboard) a welcome page greets the owner of the
profile. It uses the shared theme / skin that was uploaded for everyone and shows the face the person selected on the
team picture as their profile picture (initials if no face was selected). It lists what was missed while away:

* unread **mentions and case notices** (with a "Got it" button), **announcements** not yet acknowledged (opens the normal
  announcement pop-up), cases **assigned or handed over** since the last visit, **reminders due**, **high-priority** open cases;
* **Your day**: open cases, reminders due, high priority, cases today, today's shift and the "first in line" priority;
* managers / coordinators also get a **Team snapshot**.

Items that arrived after the last visit carry a NEW tag; the page updates live while it is open. "Last seen" is kept on the
device every 30 s and in the shared data (`seen` collection, one small document per person) every 5 min.

## Shift rules, availability and case table

- **Auto sign-out:** an agent who forgot to sign out is signed out automatically 20 minutes after their end of shift (EOS). Managers and coordinators are not affected.
- **New cases** go round robin to an agent on shift; if nobody is available they wait under the owner **Queue** and go to the next available agent on shift. *Next available agent* in a transfer also considers an agent whose shift starts within the hour.
- **Canceled status:** part ordered, part delivered and CE arrival times are greyed out and not required to close. **Cabling/HOD** tick box: part ordered and part delivered are not required.
- **New case entries:** a newly added case shows in bold with a blinking red **New** beside the case number and sits at the top of the case table (newest first), followed by cases ordered by the closest reminder. It turns regular once its owner opens it.
- **No new cases near EOS:** an agent within 30 minutes of EOS is not assigned new cases. If nobody else is on shift, the case goes to the next agent to start.
- **Unavailable reason:** switching to Unavailable asks for a reason (Break, Lunch, Coaching, Admin, Other; Other takes a short note). The reason shows in Agent Status and in Settings.
- **Case table:** 100 cases per page with Previous / Next. The search box still searches every case, on any page.
- **Welcome page:** also lists cases assigned back or handed over to you; cases with a reminder are highlighted (red when due, amber when upcoming).
- **Maintenance windows:** besides Update and Edit, a case has **Add new maintenance window**. There is no limit; the newest window is the current one and every earlier window is kept (listed as Original, Update n, Window n in the case and in reports).
- **Alerts are shown once:** reminders, announcements and mentions that were already shown or acknowledged are remembered on the device and are not replayed after reopening. Acknowledgements and face claims also stay put while the server is still saving them.
- **Live updates:** changed data is pushed with the reply instead of a second fetch.

## Settings

| Variable | Meaning |
|---|---|
| `MONGODB_URI` (or `MONGO_URI`) | connection string, default `mongodb://localhost:27017` |
| `MONGODB_PASSWORD` | replaces `<db_password>` in the URI (URL-encoded for you) |
| `MONGODB_DB` (or `MONGO_DB`) | database name, default `pet_station` |
| `PET_APP_PASSWORD` | optional password asked before the app is shown |

Each app collection (`cases`, `act`, `ann`, `acks`, `mentions`, `seat`, `acct`, `config`) is a MongoDB collection of the same name.
Shared audio is in `_assets` (max 10 MB) and live-update counters in `_meta`.

## Notes

* Concurrent edits are last-write-wins per saved field (the app patches only changed fields).
* Profile passwords are salted hashes stored in `config/profileHashes`; they identify people inside the app but are
  not server-side authentication. Use `PET_APP_PASSWORD` (or SSO in front of Streamlit) to restrict access.

## Speed and live updates

* The browser checks for changes about once a second and sends one message at a time, so a slow connection cannot
  cut a save off. Saves go out at once and are answered in the same run.
* The server keeps the change counters and the last read of each collection in memory: the once-a-second check and a
  re-read of unchanged data do not wait for MongoDB. Every write updates them immediately (counters are also re-read
  from MongoDB every 2 seconds).
* The dashboard only rewrites a panel when its content changed, and a change to many cases at once redraws once.
* Checklist / revisit documentation keeps its line breaks and paragraph spacing (saved, shown and exported).
* After updating `streamlit_app.py` or `web/shim.js`: **Reboot app** in Streamlit and hard-refresh the browser.

## Test

```bash
python -m pytest -q tests                 # store, requests and sync protocol
node tests/shim_integration.js            # real app + shim + Python bridge, two simulated browsers (needs Node)
node tests/feature_checks.js              # schedule saving, export, acknowledge, reminders, maintenance window, announcements, sign-in
node tests/slow_server.js                 # saves and live updates against a slow, Streamlit-like server (DB_MS=250 for slower)
# optional, needs Playwright + Chromium: two real browser screens against the real bridge
python tests/live_host.py . 8765 &  node tests/live_browser.js 8765
```

## Login page, seasonal design and sign-in timeout

- **Team picture:** new web and mobile pictures. June John Cruz (Vendor Management) stands at the back and has his own fixed face with the same access as a manager. Every earlier face id is kept, so faces that were already claimed stay claimed.
- **Login page (DIY):** Settings → Theme → Login page (DIY), for managers only. Upload a web picture (and, optionally, a mobile picture), drag a box over each face or object, and either fix it to a profile or leave it for an agent to claim. Saved in `config/landing`, with the pictures in the asset store, so no code change is needed. Boxes moved from the current picture keep their claims. "Use the built-in team picture" switches back.
- **Seasonal theme & effects:** Settings → Theme → Seasonal theme & effects (changed by managers only; everyone else sees it read-only). Managers choose Christmas, New Year, Valentine's or Halloween and the yearly dates (default Christmas, Nov 1 to Dec 31). The design shows only between those dates and disappears on its own afterwards. Christmas adds string lights on the header, falling snow, a Santa hat on the logo, candy-cane trim on the panels, a tree with the agents' names on gifts and a countdown on the welcome page, a waving Santa in announcements, and Santa's sleigh pulled by elves across the cases table every 10 minutes. Each extra can be switched off; anyone can hide the effects on their own screen. Saved in `config/season`.
- **Sign in again after 8 hours idle:** after more than 8 hours without any click, key press or scroll, the app signs the person out (or does not restore the saved sign-in when it reopens), so the welcome page shows what changed when they sign in again.
- **Profile button:** the switch-profile button was removed from the header; Log out does the same.
- **Seasonal login picture:** in Seasonal theme & effects a manager can add a login picture for the season (same editor, starting from the current faces so claims carry over). It replaces the login page only while the season is showing and the everyday picture comes back by itself when it ends.
- **Fairy lights:** blinking fairy lights hang along the top of the cases table, the Agent Status panel, the login picture and the welcome page's Christmas card (on top of the string lights on the header). Can be switched off.
- **Naughty-list Santa:** while the Due Reminders tile blinks, about once a minute Santa pops up above the tile, waves, and then a bubble says "Ho ho ho! You are being naughty!" (or a similar line). Can be switched off.
- **No switch-profile button:** the header keeps only Log out, which does the same.
- **3D-style characters:** Santa and the reindeer pulling the sleigh are drawn with soft shading, highlights and shadows (the lead reindeer has a glowing red nose and the reindeer gallop).
- **Naughty List bubble:** Santa's bubble now says they are being naughty and are on his Naughty List (three rotating lines).
- **Light and smooth:** every seasonal animation uses only transform and opacity (no layout or repaint work), the sleigh moves with transform, settings are kept in memory instead of being re-read every second, and nothing seasonal reads or writes the database except when a manager saves. Measured at 60 fps with all effects on and 60 cases, with no long tasks.
- **Santa stays until the tile is clicked:** naughty-list Santa now stays above the blinking Due Reminders tile. When the tile is clicked (or the reminders are done) and the blinking stops, his bubble changes to a Nice List message ("you're back on my Nice List!") and he leaves after a few seconds.
- **Christmas corner:** the tree with the agents' names on the gifts and the countdown to Christmas now sit at the bottom of the Agent Status panel (instead of the dancing Santa, which was removed, and instead of the welcome page).
- **Gift announcement:** in the Christmas season an announcement opens like a present: the gift shakes, the lid pops off with confetti, Santa springs out like a jack-in-the-box, and then the announcement card pops in.
- **Sleigh every 10 minutes:** Santa and his sleigh cross the cases table every 10 minutes (and once about 20 seconds after the dashboard opens).
- **Elves in the case and alert windows:** in the case window one elf sits on the header (the title makes room for him), one scribbles on a notepad in the Case Details header, and one drags gift sacks along the bottom. In alert pop-ups (reminders, mentions, announcements, availability) lights hang along the top of the card, an elf sits on its top edge, one writes beside the card and one drags the sacks underneath, but only where there is empty space, so no field, text or button is covered.
- **More lights:** blinking lights also run along the tiles row, the case window header and section headers (with room made for them), and the welcome page cards.
- **Countdown greeting:** "Merry Christmas from the Partner Engagement Team and Vendor Management Team!"
- **Login picture fills the screen:** on any screen shape (and for any uploaded picture) the space around the picture is filled by stretching and softening its own outer edge, so there are no empty bands and nothing is cropped (every face stays clickable). At Christmas the edges also get leafy vines with poinsettias and holly berries, plus poinsettia bouquets in the corners.
- **New team picture (web and mobile):** adds Jeff Bote (Vendor Management Team - Manager, the man in the middle doing the hand sign) and Arianne Escabillas (Vendor Management Team - Developer, standing on the right), both with full manager access. June John Cruz is now Vendor Management Team - Auditor with the same access. Everyone else keeps their face id, so claimed faces stay claimed.
- **Vendor Management Team and the schedule:** June John Cruz, Jeff Bote and Arianne Escabillas are left out of the Shift Schedule table and its Excel export (they never take cases).
- **"New" clears on the owner's click:** the first time the case owner opens a new case it turns regular at once; the click is also remembered on that screen, so a slow save or an older copy from the database cannot bring the bold "New" back.
- **Cases table height:** on wide screens the cases table is exactly as tall as the Agent Status panel beside it (Christmas corner included, at least 560 px) and scrolls inside.
- **One Arianne profile:** "Arianne May Escabillas" and "Arianne Escabillas" are the same person and are merged into Arianne Escabillas (Vendor Management Team - Developer, full access, fixed face on the right of the picture, not on the shift schedule). Anything saved under the old name follows automatically: the signed-in profile, her password, and her open cases (handed to the agents on shift, or the queue if nobody is on shift). A face she had claimed earlier is freed for someone else.

## Hand-over and balancing rules (applied from the rules checklist, Nov 12)

> History: these rules were removed on Dec 2. A case stays with its owner until it is closed.

- **Online agent** = on shift by the schedule, Available, and not within 30 minutes of their own EOS. Managers and the Vendor Management Team never receive cases. Unavailable agents get no new cases and no hand-overs.
- **New cases** go to an online agent (priority first, then fewest cases). Nobody online: the case waits and goes to the first agent who is online. It is no longer given to someone whose shift has not started.
- **End of shift:** the leaving agent's open cases are divided equally between the agents online (round robin). Nobody online: they stay with the leaving agent and go to the first agent who starts or becomes available. A case handed over by hand stays with its new owner until that owner's next EOS.
- **Hand-over by hand** (banner from 60 minutes before EOS, two clicks): divided equally between the agents online. Nobody online: the cases stay with the owner, marked "Hand-over requested", and go out automatically as soon as someone is online. There is no separate queue for hand-overs any more.
- **Balancing at sign-in:** every agent online gets an equal share of the open cases; excess is clawed back from the busiest agents. Cases that were the new agent's before go back first, then untouched cases, then worked ones (newest first). Cases with a reminder due can be moved; cases a person transferred by hand to their owner are not.
- **Productivity:** every agent who handled a case gets one count, on the day it was assigned to them.

## Connection resilience and smoothness (Nov 12)

* **Hardened MongoDB connection:** automatic retry of reads and writes after a dropped connection (`retryWrites`,
  `retryReads`), idle sockets recycled after 60 s before Atlas closes them, bounded timeouts (nothing can hang the page),
  a small always-open connection pool, and a background ping every 25 s that keeps the connection warm and notices an outage
  early. Options written in your connection string still win.
* **Quiet retries on the server:** a call that hits a dropped connection or an Atlas primary switch-over is retried with a
  short back-off (up to 6 s). Real errors (bad data, wrong password) are not retried.
* **No more silent "memory only" mode on a network blip:** if MongoDB is unreachable at start or later, the app stays on
  MongoDB in "reconnecting" mode and recovers by itself as soon as MongoDB answers — no reboot or "Retry connection" needed.
  While it is down, calls fail fast (one reconnect attempt every 2 s) so the page never freezes, and the last known data
  keeps showing.
* **Saves are never dropped:** in the browser, a save that could not be completed is kept and sent again automatically
  (back-off up to 8 s, for up to 15 minutes). It is also kept in the browser's storage, so even if the page is reloaded or
  closed during an outage, the next page sends it (only changes less than 10 minutes old, so newer data is never
  overwritten). A small amber badge "Reconnecting to the database — your changes are kept and will save automatically"
  appears only while this is happening; the "Could not save" pop-up no longer shows for a temporary disconnection.
* **Smoothness check (60 cases, all Christmas effects on):** 60 fps steady, no long tasks; a full dashboard redraw takes
  about 1.3 ms and the once-a-second seasonal/upkeep work about 0.3 ms.
* `.streamlit/config.toml` turns off Streamlit's file watcher and usage stats (less background work on the server).
* Tests: `tests/test_reconnect.py` (server retries, outage, automatic recovery) and `tests/shim_reconnect.js` (browser keeps
  and resends saves, replay after a reload).


## Round robin for new cases and handover/new counts (Nov 13)

* **New cases are assigned round robin.** Each new case (Add Case, bulk upload, or a case that waited in the Queue) goes to
  the agent on shift and available whose last new case is the oldest; an agent who has not had one yet goes first. So
  everyone on shift takes a turn before anyone gets a second new case, no matter how many cases they already hold. Ties go
  to the ★ priority agent, then the order of the shift schedule. Off-shift, unavailable, near-EOS agents and the Vendor
  Management Team are skipped. Hand-overs and balancing do not change whose turn it is (stored per case as `rr`).
* **Agent Status → Cases today** now shows two counts: **↪ handover** (cases handed to the agent today by end of shift,
  manual hand-over or balancing) and then **new** (new cases received today). On a phone the two counts stack.

## Vendor Management titles and New Year season (Nov 13)

* The name/role chip between the gear and Log out now shows the Vendor Management title: **Auditor · June John Cruz**,
  **Developer · Arianne Escabillas** (the same person as Arianne May Escabillas), **Manager · Jeff Bote**. Hover shows the
  full title. The welcome page and the Profiles list use the same titles.
* June John Cruz (Auditor) has the same access as a manager. Arianne (Developer) has every manager permission, plus
  developer-only protection: only she can clear her password, release her face or delete her profile.
* A Vendor Management member still signed in from an older agent sign-in is upgraded to manager access automatically.
* **Countdown:** from Christmas Day the countdown below Agent Status counts down to New Year.
* **New Year (Dec 31 – Jan 7, follows Christmas automatically; "Then New Year" option in Seasonal theme & effects):**
  fireworks (a short show every 3 minutes, a bigger one at midnight), a flashing "Happy New Year 2027!" banner above the
  tiles (New Year's Eve: "2027 is almost here!"), a big "Happy New Year" flash with fireworks once a day when the dashboard
  opens, gold confetti, a gold header garland, and a navy/gold corner with a clock, champagne, balloons with the agents'
  names and the countdown (then "Happy New Year 2027!"). Christmas-only decorations (Santa, elves, sleigh, fairy lights)
  end when New Year starts. Managers can also pick New Year as its own season with its own options. Fireworks pause in a
  hidden tab and while a case or Settings is open; nothing blocks clicks. Measured: 60 fps during fireworks.

## Catch-up balancing (Nov 13)

> History: these rules were removed on Dec 2. A case stays with its owner until it is closed.

* An agent who has not received any hand-over since signing in — because they were Unavailable, their shift had not started
  yet, they were close to end of shift, or the data was still loading — now gets their equal share of open cases from the
  other agents online as soon as they can take cases (Available, on shift). The same rules as sign-in balancing apply
  (their own former cases first, manual hand-overs stay put).
* It is checked every 30 seconds in the agent's own browser and happens once per sign-in: it stops as soon as the agent has
  received a hand-over, or if they already hold an equal share (nobody is given cases just because).
* Fix (Nov 13): agents tagged as **coordinator** were skipped by sign-in and catch-up balancing. They now get hand-over
  cases like every other agent. The shared "Coordinator" sign-in, managers and the Vendor Management Team are still never
  given cases.

## No shared Coordinator sign-in (Nov 13)

* The leftover shared "Coordinator" identity is removed. A coordinator is an agent tagged as coordinator in Profiles: they
  sign in with their own face/name, act and are logged under their own name (no more "Coordinator" in case history,
  announcements or acknowledgements), see "My Cases" as their own, and keep the coordinator extras (see all cases,
  monitoring alerts, settings a coordinator may use).
* Coordinators receive cases like every agent: new cases by round robin and hand-overs (end of shift, manual hand-over,
  sign-in and catch-up balancing).
* Announcements no longer list a separate "Coordinator" recipient.

## Coordinator access (Nov 13)

* An agent tagged as coordinator has manager access except three things that stay manager-only: changing other people's
  role (the Coordinator tick), the seasonal theme, and the login page / login profile faces (DIY).
* Release face, Clear password and Delete member account in Profiles are for managers and the Vendor Management Team only
  (changed Nov 13). Coordinators keep everything else they had (all cases, Reports, Required checklist, schedule, timezone,
  uploads, alerts, monitoring) and still receive new and hand-over cases.

## Hand-over round limits (Nov 13)

> History: these rules were removed on Dec 2. A case stays with its owner until it is closed.

* Every hand-over (EOS, hand-over by hand, cases waiting for an available agent, balancing) is dealt **one case at a time**
  to the agent online with the fewest hand-over cases this shift, up to the **round limit**: 15 per agent in round 1; when
  every agent online has 15, the limit becomes 25, then 35, and so on, until every case is assigned.
* What counts toward the limit: hand-over cases received since the start of the agent's shift that are still theirs, open
  or closed. Closing cases quickly does not bring more cases; a case moved away by balancing stops counting for the giver.
* **New cases are not counted**: they are dealt round robin on top of the hand-over limit, and never moved by balancing.
* An agent who was Unavailable, signed in late or whose shift starts later is filled up to the round in progress as soon as
  they can take cases (checked every 30 s, again each time they come back from Unavailable), from the agents with the most
  hand-over cases, never leaving a giver below the receiver. Own former cases go back first, then untouched ones; cases
  handed over by hand to someone stay with them.
* Agent Status shows the round in progress, e.g. "Hand-over round 2 · up to 25 each".
* Fix found by simulation (Nov 13): catch-up stopped when the agent with the most hand-over cases had already closed all of
  them. That agent is now skipped and cases come from the next agent who has open ones.

## Hand-over and balancing rule conflict check (Nov 13)

> History: these rules were removed on Dec 2. A case stays with its owner until it is closed.

Audit of every place that assigns cases, plus `tests/rules_conflict_check.js`: random shifts, statuses, EOS, new cases,
closures and catch-ups run through the real app code, and every assignment is checked against the rules (never managers;
nothing left off shift or in the Queue while someone is online; only online agents receive; fewest hand-overs first / round
robin for new cases; a giver never ends below the receiver; running again moves nothing; new cases never moved by balancing;
round limit respected). 0 violations; the checker was verified by deliberately breaking the rules (it caught every break).

Conflicts found and fixed:
* Other assignment paths (a person removed from the schedule, an owner missing from an uploaded schedule, the "at EOS it will
  go to…" preview) still picked the agent with the fewest cases in total, set the owner silently and did not count it as a
  hand-over. They now follow the hand-over rule (fewest hand-over cases this shift), are logged, and count toward the limit.
* Agent Status "handover" showed cases received today (calendar day, including ones moved away) while the round limit used
  this shift's count. It now shows the same count the round limit uses.
* Every open screen ran the automatic EOS hand-over each second, so two screens could hand the same case to two agents in
  the same second. Now one screen at a time does it (20-second lease in the database; another screen takes over if it closes).
* The EOS banner still said cases are "divided equally"; it now describes the round limits. Unused old equal-split code removed.

Known by design (not conflicts): a coordinator's manual transfer can go above the round limit and is never moved by
balancing; cases of an agent who is Unavailable stay with them; cases are counted one each, whatever the severity.

## Hand-over formula, worked-only productivity and checklist attribution (Nov 13, evening)

* **Hand-over formula (replaces the 15/+10 round limits):** total hand-over cases ÷ available agents.
  * A batch (end of shift, hand-over by hand, cases waiting for an available agent) is split equally between the agents
    online: 100 cases ÷ 4 agents = 25 each. All agents leaving at the same time form one batch.
  * Each time another agent becomes available (signs in on shift, starts their shift, comes back from Unavailable), the open
    hand-over cases are divided by one more agent: 100 ÷ 5 = 20, so the new agent gets 5 from each. A giver never drops below
    the receiver; givers with no open hand-over case are skipped.
  * New cases (round robin) are not part of the total; they come on top.
  * The formula works in the background only: Case History shows a plain line ("… reached end of shift (EOS): case handed over
    to …", "… became available: hand-over case moved from …") and Agent Status shows only each agent's counts — hand-over
    cases counted as their productivity, then new cases received.
* **Productivity / Agent Status "handover":** a hand-over case counts only for an agent who updated it — added information
  (any case detail), added, completed or acknowledged a checklist item, set a reminder, added a work order, tagged a revisit
  or closed it. A new case still counts for the agent who received it.
* Every piece of information added in the case window is written to Case History (checked for every field and button).
* **Checklist items** show who added them and who completed / acknowledged them, with the time ("Added by Kenjie · 7:41 PM ·
  Completed by Karen · 7:41 PM"); older items take this from the case history; template items show "Added by System".

## Checklist applied (Nov 13, 8:45 PM)

* Dropped "balancing runs once per sign-in": the catch-up check now repeats every 30 seconds until the agent actually holds
  their share (a first check that found nothing movable no longer ends it). Once they hold it (or are within one case, or
  nobody has 2+ more), it rests until they next become available, so closing cases later does not pull in more.
* Dropped "agents involved in a move get a pop-up": automatic hand-overs and balancing moves no longer show a pop-up; the
  line in Case History stays. A manager or coordinator who transfers a case by hand still sees their own confirmation.
* All other 38 rules kept as they are.

## Naughty-list Santa stays until every due reminder is cleared (Nov 13)

* Santa pops up on the Due Reminders tile as soon as a case reaches its due time and stays there until **all** due reminders
  are cleared — clicking the tile (which stops the blinking) no longer sends him away.
* Each time a case reaches due he names its owner(s): "Ho ho ho! 🎅 Karen Sabile, you have been listed on my Naughty List 📜 —
  a case reached its due time!" (several owners are named together: "A, B and C").
* When an owner's due reminders are cleared: "✨ Kenjie Locsin is off the Naughty List — due reminders cleared! 🎁" (green).
  Between announcements his bubble shows the current list: "📜 Naughty List: … — clear the due reminders to get back on the
  Nice List!"
* When nobody is left: "… everyone is on the Nice List! 🎁" and he leaves.
* Light: the list of owners is collected in the dashboard's existing once-a-second pass (no extra scan) and the bubble is
  redrawn only when the list changes. Measured with 60 cases, Santa, sleigh, fairy lights, snow and the Christmas corner:
  58–60 fps, no long tasks.
* Update (Nov 13, 9 PM): each owner is listed once with the number of due cases beside the name ("Kenjie Locsin 10x"); another
  due case for the same owner only raises the count ("Kenjie Locsin 11x — another due case added to your count…"). An owner
  who was cleared off the list earlier today and comes back: "😄 Looks like we have someone who enjoys the Naughty List —
  Kenjie Locsin 1x is back on it!"
* The bubble never covers anything important: Santa stands on the part of the Due tile's top edge with no text, and the
  bubble tries beside him (right / left), level with his feet and above his head, keeping the spot that touches no text,
  button or tile number. If every spot would cover something, the message is shown in a strip right under the tiles (it takes
  its own space). On phones Santa and his message always sit in that strip.
* Placement is worked out only when the text or the tile position changes. Measured: 58–60 fps with all effects, no long tasks.

## Idle sign-out rules and the Agent productivity & due misses report (Nov 14)

* The 8-hour inactivity sign-out no longer applies to managers and the Vendor Management Team.
* An agent signed out for inactivity comes back as **Available** when they sign in again.
* **Settings → Reports → 🏅 Agent productivity & due misses** (same date range / account / case type filters, CSV download):
  * Per agent: new cases received, new cases updated, hand-over cases received, hand-over cases updated, update rate,
    productivity (new received + hand-over updated, the same count as Agent Status), cases closed, due misses, average and
    longest time to acknowledge, and reminders still unacknowledged.
  * Due misses list: every reminder that reached its due time before anyone acknowledged it, counted for the person who
    owned the case at that moment. If it was still unacknowledged when the case moved to the next agent it stays counted for
    the first owner (the note says who it was handed to). Shows who acknowledged it, when, and the time until acknowledged.
  * Back-tracking: cases now keep an exact ownership history (`ownh`); older cases are rebuilt from Case History
    ("Ownership transferred" and "Reminder ETA reached" lines), as far back as their history goes.
* Clarified (Nov 14): "Available on sign-in" applies only to an agent signed out because they were inactive for more than
  8 hours (including coming back to a screen left idle over 8 hours). An agent who is signed in and on a break or lunch keeps
  their status, and signing out and in by hand never changes it.
* **Performance monitor** (top of the Agent productivity & due misses view, also in the CSV): agents grouped by shift, with
  follow-through (update rate, aim 80%+), due misses per case handled (aim ≤ 0.1), average time to acknowledge (aim ≤ 30 min),
  output vs the shift's median productivity, the update rate for each of the last 4 weeks with a trend arrow, and a status
  with the reason: **Strong** (80%+, ≤ 0.1 misses per case, ≤ 30 min, nothing open), **Needs coaching** (under 50%, 0.3+
  misses per case, 2+ still open, or over 2 h to acknowledge), **On track** in between, **Not enough data** under 5 cases.
  "Last 14 days (recommended)" button; Needs coaching is listed first in each shift.

## Nov 14 (afternoon): closed cases, name merge, regional performance dashboard, realtime and speed

* **Closed cases** never take part in hand-over or balancing (blocked at the single place every move goes through). When an
  agent closes a case it is tagged to them (owner = the agent who closed it, `closedBy` kept). Closed cases that had been
  moved after closing are returned once, automatically, to the agent who closed them (or, if a manager closed it, to the
  owner at that moment) — logged in Case History.
* **Bonnylet Manalo = Bonylett Manalo** (the schedule's spelling is kept). Names are merged everywhere they are read: case
  owners, hand-over credits, ownership history, checklist and Case History, so the reports count one person.
* **Performance dashboard** (Reports → Agent productivity & due misses): grouped by **region — APJ, EMEA, AMS** — taken from
  the start time each agent works most on the shift schedule (Manila time: 05:00–11:59 APJ, 12:00–19:59 EMEA, 20:00–04:59
  AMS). The region is remembered with a date whenever the schedule is saved, so a schedule change never moves earlier
  records. Each region shows summary cards (cases handled, team follow-through, due misses, average time to acknowledge),
  a 4-week follow-through trend chart, and per agent bars for follow-through (80% target line), due misses per case and
  productivity. Only agents who are clearly not performing are highlighted in red ("Needs attention": under 40% updated,
  3+ due misses at 0.3+ per case, 3+ reminders left unacknowledged, or over 4 h on average to acknowledge; at least 8 cases).
  Full numbers and the due-miss list are folded underneath; the CSV includes the region.
* **Realtime**: the server now remembers which documents each change touched and sends a browser only the changed
  documents since its copy (one case instead of the whole collection); the browser applies them in place. Coming back to
  the tab asks for the latest immediately. Another person's change shows within about a second, without a refresh.
* **Speed / no visible refresh**: the browser↔server heartbeat runs inside a Streamlit fragment, so only that small part
  re-runs (requires Streamlit 1.37+, now in requirements.txt; older versions fall back to the full re-run). On screen, a
  dashboard section is rebuilt only when its content changed, and an open case only when that case changed — no flicker,
  open drop-downs stay open, animations don't restart. Measured with 120 cases: 60 fps, no long tasks, 1.3 ms per redraw.

## Case History fix (Nov 14, evening)

* Cause: the history of every case was taken from one shared activity list, of which only the newest 1,000 entries are
  loaded. As the team logged more actions, older entries of a case fell out of that window and disappeared from its Case
  History. Also, on a shared screen a new entry appeared only after the server echoed it back.
* Fix: every entry is now also stored inside the case itself (newest 400 per case), and Case History shows both sources
  merged without duplicates — a case keeps its full history however busy the team gets. New entries appear instantly.
* Two owner changes were not written to the history at all; now they are: renaming a person on the shift schedule (their
  cases follow the new name) and merging a duplicate name (e.g. Bonnylet → Bonylett Manalo).
* Entries from earlier days show the date as well as the time.
* Note: entries that had already dropped out of the 1,000-entry window before this fix cannot be shown again unless they
  are still in the database's activity list; everything from now on is kept.

## Every action in the case history, and faster opening (Nov 14, night)

* **Case History** is complete again for every case: the complete history of a case is loaded from the database when the
  case is opened (one quick filtered read, indexed), so entries older than the dashboard's newest-1,000 window show too —
  including who added, completed, acknowledged or edited each checklist item (old items get the names from their history).
  Reports load all history entries of the chosen period, so productivity and due misses count older cases correctly.
* History is stored once (the activity list, kept forever) — the copy-inside-the-case approach from earlier today is
  stopped so case documents don't grow and slow the app down (entries already stored that way are still shown).
* Checklist items now also show **Edited by** (name and time) when their text was changed.
* **Faster opening (browser and phone)**, measured on a phone with a slowed-down processor: about 2 s → 0.9 s until the
  styled page shows, before even counting the downloads removed:
  * Tailwind styles are pre-built into the page instead of being compiled in the browser at every start
    (visually identical, checked screen by screen; `tools/tailwind_tokens.py` + `tools/tailwind_build.js` rebuild them).
  * The two Excel libraries (~2 MB) no longer block the page: they load quietly a few seconds after start, or at once when
    an upload / download needs them.
  * The two login pictures (~0.75 MB of text inside the page) are served as separate image files, downloaded in parallel and
    cached by the browser; the page is less than half the size.
  * The first load sends only the newest 1,000 history entries and cases (what the page shows) instead of the oldest 3,000
    history entries, which the page then had to replace.

## Balancing fix: cases move as soon as an agent becomes available (Nov 15)

> History: these rules were removed on Dec 2. A case stays with its owner until it is closed.

Why cases were not moving to a newly available agent (rules that got in each other's way):

* **Balancing ran only in the joining agent's own browser** (checklist rule "the check runs in the agent's own browser").
  If her tab was closed, in the background or on a sleeping phone, nothing moved. Now the one screen that already runs the
  automatic EOS hand-over also does balancing, every 5 seconds, for any agent who became available, whether or not her own
  browser is open. Her own browser stays as a backup only when no other screen is running it (two screens moving cases at
  the same time could give her twice her share).
* **"Done" was remembered per sign-in**, so an agent who stayed signed in from one shift to the next was never balanced at
  her next shift start. It is now remembered per availability: shift start, sign-in on shift, or back to Available. Each
  one starts a fresh check; after she holds her share the check rests until the next one (unchanged rule). Done marks are
  stored in `config/baldone`, so a screen taking over does not repeat them. Sign-ins are signalled with a small document per
  agent (`avail/<name>`), not by rewriting the staff list.
* **Agents ending their shift soon were not asked to give first**: cases were always taken from whoever held the most
  hand-over cases. Now an agent whose shift ends within the next 4 hours gives first (soonest EOS first, only down to the
  share, never below the receiver), then the busiest. Those cases would be handed over at their EOS anyway.
* Back to Available now balances straight away (it used to wait for the next 30-second check).

Unchanged on purpose (your checklist): new cases are not counted in the share and never moved by balancing, and cases a
person transferred by hand stay put. So an agent with 2–4 hours left whose load is mostly **new** cases keeps those until
her EOS, when all her open cases are handed over.

Checked: new feature checks (shift start with no browser open, near-EOS agent gives first, new cases stay, rests after
share, back from Unavailable, sign-in, next shift, own browser stays out while another screen balances) and the rule
conflict fuzz now also runs the hand-over screen's balancing (60 scenarios, 0 violations, a second run moves nothing,
also with the agents' own browsers switched off).

## Productivity & due misses report update (Nov 17)

* **Every update counts for productivity.** Any case an agent updates counts: a value in a field, a checklist item, a
  maintenance window (set, updated, added, edited, end set), a reminder, closing it, and so on. Each update also marks the
  case with the agent and the day (`wk` on the case, one time per day per agent), so the count no longer depends on the
  case history being loaded. A case updated on a later day counts on that day too.
  **Productivity = new cases received + cases updated, one per case per agent per day.** Several fields or updates on
  one case on the same day count as 1. If the agent updates the same case again on another day (for example after
  receiving it again), that counts 1 for that day. The day a new case was received is already counted under New cases
  received, so updating it that day adds nothing. A hand-over case counts on the day the agent updates it. A period
  total is the sum of its days. The full numbers table has the column **Cases updated (1 per case per day)**. Agent
  Status's first number is the cases (other than that day's new ones) the agent updated that day.
* **Numbers instead of bars.** The per-region table shows Productivity, Follow-through, Due misses, Due misses per case
  and Avg time to acknowledge as centred numbers. The full numbers and due misses tables are centred too (long text
  columns stay left-aligned).
* **Graphs.** "Productivity and due misses per day" for the period (last 31 days at most), and "Productivity and due
  misses per agent" in each region. The numbers are written on every bar.
* **Excel instead of CSV.** "⬇ Download Excel" builds a formatted workbook. It has a Dashboard sheet (Needs attention rows
  in red, with the per-day chart and one chart per region), Productivity (full numbers, total row, chart), Per day (with
  chart) and Due misses.
* **Daily trend:** "Net" is now **Variance** (created − closed), on screen and in the Excel file.

One-time changes to data, like merging a person, profile or account, are done straight in the database with a separate
script that is run once. They are not added to the app.

## Productivity report: one row per agent, breakdown, guide, agent view (Nov 17, later)

* **One row per agent, in the current region.** Counts that were split by a schedule change or a time-zone difference
  are combined, and the agent is shown in their current region (today's schedule, else the last region remembered).
  This replaces the Nov 14 rule that kept older records in the earlier region. The one-time region script for
  Jovi Martinez is no longer needed.
* **Productivity breakdown** (each count is 1 per case per day):
  * New cases received: each new case counts 1 on the day it was received.
  * Hand-over cases updated: hand-over cases the agent updated, 1 for each day they updated it.
  * Own cases followed up: the agent's own new cases updated again on a later day.
  * Other cases updated: a colleague's case the agent updated.

  Productivity is the sum of these four. The full numbers table is grouped into
  ① Received → ② Updated (follow-through) → ③ Productivity → ④ Due reminders, with a Total row. The dashboard table has
  a Breakdown column ("6 new + 4 hand-over + 1 follow-up + 0 other").
* **Guide:** "ⓘ Guide: what each column means" sits above the full numbers table and is the first sheet (Guide) of the
  Excel file. The Excel file also has the breakdown columns.
* **Agents see it in their profile:** Settings → **🏅 My productivity**. It is the same report, showing only their own
  numbers, with their region's average per agent to compare. It has the same charts, due misses list, guide and Excel
  download. Managers and coordinators keep the full Reports tab.

## Scorecard and the New tag (Nov 17, later)

* **Scorecard** (Reports → 🎯 Scorecard; agents see their own card at the top of Settings → 🏅 My productivity). Each
  agent's score out of 100:

  | Measure | Points | Full points when |
  |---|---|---|
  | Follow-through (cases updated ÷ received) | 30 | 80% or more |
  | Due misses per case | 25 | 0.15 or less (no points at 0.5) |
  | Average time to acknowledge | 10 | under 1 hour (no points at 8 hours) |
  | Productivity per active day, compared with the region average | 25 | 90% of the average or more |
  | Due reminders still unacknowledged | 10 | none (1 left = 5 points, 2 or more = 0) |

  Status: On track 85+, Watch 70–84, Below target under 70. Agents with fewer than 8 cases in the period are not scored.
  Each card shows the last 4 weeks of scores and the productivity breakdown. Managers and coordinators can add a context
  note for the month (stored in `config/scnotes`), and the agent sees it on their card. Opening the Scorecard selects the
  last 28 days. The Excel download has a Scorecard sheet.
* **New tag:** only a case added with **+ Add** (or the bulk case upload) shows as New, for the agent it was added for.
  A case that is handed over at end of shift, balanced or transferred loses the tag. Older moved cases that are still
  flagged in the database are not shown as New either.

## Bulk cases, developer access, automatic EOS aux (Nov 17, later)

* **Bulk upload = old cases, never new.** Only a case added with **+ Add** is a new case. Cases loaded with the bulk upload
  have the original owner "Bulk upload" (`BULK`). They are given to agents like hand-over cases (not by the round robin),
  are never tagged New, and are not counted as "new received". An agent gets productivity for a bulk case when they
  update it, the same as a hand-over case.
* **Developer access:** on the password prompt of any profile, the Developer's own profile password also opens it (for
  maintenance), with the note "Opened with developer access". The Developer needs a password set on her own profile.
  Everyone else still needs that profile's password.
* **Automatic aux EOS:** when an agent's shift ends, the screen that runs the hand-over sets them to Unavailable · EOS.
  When their next shift starts it is set back to Available (only if it is still the automatic EOS), so they get cases
  again as before. An agent who switches back to Available after EOS (overtime) is not set to EOS again for that shift.
  EOS is not in the list of reasons an agent picks by hand.

## Productivity = updated cases only; 1–5 scorecard; name merges from the database (Nov 17, later)

* **Productivity = old cases updated (hand-over / balanced / bulk) + new cases updated**, one per case per day. A case that
  was assigned but not updated does not count. A note says so on the dashboard, above the full numbers table, in the
  guide and in the Excel file.
* The breakdown has been removed. Each agent now shows **Old cases: received · updated** and **New cases: received ·
  updated**. The full table has the columns Old cases (Received, Updated), New cases (Received, Updated),
  Productivity (old updated + new updated), Update rate, and the due reminder columns.
* **Unassigned** rows (no region, or the name "Unassigned") are not shown.
* **Scorecard, rated 1 to 5.** Each KPI is rated with the score table below. The overall score is the weighted average of
  the ratings, from 1.00 to 5.00. Exceeds 4.50+, On track 3.50–4.49, Watch 2.50–3.49, Below target under 2.50.

  | KPI | Weight | 5 (highest) | 4 | 3 | 2 | 1 (lowest) |
  |---|---|---|---|---|---|---|
  | Follow-through | 30% | 90%+ | 80–89% | 70–79% | 50–69% | under 50% |
  | Due misses per case | 25% | ≤0.05 | 0.06–0.15 | 0.16–0.25 | 0.26–0.40 | over 0.40 |
  | Time to acknowledge | 10% | ≤30 min | 31–60 min | 1–2 h | 2–4 h | over 4 h |
  | Productivity per active day vs region average | 25% | 100%+ | 85–99% | 70–84% | 55–69% | under 55% |
  | Reminders left unacknowledged | 10% | 0 | 1 | 2 | 3–4 | 5+ |

  A KPI with no value for the agent (for example no due reminders, so no time to acknowledge and nothing open) is left
  out, and its weight is shared equally by the other KPIs. An agent with no data in the period shows "No data" with no
  score. With fewer than 8 cases, the ratings are shown but there is no overall score. The Excel file has the Scorecard
  and Score table sheets.
* **Same person, two names** (Settings → Profiles, managers and Vendor Management only): choose the name typed another
  way and the name on the schedule to keep, then click **Merge**. Productivity, scorecard, due misses, case history and
  region are then counted under the kept name. Merges are saved in `config/aliases`, so no code change or script is
  needed. ✕ undoes a merge (after a refresh).

## Monthly shift schedule, attendance and Absent (Nov 17, later)

* **Monthly schedule.** Settings → Shift Schedule shows a whole month (‹ month ›). Each person has one value per day: a
  shift time, OFF, PTO or **Absent**. Values are saved by date (`msch` on each person in the staff list; about 13 months
  are kept). A day without a monthly value falls back to the weekly pattern (shown faded).
  * **Template** downloads the monthly layout for the month shown: names in column A, the dates across row 3
    (YYYY-MM-DD) and weekdays in row 4. `templates/PET_Shift_Schedule_Template.xlsx` and the built-in copy use the same
    layout.
  * **Upload** reads that layout, keeps earlier months, and sets the weekly fallback from the month. The old 7-day
    layout still uploads as the weekly pattern.
  * **Export current** writes the month shown in the same layout.
* **Region backtracking:** the region an agent had in a month comes from that month's schedule. The productivity report
  and scorecard use the region the agent worked in during the selected period (still one row per agent).
* **Log-in time and attendance:** the first time an agent is signed in to PAT for a shift (from 2 h before its start) is
  saved in `att/<name>_<date>`. Agents who stay signed in are recorded when the shift window starts.
  * **Absent:** an agent on shift with no log-in yet shows as Absent (Agent Status and Shift Schedule) and gets **no
    cases** (round robin, hand-over, balancing) until they log in.
  * Logging in clears Absent at once; it counts as **Late** if the log-in is more than 5 minutes after the start.
  * No log-in before EOS: the screen that runs the hand-over marks the day Absent automatically.
  * Attendance is counted from the day this version first runs (`config/att.since`).
* **Reports:** the productivity report shows attendance per agent, in the full table (scheduled shifts, present, late,
  absent, attendance %) and as a list (🕘 Attendance). The Excel file has an Attendance sheet.
* **Scorecard:** Attendance is a KPI (15%). 100% = 5, 95–99% = 4, 90–94% = 3, 80–89% = 2, under 80% = 1. The weights
  are now Follow-through 25%, Due misses 20%, Time to acknowledge 10%, Productivity 20%, Unacknowledged reminders 10%,
  Attendance 15%. A KPI with no value still shares its weight with the others.

## Region by date, first-month attendance, speed (Nov 17, later)

* **Region by date:** each case counts in the region the agent was in on the day they received it (received counts) or
  updated it (productivity). The region comes from that day's shift on the monthly schedule (`regionOn`). Due misses
  use the due date, and attendance uses the shift date. An agent whose region changed in the period appears in each
  region with the counts for those days. Without a change, the agent has one row as before.
* **First month of attendance** (the month tracking started in, from `config/att.since`): every scheduled shift counts
  as present (100%), except days marked **Absent** on the schedule. Automatic Absent marks are not counted or shown for
  that month. From the next month on, attendance comes from the log-in times. The live rule "not logged in by shift
  start = no cases" still applies.
* **Speed:**
  * The productivity and scorecard numbers are worked out once per data version and reused across views, dates and the
    trend (`PD_CACHE`).
  * Every case is read once into an index (credits, update days, closes, due reminders), and each period only filters it.
  * The per-day chart comes from the same pass instead of one recount per day.
  * Name and person lookups are memoised.
  * Agent Status day counts are computed once per redraw.

  Measured with 1,500 cases and 60,000 history entries: opening the productivity view went from 0.59 s to 0.10 s
  (0.05 s when reopened), the scorecard from 0.21 s to 0.01 s, and a full screen redraw from 36 ms to 16 ms.

## One row per agent, earlier region compared separately (Nov 17, later)

* A schedule or region change no longer splits an agent. Each agent is **one row in their current region** (monthly
  schedule), in the dashboard, full numbers, scorecard and Excel file.
* The days an agent worked in an earlier region during the period are kept apart (`segs`). In the scorecard,
  productivity per active day is compared with a benchmark that mixes the region averages, weighted by the agent's days
  in each region. Earlier days are compared with the earlier region, and current days with the current region.
* The tables and scorecard cards show this as "· earlier EMEA 3 days". The productivity result on the card says which
  regions the average mixes.

## Follow-through, store number, quiet alerts, coordinator on duty, steadier screen (Nov 17, evening)

* **Follow-through = total productivity ÷ total cases received**, in Agent productivity & due misses (dashboard, trend,
  full table, Excel) and in the scorecard. It can go over 100% when cases are updated on several days.
* **Store number:** a required field beside Account name in the case details (needed to close the case, logged in
  Case History). In the Weekly report, the Account Name column shows the store number, or the account name when no
  store number is set yet.
* **Quiet alerts** (Settings → Profiles, managers and Vendor Management): the people on this list get no reminder alarms
  and no alert or mention pop-ups; announcements still pop up. It starts with Joerolyn Franquelli and Jose Teves and is
  saved in `config/quiet`.
* **Coordinator on duty** (Agent Status, managers and coordinators choose; saved in `config/cod` with the history):
  * The coordinator on duty gets every pop-up and alert, shows the aux "Coordinator on duty", and gets no cases.
  * Coordinators not on duty get alerts for their own cases and mentions only. With nobody on duty, coordinators get
    everything, as before.
  * Time on duty is left out of productivity: updates made and cases received while on duty do not count.
* **Steadier screen:**
  * A case saved with a missing or odd field (no owner, items not a list, a null item, ...) could stop the whole screen
    from drawing. Every case is now tidied when it is read, and if a redraw ever fails it tidies the data and draws again.
  * The Streamlit frame height is now kept up to date (it was set once), so the app keeps filling the window.

## Blank Account Name without a store number; no lost typing on a white flash (Nov 17, night)

* **Weekly report:** the Account Name column shows the store number and stays blank when the case has none.
* **White screen:** Streamlit rebuilds the app's frame (a white flash that loses unsaved typing) when something appears
  above it or the server run fails. To stop that from happening:
  * The connection spinner and the database error no longer appear above the app; the error sits in a fixed slot.
  * The server always draws the app's frame, even if handling a request fails.
* **If the frame reloads anyway** (for example a network drop or a server restart), the case that was open and what was
  being typed (case details, Add Case) are kept in the browser (`pat_draft`, up to 2 hours). They are put back after the
  reload, with the note "Restored what you were typing", and fields that save on change are saved.

## Monthly filter by default; productivity top rating at 100% (Nov 17, night)

* **Monthly filter:** Agent productivity & due misses, the Scorecard and My productivity open on **this month** (the
  1st to today). The filter bar has a **Month** picker and **This month** / **Last month** buttons. An earlier month
  covers the whole month. Dates can still be set by hand.
* **Scorecard, productivity per active day vs the region average:** 100% or more = 5 (highest), 85–99% = 4,
  70–84% = 3, 55–69% = 2, under 55% = 1.

## Fix: the schedule reverting and the app refreshing (Nov 17, late)

What went wrong:
* **Status saves rewrote the whole staff list.** A status change (the automatic EOS aux, Available / aux, idle
  sign-in, coordinator on duty) wrote the whole staff list, including the shift schedule, from that screen's copy.
* **Computer clocks decided which copy won.** A screen ignored a newer schedule if its own last save had a later time on
  its computer's clock, so a screen with a clock a few minutes ahead kept the old schedule and kept writing it back.
  The screen that runs the hand-over was also chosen by computer clocks, so two screens could both run it and write in
  turn: the constant refreshing.
* **Reloads replayed old saves.** After a reload, settings saves left over from the previous page (up to 10 minutes
  old) were sent again.

Fixes:
* **Status saves:** `saveStatus` writes only the status fields onto the newest saved staff list (`STAFF_DOC`), so a
  status change can never put back an older schedule. Only schedule edits by a manager or coordinator write the schedule.
* **Accepting newer copies:** a newer staff list from another screen is always taken (no clock comparison). The
  automatic region-history save runs at most every 10 minutes per screen.
* **Server clock:** every screen uses the server's clock (`srvNow`, sent with every reply) for the hand-over lease and
  for save times.
* **No replays of settings:** settings saves (`config`, seats, sign-in marks) are never replayed after a reload. Other
  saves are replayed for 2 minutes only.
* **Frame height:** it is no longer recalculated on a timer (scrolling could change it and move the page). It is
  worked out at start and on resize, and the same height is re-sent every 30 s.

The schedule that was overwritten must be uploaded again once, after this update is live.

## Fix + new: zeros after a reload, database notices, COD aux, transfer several cases (Nov 18)

- **No more counters dropping to 0.** The page keeps the last data it saw in the browser. When it reloads (Streamlit
  reconnecting, a refresh), that copy is shown straight away and replaced by the server's copy as soon as it arrives.
  While only the kept copy is shown, no screen moves cases on its own and staff/status saves wait for the server's
  copy, so an older schedule is never written back. Counters show "…" while the first data is still loading.
- **Fewer "disconnected" notices.** A MongoDB hiccup shorter than 8 seconds (`DOWN_GRACE`) is retried quietly and not
  reported. The "Reconnecting" badge appears only when the problem lasts more than about 6 seconds. The connection pool
  is larger (50, wait up to 20 s). Large collections are no longer sent along with every answer (over 1.5 MB per
  collection, or 3 MB in total); the browser fetches them the normal way, so slow connections stop dropping.
- **The coordinator on duty is set to Unavailable · COD automatically.** That stops every screen from giving them
  cases, including screens still running older code. They can't switch themselves back to Available. When the duty
  ends (or moves to someone else) they go back to Available.
- **⇄ Transfer cases** (next to Add Case): tick several open cases (search and "Select all shown" help), pick a person
  or "Next available agent", then Transfer. Managers and coordinators see all open cases; agents see only their own.
  Closed cases never move. Each move is logged as "Transferred by … (several cases)".
- Tests: `tests/shim_boot_cache.js` (new), Nov 18 block in `tests/feature_checks.js`, grace period and push cap in
  `tests/test_reconnect.py`.

## Fix: background refreshes never disturb typing; everything typed is saved (Nov 18, later)

- **Refreshes stay in the background.** The dashboard redraws every second, and the open case and Settings redraw when
  another screen saves. Those redraws now keep whatever is being typed: the text, the cursor position and the focus stay
  as they were (`withKeep` around `render`, `renderCase` and `setTabTo`). A field is only reset after the person submits
  it (Enter, or a button).
- **Conflicts found and fixed.** The 1-second timer, the case-change listener and the Settings listeners each redrew
  the screen on their own rules, and some of them threw away fields that were being typed in. All of them now go
  through the same keep-what-is-typed step.
- Test: `tests/typing_keep.js` (real browser).

## Case details save exactly as before (Nov 18, latest)

- The original saving behaviour of the case details is back, unchanged:
  - a case field saves when you leave it;
  - checklist items, work/part orders, the maintenance window and the revisit save with their buttons (Add, Set, Save…).
- Removed: the 2-second autosave while typing, saving on tab leave, and the save-on-close of unfinished entries
  (Nov 18), including their `dft` case field.
- Kept: background redraws don't wipe what is being typed, and the draft keeper (Nov 17) still puts back typing after a
  page reload.
- Fixed: an open case no longer keeps showing an old value after a save from another screen, or after the page's
  kept copy is replaced by the server's. Only fields being typed in are kept over a redraw.
- The browser's kept copy is refreshed every 4 seconds (was 15) after a change, so it is closer to the latest saves.
- Test: `tests/typing_keep.js` updated; `tests/autosave_close.js` removed.

## Nothing typed in a case is lost; saving happens in the background (Nov 18, 01:20)

- **Case fields save while you type.** Store number, model number, RITM, case number and SFDC IDs are saved quietly
  half a second after the last key. The history line ("Model number updated") is still written once, when the field is
  left, as before. Account, status and severity lists save when picked, as before.
- **Closing a case by accident, or opening another case from an alert, keeps what was typed.** Entries still waiting
  for their button (new checklist item, work/part order Task ID/label, maintenance window dates, revisit) are kept with
  the case (case field `dft`, saved in the database). They are shown again when the case is opened, on any screen.
  Nothing is added until its button is pressed, and once it is, that kept entry is cleared. All buttons are unchanged.
- **Nothing visible.** No message, redraw or waiting while saving. The "Reconnecting" badge appears only if a
  database outage lasts more than 45 seconds. Unsaved changes are kept and sent automatically meanwhile.
- Tests: `tests/keep_on_close.js` (new, real browser) and `tests/typing_keep.js` (updated).

## Fix: the coordinator on duty is always Unavailable · COD (Nov 18, 02:00)

- Before, the aux changed only at the moment someone picked the coordinator on duty on an updated screen. A duty set
  earlier, or a status changed by an older screen, stayed Available.
- Now `codEnforce()` keeps it right. The screen that runs the hand-overs checks every second, and the coordinator's own
  screen every 5 seconds:
  - the coordinator on duty is set to Unavailable · COD;
  - anyone left on aux COD who is no longer on duty goes back to Available.
- It waits until the schedule and the duty are loaded from the database, so it never acts on half-loaded data.

## Store number: N/A or type it; Weekly report uses the account name for N/A (Nov 18, 02:15)

- In case details, Store number is now a list:
  - **N/A** saves "N/A". It counts as filled, so the case can be closed.
  - **Type store number** shows a box under the list to type the number. The number saves as before, quietly while
    typing, with the history line written when the box is left.
  - Switching from N/A to Type clears the N/A.
- Weekly report (screen and Excel), Account Name column:
  - shows the store number when there is one;
  - shows the account name entered in the case when the store number is N/A;
  - stays blank when nothing is set.

## Faster opening (Nov 18, 02:35)

- **The data sent with the page is ready in memory.** A background thread on the server refreshes it every 3 seconds
  while the app is in use (`WARM_EVERY`, `WARM_IDLE`). Opening the app no longer waits for every collection to be read
  from MongoDB.
- **Only what changed is read again.** Each collection is cached by its own change counter and changed ones are read in
  parallel. Before, any single change made the next page open re-read all collections one after another.
- **Attendance is no longer sent with the page.** The page always reads it from the server with a date filter, so the
  copy was never used (`NO_MIRROR`). It is also no longer pushed to every browser on each sign-in.
- **The font no longer holds up the first screen.** The Google font loads in the background.
- With the kept copy from earlier tonight, a browser that has opened the app before shows the last data immediately,
  then the live data.
- Local measurement with 1,500 cases, 3,000 history lines and 4,000 attendance records: cases on screen in 0.5–0.8 s
  after the page arrives. On Streamlit Cloud, an app that has gone to sleep still needs its wake-up time first; that
  part can't be changed from the app.
- Test: `tests/test_mongo_cache.py` (only changed collections re-read; attendance not sent).

## Keep-awake (Nov 18, 08:45)

- `.github/workflows/keep_awake.yml` runs every 3 hours, and from the Actions tab with "Run workflow".
- It runs `tools/keep_awake.py`, which opens the app in a headless browser.
  - A plain web request (curl/ping) no longer wakes a Streamlit Cloud app: a sleeping app shows "This app has gone to
    sleep" and its "Yes, get this app back up!" button has to be clicked in a browser. The script clicks it, waits
    until the app has loaded, and tries three times before reporting a failure.
- Setup: add a repository secret `APP_URL` (Settings → Secrets and variables → Actions) with the app's address, e.g.
  `https://your-app.streamlit.app`.
- GitHub turns scheduled workflows off after 60 days without commits to the repository. If that happens, re-enable the
  workflow on the Actions tab.

## Fix: ownership history and scorecard timing; tick boxes in the case list (Nov 18, 10:30)

- **"Received" time of a case.** A case that had not been handed over yet used its last-update time as the time its
  first owner received it. So its "received" day moved every time the case was updated, and the first entry of the
  ownership history (written at the first hand-over) carried that wrong time. Now it is the earliest known time of the
  case: its first history line, or any recorded hand-over (`caseStart`, `credOf`, `ownTimeline`). Cases already
  stored are read correctly too; nothing has to be changed in the database.
- **Due reminders after end of shift.** When an agent reaches EOS and nobody is available, their cases stay with them
  until the first agent comes online (the hand-over runs in the open PAT screens). A reminder that fell due in that
  gap used to count as a due miss for the agent who had already gone home.
  - Now it counts for the agent who received the case next, timed from when they received it.
  - If the departed owner acknowledged it first, it stays with them.
  - The Due reminders table explains it: "Due after X's end of shift: counted for Y from when they received the case".
- **Clearer history line.** A hand-over made long after EOS now reads: "X reached end of shift (EOS) at <date, time>;
  nobody was available then: case handed over to Y, the first agent available".
- **Tick boxes beside each case.** "⇄ Transfer cases" now puts a tick box at the start of every open case row in the
  PET Cases list (agents: their own cases).
  - A blue bar above the list shows how many are selected, with "Select all on this page", Clear, "Transfer to" and
    Transfer.
  - Ticking a box does not open the case.
  - "✕ Done selecting" removes the tick boxes. The separate pop-up list is gone.

## Fix: every action is saved and counted in productivity, due misses and the scorecard (Nov 18, 11:45)

- **History lines and attendance are never dropped.** Case history lines (`act`) and attendance records (`att`) that
  could not be saved right away (connection or database trouble) used to be thrown away: after 15 minutes without a
  connection, or 2 minutes after a page reload.
  - They now stay in the browser's outbox and are sent as soon as the database answers.
  - The browser retries every minute and keeps them for up to 7 days.
  - Each is its own record, so sending one late cannot overwrite anything newer.
  - Settings and case saves keep the earlier rules.
- **Reports read the whole period.** The Agent productivity & due misses table, the scorecard, the agent profile and
  the Excel export now read every history entry of the period from the database, one day at a time. One query used to
  stop at 20,000 entries, so a busy month lost entries at random.
  - The scorecard and the Excel export also wait for that data now. Before, only the productivity table loaded it.
- **Older cases are included.** A screen keeps only the 1,000 newest cases. Cases outside those that were worked on in
  the period are now read from the database for the reports. Their updates, received cases and due misses count;
  before, they were left out.
- **Every hand-over gets its history line.** A second automatic hand-over between the same two people on the same day
  was taken for a repeat and not logged. Now each one is logged.
- Nothing else changed.

## Fix: saves without delay, no white-screen hiccup (Nov 18, 16:00)

- **Cause.** The page sent everything it was waiting for in one message to the server. Since 11:45 the reports read a
  whole month of history (and older cases) that way, which made one very large answer. Saves waited behind it (the
  delay), and an answer that big could choke the page (the white screen).
- **Saves first, small messages.** Every message now carries all waiting saves first, then at most 2 list reads and 25
  single reads. The rest follow in the next messages, so a save is never stuck behind a big read.
- **Fewer, smaller report reads.** The period's history is read a week per query instead of a day per query. A week
  that reaches the 20,000-entry cap is read again day by day, so nothing is cut off.
- **Faster typing saves.** Case fields save 0.3 s after the last key (was 0.5 s).
- **Less work in the browser.** The kept copy of the data is written to browser storage every 20 s (was 4 s) and when
  the tab is hidden or closed. Writing it is heavy and could make the page stutter.
- Test: `tests/shim_batching.js` (new).

## Quiet background work; more entries saved in real time (Nov 18, 16:20)

- **No loading or connection notices for short trouble.** Reconnecting, a slow first answer and a passing storage
  error are handled in the background. The small notice at the bottom left appears only if the trouble lasts more
  than a minute. The "MongoDB not connected" warning (a setup problem: nothing is saved) still shows after 6 seconds.
- **No loading sign in the counters.** While the very first data arrives, the counters stay empty instead of showing
  "…". A browser that has opened the app before shows its kept copy straight away.
- **More entries saved while typing.** These save quietly 0.4 s after the last key; the history line or the "Note
  saved" message still comes once, when the box is left, as before:
  - editing a checklist item's text;
  - the scorecard context note.
- Already saved while typing, unchanged:
  - case fields (store, model, RITM, case number, SFDC IDs);
  - entries waiting for their button (new checklist item, work/part order, maintenance window dates, revisit), kept
    with the case.

## Fix: entries save as you type, no waiting (Nov 18, 17:30)

- **Saved on every key.** Case fields (store, model, RITM, case number, SFDC IDs), checklist item edits and the
  scorecard note are handed to the save on every key; there is no pause timer any more. Entries waiting for their
  button are kept with the case 0.15 s after a key (was 0.4 s).
- **No waiting for a pause.** A case is saved within 0.25 s of a change, even while typing continues. Before, each key
  restarted the timer, so nothing was saved until the typing stopped.
- **Saves never wait behind reads.** A message that carries saves now carries only the saves, so its answer comes
  straight back.
- **No flicker back to an older value.** While a save of a case is waiting or on its way, copies of that case coming
  from the server are held back until every save is done.
- Local two-screen check: the second screen showed a store number about 0.2 s after the last key.

## Fix: the app resetting to older data and closing the open case (Nov 18, 18:40)

- **Cause found: server memory.** The server kept read results in memory. Results of an older version stayed until 400
  had piled up, and very large results (a week of history for a report, up to 20,000 entries each) were kept too.
  With several people opening reports, the app's memory filled up and Streamlit Cloud restarted the app. Every open
  page then reloaded, showed its older kept copy, closed the case being worked on, and the live data came back only
  when the app was up again, minutes later.
  - Results with more than 3,000 entries are no longer kept (`READ_CACHE_DOCS`).
  - An older version of a collection is dropped as soon as a newer one is read.
  - At most 200 results are kept (was 400).
  - The size check for pushing data to the browsers now uses a small sample instead of converting a whole collection
    to text on every change, which also used a lot of memory and processor time.
- **Smaller report reads.** Reports read the period's history one day per query again. The page sends them 2 at a
  time, so each answer stays small for the server and for the page.
- **The open case comes back.** If the page reloads for any reason, the case that was open reopens by itself once the
  data is there (if it was open in the last 15 minutes and not closed by the user). Its typed entries are kept, as
  before.
- Tests: `tests/test_mongo_cache.py` (memory stays bounded) and `tests/reopen_after_reload.js` (new, run like
  `live_browser.js`).

## Download all data in one click (Nov 18, 20:00)

- Reports → **⬇ Download all data (Excel)** (managers and coordinators) downloads `PAT_All_Data_<date>.xlsx`.
- **Summary** sheet: when and by whom it was downloaded, and each sheet with its number of records.
- **One sheet per collection**, every record and every field:
  - cases, act (case history), att (attendance), config (settings), ann, mentions, acks, seat, avail, acct, seen;
  - a **Shift schedule (staff)** sheet, one row per person.
- **Formatting:**
  - green header row, frozen, with filters;
  - borders and banded rows;
  - columns sized to their content;
  - times as real dates (yyyy-mm-dd hh:mm, local time);
  - nested values (checklist items, ownership history…) as readable text.
- **Nothing is cut off.** Big collections are read a month at a time (a day at a time if a month is very large).
- Each download is logged ("All data downloaded").

## Nov 19 (01:45): Excel download, CSR only, COD approval, passwords, smoother reloads, clear cache

- **Agent productivity & due misses Excel.**
  - The download waited for every read of the period (up to 50 round trips), which could take very long; it now waits
    at most 20 s for that data.
  - A graph that cannot be drawn within 6 s is left out instead of holding the file.
  - Every cell is now a clean text, number or date (`xv`). A "not a number" or a raw object made Excel repair the file
    on opening and drop its formatting.
  - The page may now send 4 small list reads per message (was 2), so report data arrives faster.
- **CSR only.**
  - Add Case has a "🧾 CSR only" tick box (case field `csr`).
  - A CSR only case has no CE arrival time, maintenance window, Lift / Cabling/HOD tick boxes or revisit, and those
    are not asked for when closing.
  - Its statuses are Ordered, Escalated, Shipped and Delivered, and the case shows a "CSR only" tag.
- **Manual transfers need the coordinator on duty's approval.**
  - A transfer made by hand (Transfer, Next available, or several ticked cases) becomes a request kept with the case
    (field `xreq`). The case shows "⏳ Waiting for approval", and the person who asked can cancel it.
  - The coordinator on duty gets a notice (bottom right, with a sound) listing each request with Approve, Reject and
    Open case.
  - Approved: the case moves to the person asked for (or the next available agent).
  - Rejected: it stays where it was.
  - Both are written in the case history, and the person who asked gets a message.
  - Without a coordinator on duty, or when the coordinator on duty transfers, it happens at once as before. Automatic
    hand-overs and balancing are unchanged.
- **Clear password works.** Every browser used to merge its own older copy of the passwords back in and save it again,
  so a cleared password came back a few seconds later. The database copy now decides; this browser's copy is used
  only right after a change made here, or when the database has none yet.
- **Realtime saving: old conflicting code removed.** The Nov 17 draft keeper still put back case details typed before
  a reload and saved them again, which could overwrite newer values and log them twice. Case details now save while
  typing, so the draft keeper is limited to the Add Case form. Unfinished case entries are kept with the case in the
  database (Nov 18).
- **Reloads no longer show tiles without cases.**
  - The copy of the data kept in the browser moved from localStorage to IndexedDB. localStorage holds only about 5 MB
    of text, so with many cases the copy was too big and dropped.
  - After a reload the dashboard and cases show at once from this copy, while the live data loads in the background.
  - The app's frame now shows the app's background colour while loading, instead of a white flash.
- **Settings → Timezone and Data → "🧹 Clear cache and reload".** It clears this browser's kept copy of the data and
  other copies of database data, then reloads. It never removes saved data: cases, the history of every action,
  attendance and settings are in the database. Unsent changes (outbox), the Add Case draft, the sign-in and the theme
  stay.
- **Outdated code removed** (never used anywhere): `applySnd`, `bulkList`, `nextId`, `saveAruba`. Functionality is
  unchanged.

## Nov 19 (02:30): no interruptions while typing; leaner server

- **The open case no longer refreshes while someone types in it.** Every save made while typing came back from the
  database a moment later. That echo, and each new history line, redrew the whole case under the person typing, so it
  looked as if the case reloaded and a key could be lost. These updates now wait while the cursor is in a case field
  and are shown as soon as the field is left (`caseRedraw`). Saving while typing is unchanged.
- **Leaner server.**
  - Removed the background thread added on Nov 18 that re-read the data every 3 seconds.
  - Removed the extra threads used to read collections in parallel. Unchanged collections still come from memory.
  - Removed the "last use" tracking that only that thread needed.
  - Less memory and processor work means fewer reasons for Streamlit Cloud to restart the app.
- Nothing else changed.
- About page reloads: Streamlit Cloud restarts the app, and every open page reloads, each time new files are pushed to
  GitHub and when the app runs out of memory. Pushing updates outside working hours avoids the first.

## Fix: a cleared profile password stays cleared (Nov 19, 08:20)

- Clearing a password now keeps an empty entry for that profile in `config/profileHashes`, instead of deleting it.
  - Screens still running an older version merge their own saved copy into the database copy and save the result.
    With the entry deleted, their old password filled the gap and came back minutes later.
  - An empty entry in the database now wins over their copy, so nothing is saved back.
- When two copies of the same profile meet, the cleared one wins (`normalizeProfileHashes`).
- Setting a new password later works as before. Only the password section changed.

## New log-in picture (Nov 19, 09:00)

- The log-in page uses the new team picture: web 1672×941 and mobile 937×1678 (both WebP, inside `web/pet_station.html`).
- Every face keeps its seat id, so claimed faces stay claimed and every profile is unchanged. Only the face areas were
  re-measured for the new pictures (`SEAT_GEO_B`, `LP_B`).
- New face `d1`: **Maricar Dela Cruz**, front row in the green blazer, next to Jeff Bote.
  - Role "Director", with the same access as the managers (`MGR_SEATS_B`, `MGR_ROLES`).
  - Like the managers she is not part of the shift schedule and gets no cases (`isMgr` also recognizes "Director").

## Nov 19 (21:00): canceled cases, weekly maintenance window, first log-in, due misses

- **Canceled cases.** The maintenance window is optional when closing a case with status Canceled (`missingFields`).
- **Weekly report.** The Maintenance Window column shows only the current window ("start to end"), without the
  Original / Update / Window tags (`mwX`). The case details still show the full history of the window.
- **Attendance log-in time.** Only the first log-in of the shift day is recorded.
  - The record used to be written again whenever the attendance list had not finished loading (right after a reload,
    or on a second computer), so a later time replaced the first one.
  - Now it waits for the list and checks the saved record in the database before writing.
  - Example: a 10 PM shift, first log-in at 10 PM → the log-in time stays 10 PM.
- **Due misses.**
  - A miss counts for whoever owned the case when the reminder fell due, compared against when it was acknowledged.
  - The Nov 18 rule that moved such misses to the next owner is removed; it counted misses for people who did not
    have the case then.
  - Who owned the case when now comes from the ownership history saved with the case and also every "Ownership
    transferred" line in the case history (`ownTimeline`). The saved list could miss hand-overs made by other or
    older screens.
- Only these parts changed.

## Clean-up: outdated code removed (Nov 20)

Removed (not used anywhere; nothing changes for users):

- **Old log-in picture side strips** (`.lext`): two image strips cut from the edges of the previous log-in picture, plus
  their styles. They had been hidden for good (`display:none!important`) since the picture is extended to the screen
  edges another way (`.lx`). About 19 KB.
- **Styles for elements that no longer exist:**
  - `#tabs` (old tab bar);
  - `.s-arm2` (second Santa arm);
  - `.sl-elf` (elf in the sleigh);
  - `.ssn-pushed` / `.ssn-pushed-r` with `@keyframes tilePush` / `tilePushR` (old naughty-list tile push, replaced by
    `.ssn-bump`).
- **Unused JavaScript:**
  - `relevant()` (old case filter);
  - `isOn()` (old on-shift check, replaced by `onShiftAt`);
  - `DEF` (empty demo list);
  - `NONOTE` (old note switch);
  - `RT_T` (timer of the old save delay);
  - `pct()` (unused percent helper in the productivity table).
- Removed earlier: `applySnd`, `bulkList`, `nextId`, `saveAruba` (Nov 19); the background data thread (Nov 19);
  the Transfer cases pop-up list (Nov 18).

Still in place, listed for review (each one works and is in use or kept on purpose):

| Item | What it is | Note |
|---|---|---|
| Old text copy reader in `web/shim.js` (`pet_boot_cache`) | reads the kept copy saved before Nov 19 | can go once every browser has opened the Nov 19 version |
| Seasonal decorations (Christmas, New Year, Valentine's, Halloween; Santa, naughty list) | shown by date, can be turned off in Settings | feature |
| DIY log-in picture editor | upload a picture and mark faces (Settings) | feature; not needed if only the built-in picture is used |
| Local storage (`MemStore`) in `streamlit_app.py` | used when MongoDB is not set up, and by the tests | keep |
| `tools/keep_awake.py`, `.github/workflows/keep_awake.yml` | keep-awake | only if that GitHub workflow is used |
| `Dockerfile`, `.env.example` | running PAT outside Streamlit Cloud | optional |
| This README's change history | notes for every update | can be shortened |

## Fix: after a reload the dashboard showed an old sample schedule (e.g. only "Lucille Layug") (Nov 20, 12:10)

- **Cause.** The page starts with a built-in sample schedule (the old demo list, which includes Lucille Layug). With
  the database on, that list was used until the real schedule arrived:
  - **Shown:** after a reload or a crash, the dashboard showed the sample agents for a moment.
  - **Saved:** a status save in that moment (aux, available, sign-in) built the schedule from the sample list and
    wrote it to the database.
  - **Saved:** if the schedule document did not come back on one answer, a manager's screen saved the sample list
    as the schedule. Every screen then showed the old data until someone fixed it.
- **Fix.**
  - With the database on, the page starts with no sample agents (only the manager profiles) and waits for the real
    schedule.
  - The sample entries are tagged (`demo`). A schedule containing them is never saved (`hasDemo`).
  - A status save before the real schedule has arrived does nothing.
  - The automatic "save the schedule when none exists" is removed; a manager adds or uploads the schedule instead.
  - The local demo mode (no database) still uses the sample list.
- Tests: the test databases now start with a schedule put in by the test itself.

## Fix: the app suddenly going white and reloading (Nov 20, 12:25)

- **Cause.** Streamlit keeps the app's frame only while every run of the server script draws it. If a run fails
  before or while drawing it, Streamlit shows an error box in its place (hidden on this page, so the screen turns
  white). The next good run draws a new frame, which is a full reload, and the page then showed its older kept copy
  until live data arrived. Three things could make a run fail:
  - **Values that are not valid JSON.** A date object or a "not a number" in a stored document could not be handed
    to the frame, so drawing it failed.
  - **The sidebar or the storage status check.** If either raised an error, the run stopped before reaching the frame.
  - **Any other error while drawing.**
- **Fix** (`streamlit_app.py` only):
  - Every answer handed to the frame is checked and, if needed, cleaned into valid JSON first (`json_safe`). Valid
    answers pass through untouched.
  - If drawing the frame still fails, it is drawn again at once with a plain answer, so the frame is never replaced.
    The page then simply asks again.
  - The sidebar and the storage status check can no longer stop the run before the frame is drawn.
- Restarts of the app by Streamlit Cloud (a push to GitHub, running out of memory) still reload every open page. The
  open case comes back and typed entries are kept (Nov 18–19).
- Test: `tests/test_frame.py` (new).

## Nov 22: clean-up, realtime saving only, every Case History entry kept (with the IM•LOGIC bridge)
Built on the version with the IM•LOGIC ⇄ PET message thread (`im_pet_bridge.py`, see `IM_LOGIC_BRIDGE.md`). Nothing was
removed from what users can do.
* **Saving is realtime only.** Case entries already save as you type (bundled every 0.25 s). The last change waiting in that
  bundle used to be lost if the page was closed, reloaded or put in the background within 0.25 s; it is now sent at once
  (`flushSaves()` on page hide / close). The draft kept on page close is now really sent too (it waited for the same bundle).
* **Every Case History entry is kept.** A field's history line is written when you leave the field. If the page was closed or
  reloaded while still typing, the value was saved but its history line was not; the field is now finished first, so the
  line is written. IM•LOGIC messages that arrived while PET was closed (up to 7 days back) now also go into the case
  history, with the message's own time and id, so every screen writes the same single entry (it used to take only messages
  from the last 10 minutes).
* **IM•LOGIC thread glitches fixed.** A sent reply or a new IM•LOGIC message did not show while the cursor was in the case
  (the redraw waits until typing stops, and the reply box is in the case). The thread now updates in place, without redrawing
  the case. An unsent reply is kept like other unfinished entries (also after a reload). On the server, the message checks
  use database indexes (they stay quick as the thread grows) and fail fast while MongoDB is unreachable, so they can never
  hold up the page.
* **Removed (outdated):** the 34 calls to the old general-action loggers that no longer recorded anything (`glog`, `aglog`);
  the reader for the old text copy of the data (replaced by IndexedDB on Nov 19), whose leftover is now cleared from the
  browser storage to free space.
* Tests: `tests/live_bridge_pet_side.js` (PET's side of the IM•LOGIC thread, the other app simulated through the shared test
  file), new checks in `tests/feature_checks.js`, `tests/shim_boot_cache.js` now uses an IndexedDB stand-in.

## Attendance: 24-hour log-in times; late lowers attendance (Nov 23)
* The **Logged in** time in the attendance list (Reports) and its Excel sheet is now in the 24-hour format of the schedule
  (e.g. shift `09:00-18:00`, logged in `09:07`), so a late log-in is easy to see. When the log-in was on another day than
  the shift (early for a night shift), the date is shown before the time.
* **A late log-in now lowers attendance.** A late shift counts only for the part of it the agent was logged in for:
  credit = 1 − minutes late ÷ shift minutes (e.g. 54 min late on a 9-hour shift = 90% for that day). On time (within the
  5-minute grace) = 100%, absent = 0%. The attendance % in the report, the totals row, the scorecard and the Excel export all
  use this. The counts (present / late / absent) are unchanged.
* (Nov 23, 14:30) A **LATE** tag now shows beside a late log-in time in the attendance list (e.g. `09:07 LATE`), and in
  the Excel sheet's "Logged in" column.

## Report builder: running SLA time, last / next action, next action due time (Nov 23)
New columns you can add in **Reports → Report builder** (they also go into the Excel export and saved templates):
* **Running SLA Time (from MW start)**: time since the *current* maintenance window started (the latest updated window, if it
  was changed), up to now, as hours:minutes (e.g. `27:05`). It stops at the closing time once the case is closed
  (`26:05 (stopped at closing)`). `Not started` while the window is still ahead; empty when no window is set.
* **Last Action**: the checklist task acknowledged last, with when and by whom.
* **Next Action**: the checklist task with the reminder currently set (the earliest one not yet acknowledged); empty once closed.
* **Next Action Due Time**: that task's reminder time.

## Fix: agents logged in but shown Absent with no log-in time (Nov 23, 20:30)
The log-in was recorded only at the moment of signing in. It was missed when the attendance list had not loaded yet at that
moment (common right after opening the page), when the agent was already signed in from before (page reopened or reloaded
with the saved sign-in, or signed in for the previous day), or when they signed in more than 2 hours before the shift.
Now it is also checked when the attendance list arrives and every 20 s while an agent is signed in. The time recorded is
when the agent was first signed in on the page for that shift (not the time of the check), so lateness is right, and a write
that did not get through is retried with that same time. The first log-in of the day is still never replaced by a later one.
Days already shown Absent for agents who are signed in now get their log-in recorded as soon as they open PAT.

## Hand-over queue, faster opening, last / next action from the checklist (Nov 24)
**Hand-over queue (replaces the EOS split and agent-to-agent balancing)**
* At EOS every open case of the leaving agent goes to the **Hand-over Queue** (shown as the owner, and as a yellow line
  above the cases: how many are waiting, how many are high priority and past due). A hand-over requested by hand before
  EOS ("Hand over my open cases") goes to the queue too.
* Each available agent (on shift, Available, logged in, not within 30 min of their own EOS) gets **5 cases** from the
  queue, and **another 5 every hour** after their last batch. An agent who becomes available gets their 5 straight away.
* Order: **high priority** first, then cases whose reminder is **already past due** (most overdue first), then the
  **nearest due**, then the rest (oldest first). One round's cases are dealt one by one to the agents with the fewest, so
  urgent cases are spread out. The agent who sent a case to the queue does not get it back in that
  same shift; from their next shift on they can receive it again (updated 11:40), so a case that stays open for days and
  has been with every agent still always goes out.
* Cases are no longer moved from one agent to another when someone becomes available (that balancing is switched off);
  that agent gets their batch from the queue instead. **New cases (round robin) are unchanged.**
* While a case waits in the queue, a due reminder is not counted as a miss for any agent. Case History shows the move to
  the queue and the assignment from it. Productivity is unchanged (the agent who receives and updates it gets the credit).

**Faster opening:** the data sent with the first answer when PAT opens is now compressed (about 8–10 times smaller,
e.g. 1.4 MB → 145 KB for 900 cases), so it reaches the browser much sooner. The browser unpacks it; nothing else changes.

**Report builder:** *Next Action* is now the item added **last** to the checklist (any day), *Last Action* the item added
before it (with when and by whom it was added), and *Next Action Due Time* the reminder time of that last item.

Tests: new "Hand-over queue" checks in `tests/feature_checks.js` (the old split/balancing checks are kept by name and reported
as RETIRED), `tests/rules_conflict_check.js` checks the queue rules (at most 5 an hour, never held back while an agent can take
a batch), `tests/test_store.py` reads the compressed first answer.

## Settings: hand-over batch size; report builder: SLA time remaining, account name option (Nov 24, 12:15)
* **Settings → Shift Schedule → Hand-over queue:** the number of cases each available agent gets from the queue every hour
  (default 5, from 1 to 50). Managers and coordinators can change it; it saves as you type and applies on every screen.
* **Report builder – SLA column** (now *SLA Time Remaining (until MW start)*, updated 12:35): the time left from the moment
  the report is extracted until the current maintenance window **starts**, as days and hours:minutes (e.g. `2d 05:30 left`).
  Once the start has passed: `Started 1d 03:05 ago`. A closed case is counted at its closing time (`… (at closing)`). No
  maintenance window: `No maintenance window data`.
* **Report builder – Account Name column shows:** choose *Store number (account name if the store is N/A)* (as before, the
  default) or *The actual account name*. The choice is saved with report templates. The weekly report is unchanged.

## Transfer to the hand-over queue; fix: agents signed in but still Absent (Nov 24, 16:45)
* **Transfer options:** *Hand-over Queue* is now in the case's *Transfer ownership* list and in the list for ticked cases
  ("Transfer to"). The case goes to the queue and out from it like the EOS cases (the agent who sent it does not get it back in
  that same shift). Case History: "Moved to the hand-over queue by …". The coordinator-on-duty approval works as for any
  manual transfer.
* **Attendance fix:** a log-in shown on the agent's own screen was not always saved. When the save did not get through (slow or
  lost connection) the screen still counted it as done and never tried again until a reload, so everyone else saw the agent
  Absent with no log-in time. A log-in now counts as done only once the database has it, and is retried every 20 s with the same
  first time. Second, independent source: every signed-in screen notes in the database every few minutes that it is signed in
  and since when; the hand-over screen records the log-in from that note for an agent on shift who has none, and does not mark
  someone Absent who was signed in during the shift.

## Fix: attendance still not updating; open pages now pick up updates by themselves (Nov 24, 17:30)
* **Why the fixes did not show:** a page left open keeps running the version it was opened with. Agents who keep PAT open
  all day were still running the older code (with the attendance bug) after the update. Now every answer from the server
  carries the version of the page it hands out; a page with an older version **reloads itself quietly** when it is safe:
  in the background, or after 60 s without typing or clicking and with nothing being typed in. Unsaved changes are sent
  first and the open case opens again. (Never more than twice per version: no reload loops.)
* **Accurate log-in time after a reload:** when the page is reopened or reloaded with the saved sign-in, the log-in time is
  the time the agent signed in, if the page was open until a few minutes before (signed in all along); otherwise (the
  page had been closed) it is the time they came back.
* The hand-over screen's backup (sign-in notes) also works for pages still on the older version: it counts from the
  first note of an unbroken run of notes.
* **After this update, every open PAT page must be refreshed once** (pages on the older version cannot reload themselves).
  From then on, updates reach open pages automatically.
* Tests: `tests/live_new_version.js` (quiet reload, never while typing), new checks in `tests/feature_checks.js` and
  `tests/test_frame.py`.

## Agents on a day off never get cases (Nov 24, 18:20)
An agent whose day is **OFF or PTO** on the schedule is not given cases, also not by a manual transfer: the case's
*Transfer ownership* list and the list for ticked cases show them as "(day off)" and they cannot be picked; a transfer (or an
approved transfer request) to them leaves the case where it is, with a note; no automatic move gives them a case either.
A night shift from the day before that is still running counts as on shift.

## Fix: agents logged in but still Absent with a blank log-in (Nov 25)
**Cause found:** every screen kept a live copy of **100 days** of attendance. Each log-in changed it, and every open screen then
downloaded all 100 days again (hundreds of KB, growing every day). On slower connections that download did not finish, so screens
kept showing an old copy (agents Absent, no log-in time), and an agent's own screen did not record the log-in at all until that
download had arrived.
* The live copy now holds only the **last 3 days** (small and quick on every screen). Older days are read once in the background
  (15 s after opening, every 30 min, when Reports or the Shift Schedule is opened, and before the productivity Excel export) for
  reports and the schedule. An older day is never counted Absent just because it has not been read yet.
* The agent's screen records the log-in **at once**, without waiting for any list: it checks the saved record of the shift first
  (the first log-in of the day is still never replaced by a later one), then saves, and retries every 20 s until it is saved.
* The log-in time is when the agent signed in (also after reopening PAT with the saved sign-in, if the page was open until just
  before), so lateness and attendance % are right.
* Test: `tests/live_attendance.js` (an agent signs in / reopens PAT; the manager screen stops showing Absent within seconds, with
  the right log-in time).

## Playful style, faces next to names, tool links by case type (Nov 25)
* **Playful style** (on by default; Settings → Theme → *✨ Playful style*, per screen): rounded tiles and cards, soft shadows,
  little bounces on hover, Nunito / Baloo 2 lettering. Only shapes, shadows, lettering and motion change: every colour still comes
  from the selected colour theme or image skin, and seasonal themes (snow, lights, garlands, Santa…) are untouched. With a
  non-default font chosen in the theme, that font is kept. Motion is off for screens set to reduce motion or with effects off.
* **Faces:** the face each person claimed on the team picture now shows next to their name at the top, and next to the case
  owner in the cases table (initials as before when no face is claimed).
* **Tool links (Settings → 🧰 Tools, managers and coordinators):** each tool has a name, emoji, colour (or the theme colour), the
  **case types** it is used for (Aruba, AT&T, Foundation) and a link with case fields in curly brackets: `{sfdc}` (first HPE Case
  ID), `{arubaNo}`, `{attNo}`, `{ritm}`, `{store}`, `{account}`, `{model}`, `{id}`. Every case of those types shows the tools as
  tiles at the top of the case window, already pointing at that case, opening in a new tab; a tile whose number is still empty is
  greyed out ("needs …"). A *Copy IDs* tile copies the case numbers. Optional "Tool opened" line in Case History. *Test with a
  case* shows the exact links. Saved as you type (config/tools) and on every screen. No tools set up = nothing shown.
* Test host (`tests/live_host.py`) now also serves the login picture, so faces can be checked locally.
* (Nov 25, 14:40) **Playful case window and Settings**, in the style of the tool tiles: soft bubbles in the window headers, section
  headers as rounded pills with the icon in a white bubble, the owner box and top bar as dashed "shelves", checklist items as
  rounded cards (required ones soft yellow, done ones a soft tint of the theme), a striped progress bar, pill-shaped buttons, and
  Settings tabs as pill buttons (the open tab filled with the theme colour) with a little theme-coloured underline under each
  heading. Styling only (one style hook added to checklist rows); colours come from the theme, image skins and seasonal
  decorations are kept, and it switches off with *Playful style* in Settings → Theme.

## Nov 25 (22:50): maintenance window column, sound upload fix, report builder for everyone, time notes, refresh message, stability
* **Cases table:** a *Maintenance Window* column beside *Next Reminder* with the current window's start and end (as entered;
  "not set" when the end is still open). Scroll the table sideways on smaller screens.
* **Alert sound upload fixed:** a sound shared by a manager/coordinator was only loaded the first time an alert needed it, so the
  first alerts (and Preview on other screens) played the built-in tone. Shared sounds now load as soon as the alert settings arrive.
  A sound kept on one device was stored in the browser's small text storage, which audio overflows (lost after closing); it is now
  kept in the browser's file storage. Upload errors are now shown. Limit: 3 MB per sound.
* **Report builder for everyone:** agents get a *🛠 Report builder* tab in Settings (pick columns, download the Excel, use saved
  templates). Saving / removing templates stays with managers and coordinators. Their other reports are unchanged.
* **Notes:** the maintenance window says to enter it in the customer's local time or EST; the checklist says alarms and reminders
  are in Manila time.
* **Refresh message:** when PAT is updated, open pages show a large red message across the top of the screen with a *Refresh now*
  button. Pages no longer reload by themselves (that automatic reload, added Nov 24, interrupted people and looked like a crash).
* **Stability (server memory):** the attendance queries now use whole days, so every screen asks the same question and the server
  keeps one copy of the answer instead of one per screen, and there is now a cap on everything the server keeps in its read cache
  together. Running out of memory makes Streamlit Cloud restart the app, which every open page sees as a crash/reload.
* Tests: `tests/live_sound_upload.js` (new), `tests/live_new_version.js` (now checks the red message and that nothing reloads by
  itself), new checks in `tests/feature_checks.js`.

## Fix: checklist items and alarms not showing / disappearing (Nov 25, 23:20)
**Cause:** when two screens worked on the same case at about the same time (for example the owner adding an item or setting an
alarm while someone else, or the hand-over screen, saved another change), the later save sent that screen's own copy of the whole
checklist and wiped the items and alarms the other screen had just added. With realtime saving (every quarter second) and the
hand-over queue moving cases, this happened more often. Reproduced with two screens (`tests/live_checklist_merge.js`).
* A save now sends only the fields changed on that screen, so it never overwrites someone else's newer change to another field.
* The checklist (and work / part orders) is merged item by item: on the screen, and again on the server in one step, so two screens
  saving at the same moment keep each other's items, alarms, ticks and edits; an item deleted on a screen stays deleted.
* Older checklist items saved without an id now get the same id on every screen (and on the server), so they can be matched.
* Items and alarms already wiped before this update cannot be brought back by the app; their Case History lines ("Item added",
  "Reminder set") still show what was there.
* All earlier updates are kept. Tests: `tests/live_checklist_merge.js` (new), new checks in `tests/feature_checks.js` and
  `tests/test_frame.py`.

## THD / Non-THD lift, Excel for everyone in the report builder (Nov 26)
* **Lift type:** ticking *Lift required* in a case opens a small question: **THD lift** or **Non-THD lift** (Cancel leaves it as it
  was). The case shows e.g. "Lift required (Yes - THD lift)" with a *change* link; unticking clears it. Case History logs it. The
  weekly report (and the report builder's *Lift Required?* column) shows **Yes - THD lift**, **Yes - Non-THD lift**, **Yes** (older
  cases with no type) or **No**. The bulk upload understands "Yes - THD" / "Yes - Non-THD" in the Lift column.
* **Excel for everyone:** the *🛠 Report builder* tab (agents) downloads the builder Excel and now also has *Download weekly report
  (Excel)*. Checked with an agent screen.
* **Hand-over queue:** who sent a case to the queue is now saved with the case, so every screen applies "not back to the sender in
  the same shift" (it was only known on the screen that moved it).
* **Realtime updates re-checked** with two screens: a change (lift type) and typing in a case field reach the other screen within
  about a second; reopen after reload, attendance, checklist merge and sound tests all pass.
* Tests: `tests/live_lift_and_agent_excel.js` (new; uses `tests/mock_exceljs.js` because the Excel library comes from the internet),
  new checks in `tests/feature_checks.js`.

## Priority & SLA column, SLA in + Add Case, 3 handlers per case, checklist buttons (Nov 26, 04:00)
* **Checklist:** the 🗑 delete button on each checklist item and the *⏰ Change reminder* button in the *Acknowledge Checklist
  Item* pop-up are removed. Everything else on the item (Set reminder ⏰, Edit ✎, Acknowledge) is unchanged.
* **Priority & SLA column** (case list, right after *Account Name*): shows **High priority / Standard** (moved out of the
  *Status* column, which keeps severity, case status, Closed and Revisit) and the SLA: **NBD**, or **⚡ 4hr CTR / ⚡ 6hr CTR**
  highlighted in amber. The *Status* filter still filters by High priority / Standard.
* **SLA in + Add Case:** NBD · Next business day (default), 4hr call to repair, 6hr call to repair. It is saved on the case
  (new field `slaT`; the existing `sla` field stays the SLA Met / Missed record), logged in Case History, changeable in the case
  window next to the priority button, and available as *SLA Type (NBD / CTR)* in the report builder (not added to the weekly
  report).
* **3 handlers per case** (Settings → Shift Schedule, on by default; `config/hoq.chain`): a case is handled by at most three
  people until closed — the first agent of each region who held it (APJ → EMEA → AMS; region from the agent's schedule). When
  the hand-over queue deals a case, it goes back to that region's handler; an agent of a region that already has another handler
  does not get it. The **5 cases per agent every hour** pacing and the order (high priority, overdue, nearest due) are unchanged;
  new cases (round robin) are unchanged.
  * Handler of the region on shift not online yet (later shift, already got 5 this hour, Unavailable): the case waits in the
    queue — **unless the SLA would be missed** (reminder overdue or due within the hour, or a 4hr / 6hr CTR case): then an
    available agent takes it temporarily.
  * **Handler on leave / off today** (OFF, PTO, Absent or leave on the schedule): the **coordinator on duty** gets a pop-up
    "Temporary case ownership" (case, priority, SLA, next reminder) with **Approve · take the case**, **Decline** and **Later**
    (asks again in 10 min). Approved: the case moves to the coordinator as temporary owner (also on a day off on their schedule,
    since they are on duty). Declined, no coordinator on duty, or no answer within 15 min on an urgent case: the next available
    agent of that region takes it temporarily. Every step is logged in Case History.
  * A temporary owner is not counted as a handler: once the handler is on shift again the case goes back to them through the
    hand-over queue. The case window shows "Handled by: APJ … → EMEA … → AMS …" under the owner.
  * Manual transfers are not restricted by this rule.
* Tests: `tests/live_sla_and_handlers.js` (new), new checks in `tests/feature_checks.js` (regions stubbed so they don't depend on
  the time of day). Realtime saving re-checked: SLA changes and the approval reach the other screen within seconds.

## Approvals in one notification, Approve all, SLA tiles, new SLA colours (Nov 26, 04:45)
* **Temporary case ownership** requests are no longer a pop-up: they show in the same corner notification as transfer approvals
  (coordinator on duty), tagged *Temporary ownership*, with case, handler on leave, priority, SLA and next reminder, and
  **Approve**, **Decline** and **Open case**. It stays there until answered (the old *Later* button is gone with the pop-up).
  Approve / Decline do exactly what they did before.
* **Approve all:** when more than one request is waiting, the notification shows **✔ Approve all (n)**. It approves every
  waiting transfer request and temporary-ownership request one by one, with the same checks as the single buttons (for example a
  transfer to someone who is off today still stays with its owner, logged). Single Approve / Reject per request is unchanged.
* **SLA tiles:** + Add Case picks the SLA with three tiles (NBD · Next business day, ⚡ 4hr CTR, ⚡ 6hr CTR; NBD selected by
  default) instead of radio buttons; the case window uses small tiles instead of the dropdown. Typed fields are kept when a tile
  is tapped.
* **SLA colours:** 4hr CTR solid purple, 6hr CTR light purple with a purple ring (was amber), NBD light blue.
* Tests: `tests/feature_checks.js` and `tests/live_sla_and_handlers.js` updated.

## Case status beside severity, smaller text, readable profile name, playful alarm pop-ups (Nov 26, 08:50)
* **Case window header:** *Case status* is now a field like *Severity* (label above the box) on the same line; the *CSR only* tag
  sits next to its label. The priority button, SLA tiles and Case ID were made a little more compact so the whole row fits.
* **Text size:** the whole app is a little smaller (base 14px → 13px, phones 13.5px → 12.75px). The *Text size* setting in
  Settings → Theme still scales from there.
* **Profile name (top right):** the pill now has its own dark see-through background and always white text, so it stays readable
  on every colour theme, image skin and seasonal look.
* **Alarm pop-ups** (reminder alarms, *Acknowledge Checklist Item*, monitoring alerts, owner notifications, scheduled alerts, the
  test alert) and the approval notification got the playful look: bouncy pop-in, a ringing squircle icon, a sticker line
  ("Ding ding! Time to check ⏰", "Psst… a little note for you 💌" …), confetti dots, dashed details box, chunky pill buttons and
  a dotted, blurred backdrop. Colours still follow the theme; the Christmas lights and elves now wait for the pop-in to finish
  before they hang on the card edge. Content, buttons and sounds are unchanged; with the playful style switched off they look
  as before.
* Tests: new checks in `tests/feature_checks.js`; `tests/shim_integration.js` expects the new text size.

## Several revisits per case, readable logout and settings buttons (Nov 26, 09:20)
* **Revisits:** after the first revisit is saved, the Revisit section shows **＋ Add another revisit**. It opens the same fields
  (reason tiles, *Other* reason, Task ID, documentation) and adds *Revisit #2, #3…*, each with **Edit** and **Remove** and who
  added it and when. Case History logs *Revisit added / updated / removed*.
  * The first revisit stays in `c.revisit` (lists, filters and the dashboard work as before); the next ones are saved in the new
    field `rvMore`. Removing #1 keeps the others (the next becomes #1); removing the last one clears the tag as before.
  * The case list shows **↻ Revisit ×n** when there is more than one; the report builder's *Revisit Reason* and *Revisit Task ID*
    list every revisit ("Customer; DOA").
  * A half-typed added revisit is kept like other drafts (survives a reload) and changes reach other screens in realtime.
* **Log out and ⚙ Settings (top right):** same treatment as the profile name — their own dark see-through background, white
  text/icon and a light outline, so they stay readable on every colour theme, image skin and seasonal look.
* Tests: `tests/live_multi_revisit.js` (new), new checks in `tests/feature_checks.js`.

## Absent agents get no cases until available (Nov 26, 11:45)
* An agent shown as **Absent** in Agent Status (on shift but not logged in to PAT, or *Absent* on the schedule) gets no cases until
  they log in / become available. Round robin, the hand-over queue and balancing already left them out; now a **transfer by
  hand**, a **bulk transfer** and an **approved transfer request** are refused too ("… is marked Absent: cases can't be assigned
  to them until they're available"), the bulk-transfer list shows them as *(absent)* and disabled, and an approved request logs
  that the case stays with its owner. As soon as they log in, they can receive cases again.
* Tests: new checks in `tests/feature_checks.js`.

## Schedule changes keep 3 handlers, one per region (Nov 26, 13:45)
* The 3 handlers of a case are now **kept on the case** (`c.tm` = APJ / EMEA / AMS handler). Older cases start from their history
  and store it at their next hand-over (no burst of saves).
* A handler's region is read from the **coming week's schedule** (monthly schedule first, else the weekly pattern), so a schedule
  change counts right away; days off and leave don't change it.
* **Schedule change to another region** (or the handler left the team / became a manager): the handler is **replaced** —
  their slot is emptied and logged in Case History (*Handler replaced*), they are not taken back as a handler of that case
  (`c.tmx`), and if they own the case at that moment it goes to the **hand-over queue** (logged). The queue then gives it to an
  available agent of the region that is now empty, and that agent becomes the region's handler for the rest of the case.
  Result: never two agents of one region on the case, and no region left without a handler.
* Everything else of the 3-handler rule is unchanged (waits for the handler, SLA-at-risk temporary owner, coordinator approval
  for handlers on leave, temporary owners don't count, 5 per agent per hour, manual transfers not restricted).
* Tests: new checks in `tests/feature_checks.js`.

## Clean-up and faster opening (Nov 26, 14:10)
* **Removed (replaced or no longer used; nothing on screen changes):**
  * `delItem` (the per-item delete button was removed on Nov 26) and `popChangeRem` (the *Change reminder* button in the
    Acknowledge pop-up was removed on Nov 26);
  * `tmpLater` and its snooze list `TMP_SNZ` (left over from the temporary-ownership pop-up, now in the approval notification);
  * `hoFill` (the old end-of-shift hand-over split, replaced by the hand-over queue on Nov 24);
  * `sSet` (weekly-pattern editor replaced by the monthly schedule), `setUser` (old simulation switch), `prodCredsOf` and
    `regionFor` (only the tests used them; the tests now do the same thing themselves).
* **Faster opening:** the server now reads and packs the data a page receives with its first answer **in the background** — once
  when the app starts and again after changes (checked every 60 s, only changed collections are read again). A page that opens
  gets the ready packed copy straight away instead of waiting for the database reads and the packing. It keeps only the copy it
  already kept (no extra memory) and does nothing while MongoDB is reconnecting. Already in place from earlier: the kept copy in
  the browser shows the dashboard at once on a reload, the Excel libraries load after the page is up, the login pictures are
  separate cached files, and fonts don't block the page.
* Tests: `tests/test_frame.py` (background packing), `tests/feature_checks.js` updated for the removed helpers.

## 3 handlers per case reverted (Nov 26, 18:40)
* The **3 handlers per case** rule (APJ → EMEA → AMS), its **handler replacement on schedule changes** and the
  **temporary ownership via the coordinator on duty** are removed, because the schedules don't have the same number of people in
  each region. The sections "Priority & SLA column, SLA in + Add Case, 3 handlers per case…" (3-handler part), "Schedule changes
  keep 3 handlers, one per region" and the temporary-ownership parts of "Approvals in one notification…" above no longer apply.
* The hand-over queue deals exactly as before that rule: **5 per available agent every hour**, high priority, overdue and nearest
  due first, never back to the sender in the same shift, OFF / PTO / Absent agents left out. The *Settings → Shift Schedule* switch
  and the "Handled by" line in the case window are gone; the case fields `tm`, `tmx`, `tmp`, `tmpo` are no longer used (values
  already saved on older cases are simply ignored).
* Kept: SLA (Add Case tiles, Priority & SLA column, colours, report column), the checklist button removals, the transfer approval
  notification with **Approve all** (transfer requests), multiple revisits, Absent agents getting no cases, the look changes, the
  clean-up and the faster opening.
* Tests updated: `tests/feature_checks.js`, `tests/live_sla_and_handlers.js`.

## Announcement scroll + width, tools save the first time (Nov 27)
* **Important announcement pop-up:** wider (42rem instead of 32rem) and built in three parts — the title bar stays at the top,
  the message, pictures and files **scroll inside**, and the **✔ Acknowledge** button stays at the bottom, always on screen (also
  on phones). Before, the playful style cut the card off so a long announcement could not be scrolled to the button.
* **Tools (Settings → Tools) save the first time:** a copy of the tool list from before your change could come back from the
  server a moment later and replace your change (and then that older list was saved). Now every change gets a time stamp; while
  a save is waiting, or when an older copy comes back, it is ignored. Adding, removing, moving and ticking save immediately;
  typing a name or link saves 0.4 s after the last key and when the page is hidden or closed. Changes from another screen made
  later still come through.
* Tests: `tests/live_tools_and_announcement.js` (new), a new check in `tests/feature_checks.js`.

## Coordinator scorecard, compact tool tiles, owner picture in the case window (Nov 27, 15:30)
* **Coordinator scorecard** (Reports → Scorecard, My productivity, and the Excel file's new *Coordinator scorecard* sheet):
  coordinators (Settings → Coordinators) are rated with their own KPIs, same 1–5 ratings and status bands as agents:
  | KPI | Weight | 5 → 1 |
  |---|---|---|
  | Approval response time (request → their Approve / Reject, requests made while they were on duty) | 20% | ≤5 min · ≤10 · ≤20 · ≤40 · over 40 min |
  | Requests handled on duty (answered by them ÷ requests made during their duty; canceled ones left out) | 10% | 100% · 95% · 90% · 80% · under 80% |
  | Hand-over queue care (reminders past due on queue cases during their duty) | 10% | 0 · 1 · 2 · 3–4 · 5+ |
  | Productivity per active day, against the **coordinators' average** (days on duty are not active days) | 15% | 100%+ · 85% · 70% · 55% · under 55% |
  | Follow-through (scored from **3 cases**; below that its weight is shared) | 15% | same as agents |
  | Due misses per case (own cases) | 10% | same as agents |
  | Reminders (time to acknowledge and reminders left open, average of both ratings) | 5% | same as agents |
  | Attendance | 15% | same as agents |
  The overall score shows from 3 cases, or with any duty in the period. A coordinator with no duty in the period has no duty
  ratings (their weight is shared by the others). Agents' scorecard is unchanged. The score guide shows both tables.
* **Tool tiles** in the case window are now small chips (icon left, name and number right) instead of big squares.
* **Case owner's picture** is shown in the case window's owner bar (initials when there is no picture), like the case list.
* Case window header: slightly tighter spacing so Case status stays on the same line as Severity with the longer
  "Standard · mark high priority" button.
* Tests: new checks in `tests/feature_checks.js`.

## Tool tiles size, next month's schedule early, crash fix (Nov 27, 16:30)
* **Tool tiles** are back to the original tile look (big icon, name, number under it), just a little smaller (tiles 100 px
  wide instead of 112 px, icon 23 px instead of 26 px) — easy to click again.
* **Shift schedule — month header and next month early:**
  * The template / export has a **MONTH** row (e.g. "DECEMBER 2026") above the dates, and the title cell says the month
    ("Month: December 2026 (2026-12)"). The in-app schedule shows the same month banner with **This month · in use**,
    **Upcoming** or **Past month**.
  * Uploading a **later month** early (go to that month with ›, download its template, fill it in, upload) only adds those dates:
    this month's schedule, the team list, the weekly pattern and regions stay as they are, nobody is removed and no case moves.
    People in the file who are new are added with no shifts until that month; people not in the file are OFF on those dates.
    When the month starts, the weekly pattern is taken from it automatically (also on pages left open over the 1st).
    Uploading the current month works as before.
* **Crashes / visible refreshes:** the background re-reading and re-packing of all data every minute (added Nov 26 for faster
  opening) is removed — it caused memory peaks on the server, and when the app restarted every open page reloaded (the white
  flash / "refresh"). It now prepares the data once when the server starts, and later pages pack it when they open, one at a
  time (several pages opening together share one packing and the old copy is let go first). The page itself was checked for
  5 minutes of activity with no memory growth.
* Tests: `tests/feature_checks.js` updated (month header, early upload, roll-over).

## Download all data (Excel) rebuilt, quick exports as Excel, 5-minute set-up time (Nov 27, 17:10)
* **Download all data (Excel)** (Reports, managers and coordinators) now builds one formatted workbook, sheets in this order
  (every sheet name written in full):
  1. **Summary** — dashboard tiles (cases received, active, closed, SLA met, SLA missed, SLA met rate, due misses, productivity),
     graphs (cases received / closed / active per month, SLA met vs missed per month, SLA missed reasons, due misses per month,
     agent productivity and due misses this month) and the **Performance by region and period** table (View = Monthly / Weekly /
     Daily, Period, Region = All regions / APJ / EMEA / AMS: received, closed, active at period end, SLA met / missed / rate, due
     misses, productivity). Its filter buttons work as the slicers for region, month, week and day. (True Excel slicers need
     pivot tables, which the Excel library used in the browser cannot create.)
  2. **All Cases** — every case (open and closed) with all report fields; 3. **Case History** — every action logged on every case.
  4. **SLA Report** — case, account, owner, SLA type, date and time received, date and time closed, duration (e.g. "1 d 3 h 20 min"
     and in hours), SLA met / missed, reason (responsible party), closed by.
  5. **Agent Attendance** — name, date, logged-in time, status (Present / Late / Absent) with a short note.
  6. **Agent Full Numbers** — the full numbers per agent table, month by month.
  7. **Due Misses Report** — due time, month, week, case, item, counted for, region, **why it counts for them**, acknowledged by / at.
  8. **Monthly Scorecard** — the running scorecard: this month to date first, then earlier months (agent and coordinator
     scorecards), with the KPI results, ratings and manager notes.
  Then the raw collections as before (now named "Raw data - cases", "Raw data - case history", …). The data comes from the
  database (all cases and all history, not only what the screen holds); afterwards the screen's report data is put back.
* **Quick exports** (Case Report, Case Updates, Checklist Detail) are formatted Excel files now (they were plain CSV). All Excel
  downloads are formatted (title, headers, borders, filters).
* **5-minute set-up time:** no case is given automatically (new cases, the hand-over queue, end-of-shift hand-overs) in the first
  5 minutes of an agent's shift, nor in the first 5 minutes after they log in to PAT. Cases wait (Queue / Hand-over Queue) and go
  out right after, so no due miss is counted for someone who just started. Transfers by hand are not affected.
* Tests: `tests/live_export_all.js` (new), new and adjusted checks in `tests/feature_checks.js`.

## Hand-over queue batches at 5 minutes past each hour (Nov 27, 17:35)
* The hourly batches from the hand-over queue now follow the clock: each new hour the queue waits **5 minutes** and then gives
  every available agent their batch (default 5) — at **10:05, 11:05, 12:05 …** An agent who already got a batch this hour waits
  for the next hour's :05 (before, it was 60 minutes after their last batch).
* An agent with no batch in the previous hour — their shift just started or they logged in late — gets their batch as soon as
  their own 5-minute set-up time is over (5 minutes after the shift start or after logging in, whichever is later), without
  waiting for :05. From then on they follow the :05 rhythm.
* Unchanged: the 5-minute set-up time also holds for new cases and end-of-shift hand-overs; batch size setting, order (high
  priority, overdue, nearest due), never back to the sender in the same shift, transfers by hand.
* Tests: new checks in `tests/feature_checks.js`.

## Download all data: period filter, faster, cleaner Summary; Cases today counts (Nov 27, 18:50)
* **Period to download** (next to "⬇ Download all data (Excel)"): **One month** (month calendar), **Date range** (from / to
  date calendar; pick the same date for one day) or **Everything** (up to 13 months). Every sheet covers that period.
* **Summary graphs:** Daily / Weekly / Monthly picker. The Summary tab now holds **graphs only** (no tables): key figures,
  cases, SLA met / missed, SLA miss reasons, due misses, productivity, performance by region, agents, **revisit reasons** and
  **cases with several Task IDs (work orders)**.
* **Performance by Region** has its own tab with separate **Monthly, Weekly and Daily** tables (its graph stays on the Summary).
* New tab **Work Orders and Revisits**: every case with several Task IDs or revisits, the Task IDs and the revisit reasons
  (#1, #2 …). The same graph and table are on the in-app dashboard.
* Raw data tabs are no longer added. New tab order: Summary, Performance by Region, All Cases, Case History, SLA Report, Work
  Orders and Revisits, Agent Attendance, Agent Full Numbers, Due Misses Report, Monthly Scorecard.
* **Faster:** case history and attendance are read only for the chosen period, in week-sized pieces (before: everything,
  starting with one large read). A page crash was found and fixed in `web/shim.js`: after many saves at once (e.g. hundreds of
  cases with their history) every confirmation re-read and re-wrote the whole list of unsent changes in browser storage,
  using so much memory that the page could crash during a download. The list is now kept in memory and written together
  (within 20 ms, and at once when the page is hidden or closed) — unsent changes are still kept across a reload.
* **Faster opening:** the page sent to the browser leaves out the explanation notes inside the code (about 90 KB less;
  `streamlit_app.py` → `_strip_notes`). The file in the repo keeps them.
* **Agent Status → Cases today** shows three pills on one line: **↪ N auto** (cases given automatically today: hand-over queue,
  end-of-shift hand-over, waiting cases), **N new** (new cases assigned today) and **N total** (every case received today,
  including transfers by hand, each case once). Before, the first number was the hand-over cases the agent had *updated*,
  which did not match what they had received. Transfers by hand are now marked in the case's ownership history so they are
  counted in the total but not as auto-assigned.
* Tests: `tests/live_export_all.js` (period filter, tab order, Work Orders and Revisits), `tests/feature_checks.js` (auto /
  new / total, transfer by hand).

## Maintenance window reminders, stronger Due Reminders flash (Nov 27, 19:20)
* **Due Reminders tile** flashes much harder while reminders are due: thick pulsing red ring with a wide red glow, a slight
  pulse in size and a fast flashing red inner border (twice as fast for high priority, as before).
* **New tile: Maintenance Window Reminder** (right after Active Cases). It counts the open cases whose current maintenance
  window start has passed (closed and CSR-only cases are left out; an updated or added window with a future start no longer
  counts) and blinks / flashes red like the Due Reminders tile while there are any. Click it to list those cases; click it
  again (or any other tile, or the "Maintenance window passed ✕" chip) to go back.
* **Pop-up when a case is opened** that has no maintenance window start, or whose start has already passed: it asks to add or
  update the maintenance window, with **Go to maintenance window** (scrolls to the section and highlights it) and **Later**.
  It does not appear when a case is reopened by itself after a refresh.
* **Notice 10 minutes before the start** for the case owner (bottom right, styled like the transfer approval notice, with the
  notice sound): "Maintenance window starts in N min", **Acknowledge** / **Acknowledge all** and **Open case**. It stays until
  acknowledged (for up to 12 hours after the start). Acknowledging is saved with the case (`mwAck`) and written to its Case
  History ("Maintenance window reminder acknowledged"); it reaches other screens in real time. A changed start time brings
  the notice back. The acknowledgement does not count as a case update for productivity.
* **Productivity unchanged:** the Cases today counts in Agent Status (auto / new / total) are display only; the scorecard and
  reports compute productivity exactly as before (checked in `tests/feature_checks.js`).
* Tests: `tests/feature_checks.js` (tile, pop-up, notice, acknowledgement, productivity unchanged), new
  `tests/live_mw_reminders.js` (live, two screens, phone size). Older tests that open cases use `tests/_pw_quiet.js` so the
  new pop-up does not get in their way.

## Cases today: old / new / total; due only at the ETA; maintenance window pop-up on every open (Nov 27, 20:30)
* **Agent Status → Cases today** now shows **N old**, **N new**, **N total** on one line, counted the same way as the
  reports' "Received" columns: *new* = cases the agent received first today (+ Add, round robin, waiting new cases), *old* =
  older cases given to the agent today (hand-over queue, end-of-shift hand-over, balancing, transfer by hand, bulk upload),
  each case once; *total* = old + new. (Replaces the "auto" count, which missed some hand-overs.) Display only — the
  scorecard and report productivity numbers are computed separately and are unchanged.
* **Due reminders:** the warning alarm 5 minutes before the ETA still rings, but the reminder is no longer counted as due
  (Due Reminders tile, due filter, naughty list) until its **actual ETA** has passed. A missed due is still counted only
  after the ETA.
* **Maintenance window pop-up** appears every time the case is opened, until the maintenance window is updated to a future
  start (or the case is closed). It still does not appear when a case reopens by itself after a refresh.
* Tests: `tests/feature_checks.js` (old / new / total, due only at the ETA, pop-up on every open).

## Maintenance window pop-up: "Later" until the next hand-over (Nov 27, 21:35)
* When the **case owner** clicks **Later** on the maintenance window pop-up, it stops popping up for that case (on every
  screen) while the case stays with that owner. Once the case is **handed over** to someone else, it pops up again for the
  new owner each time they open it, until they click Later — and so on after every hand-over (also back to an earlier owner).
* Saved with the case (`mwLater`: who clicked and the ownership it applies to). Closing the pop-up any other way, or Later
  clicked by someone who is not the owner, does not stop it. Updating the maintenance window to a future start still stops
  it as before.
* Tests: `tests/feature_checks.js`, `tests/live_mw_reminders.js`.

## Maintenance window in Eastern Time (EST) — checks, note and the "still passed after update" fix (Nov 27, 23:25)
* Maintenance windows are now **entered, shown and checked in Eastern Time** (EST / EDT, America/New_York), whatever the app
  timezone. The Start / End fields are labelled **EST**; the note reads "Enter the maintenance window in EST (Eastern Time).
  It is shown and checked in Eastern Time."; the case window, cases table, pop-up, notice, Case History lines and Excel
  downloads show the times with EST (EDT in summer).
* **Fix:** a time typed in EST used to be read as the app's timezone (Manila), so a window updated to, e.g., 8:00 PM EST was
  taken as 8:00 PM Manila and could still count as passed (tile, notice, pop-up). Now it is read as EST, so an updated window
  with a later start drops off the Maintenance Window Reminder tile, the notice and the pop-up right away.
* The tile, pop-up, 10-minute notice and the report SLA column (time left until the window starts) all use the Eastern Time
  start.
* Windows saved before this: their times were typed in EST, so they are read again as Eastern Time (no stored data is
  changed until someone edits, updates or sets the end of that window; then it is saved in Eastern Time, `tz:'ET'`).
* Tests: `tests/feature_checks.js` (EST / EDT, older windows, the update fix), `tests/live_mw_reminders.js`.

## Maintenance Window Reminder tile stops blinking when clicked; "⬇ Extract Excel" for the selected tile (Nov 28, 02:00)
* Clicking the **Maintenance Window Reminder** tile stops its blinking / red flashing (like the Due Reminders tile). It
  blinks again only when another case — or a new start time — passes its maintenance window start. Remembered on that screen.
* **⬇ Extract Excel** (on the same line as + Add Case, for everyone): downloads the cases listed for the selected tile —
  Total, Active, Maintenance Window Reminder, Due Reminders or Completed — with the search, Owner, Status, Reminder and My
  Cases filters in use. Formatted like the other downloads (title, a line with the view / filters / who and when, green
  header, borders, filters, every report field). With Maintenance Window Reminder selected it adds "Maintenance window start
  (EST)" and "Started"; with Due Reminders selected it adds the due reminders and their ETA. File name:
  `PAT_<View>_<date>.xlsx`.
* Tests: `tests/live_mw_reminders.js`.

## Saves arriving late / lost, the page flashing; maintenance window notice timing; selected tile lining (Dec 1)
* **Cause found (server):** `st.rerun(scope="fragment")` is refused by Streamlit while the whole page is being run (opening,
  reconnecting). The app then fell back to re-running the **whole page** — again and again while messages kept coming.
  Every whole-page run makes Streamlit drop the browser messages that arrive meanwhile (the log line "The fragment with id …
  does not exist anymore"), so saves waited 10 s or more to be sent again, and the page flashed. Now nothing more is done
  in that case (`streamlit_app.py` → `_bridge_run`); the browser's next message gets the answer.
* **Browser (`web/shim.js`):** answers now say which message they are for (`tk`). A request whose message was dropped is
  sent again as soon as a later message is answered (about 5 s instead of 10 s or more); the server never runs a request
  twice. A change is written to browser storage before the current step ends — a change made while the page was being
  closed or refreshed (the page's last save) used to miss storage and was lost. Case changes sent as changed fields
  (alarms, checklist, notes …) left by a closed page are sent up to 30 minutes later (was 2 minutes, which is why an alarm
  could be in Case History — those entries are always kept — but not on the case).
* **Maintenance window notice:** comes **twice** for the case owner — **before the start (default 3 hours)** and **at the
  exact start** (EST). Each is acknowledged separately and recorded in Case History. The time before the start is set in
  **Settings → Alarm timing → "Maintenance window notice before start (minutes)"** (0–1440; saved with the alarm settings,
  `config/alerts.mwLead`).
* **Selected tile:** a blue lining (outline) and a bar along the bottom show which tile is selected.
* Tests: `tests/shim_drop_and_close.js` (new), `tests/live_alarm_save.js` (new), `tests/test_frame.py`,
  `tests/feature_checks.js`, `tests/live_mw_reminders.js`.

## Ownership rules: no hand-over, one-time equal distribution, coordinator cover; maintenance window calendar; faster opening (Dec 2)
* **Faster opening:** since Dec 1 the page's first message, when it arrived during the whole-page run while the page opened,
  waited for the next message (about 4 s). It is answered at once again by one whole-page rerun, but at most once every
  5 seconds, so the loop of whole-page runs fixed on Dec 1 cannot come back (`streamlit_app.py` → `_bridge_run`).
  Maintenance window times that cannot be read no longer stop the page from drawing.
* **No more hand-over:** a case stays with its owner until it is closed — no end-of-shift hand-over queue, no balancing, no
  "hand over my cases" bar. New cases are still assigned automatically (round robin; waiting new cases go to the next agent
  online) and stay with that first owner. Transfers by hand (with the coordinator's approval) work as before.
* **One-time equal distribution** (`config/own2`, done once by the screen that runs the automatic assignments): every active
  case is shared out equally between everyone on the shift schedule except managers (coordinators included). A case keeps
  its owner while that owner is under the equal share; the others go — nearest alarm / maintenance window first — to someone
  on shift at that time if possible, with the fewest cases. Older open cases beyond the newest 1000 are read and included.
  The new owner keeps the case until it is closed.
* **Coordinator cover (`c.tmp`):** when the case owner is on **PTO or OFF** (rest day on the schedule) and the case has an
  alarm or a maintenance window start within the day, the case is temporarily given to the coordinator on duty at that time
  (the current coordinator on duty if on shift then, otherwise the coordinator on shift then) — as soon as it is known, so at
  least 4 hours before the window and 1 hour before the alarm whenever possible. **The owner stays the case owner.** The
  coordinator gets a **"🛟 Temporary ownership approval"** notice (like the transfer notice, with Approve / Approve all /
  Open case); once approved they get that case's alarm and maintenance window pop-ups. A new alarm or window outside that
  coordinator's shift moves the cover to the coordinator on duty then (approval again). When the owner is on duty again the
  cover ends and the case is theirs. Every step is written to Case History; the case list and case window show "🛟 name".
* **Reports → 🗓️ Maintenance window calendar:** a month calendar (EST) with the number of maintenance window starts per day;
  click a day to see the cases, their owner (and cover), start and end (EST) and status.
* Tests: `tests/feature_checks.js` (Dec 2 section), new `tests/live_ownership_cover.js`, `tests/test_frame.py`. The older
  hand-over checks and `tests/rules_conflict_check.js` keep testing the hand-over engine with `OWN_KEEP=false`.

## White screen fixed; selected tile garland; Agent Status log-in time; maintenance windows per day in Daily trend and Report builder (Dec 2, 03:30)
* **White screen — cause found:** since the Eastern Time change (Nov 27, 23:25), one case with a maintenance window date that
  cannot be shown (a mistyped year, text, an empty or broken value) made the time conversion throw ("Invalid time value"),
  so **every redraw failed** and the screen stayed white / empty. Reproduced with such data (the Nov 27 afternoon version
  drew it fine). Now: the time helpers never throw (`tzOff`, `toLIET`, `fmtET`), dates outside 2000–2100 count as "no
  maintenance window", and a case that still cannot be drawn shows as one short row instead of stopping the list.
* **Changes not saved — cause found:** a change made while a case's previous save was still waiting (e.g. right after it was
  added, or after a refresh) could take this screen's own copy as "what the server has", so it looked saved and was never
  sent. The base is now the server's copy (`applyCases`).
* **Faster first answer:** the first answer no longer waits for the whole database to be read — it uses the packed copy
  made in the background (waits at most 2 s, otherwise the page reads the data itself). The copy can be a few minutes old,
  so the answer carries that copy's change counters and the page fetches everything newer right away (realtime unchanged).
  At most 40 saves go in one message (a burst follows in the next ones).
* **Selected tile:** one clean ring (no outline + bar double line). In the Christmas season it wears a garland along the
  bottom — a vine with leaves, poinsettias and berries — with a single green ring.
* **Agent & Agent Status:** the "Cases today" counts are replaced by **Log in time** (this shift, from attendance; late
  log-ins in amber with how late; "Not logged in" / "—" otherwise).
* **Maintenance windows per day:** the calendar tab is removed. **Reports → Daily trend** has a "Maintenance windows (EST)"
  column (cases whose window starts that day; hover for the cases and owners) and the Daily Excel adds the count and the
  cases (owner). **Report builder** has "Maintenance Window Date (EST)" and "Cases Scheduled That Day".
* The one-time equal distribution uses the cases in the page (the newest 1000) — reading every case at once could overload
  the app.
* Tests: new `tests/live_bad_dates.js`, `tests/live_open_without_boot.js`; `tests/feature_checks.js`, `tests/test_frame.py`,
  `tests/live_ownership_cover.js`, `tests/live_alarm_save.js`, `tests/live_host.py`.

## White screen while the database is slow (Dec 2, 04:10)
* **Cause:** when the page opens (or reconnects) Streamlit runs the whole script, and nothing is shown until the app's
  frame is drawn. Before the frame, the server answered a waiting message, read what changed from MongoDB and waited for
  the first-answer data. With a slow database that took a long time, and the screen stayed completely white (Streamlit's
  "running" indicator is hidden on purpose, so nothing showed that it was working).
* **Now:** in a whole-page run the frame is drawn **at once** with only what is already in memory (no database call, no
  waiting; `Bridge.reply(..., light=True)`, `MongoStore.cached_versions()`). The page then gets its data through its
  normal quick messages a second later. The newest-first reads made when the app starts use the `ts` index (created if
  missing), so MongoDB no longer sorts the whole, growing case-history collection in memory.
* If the app still has not drawn itself 20 seconds after opening, it shows "PAT is taking longer than usual to start"
  (with the error, if any) and a Reload button instead of a blank page.
* Tests: `tests/test_frame.py` (frame drawn without any database call).

## Attendance log-ins in the report; Canceled cases close with fewer fields and no SLA pop-up (Dec 2, 04:30)

* **Log-in times in the attendance report.** Log-ins were missing for three reasons, all fixed:
  * a log-in with no shift on the schedule at that time (the month's schedule not uploaded yet, a day off, or more than
    2 hours early) was never recorded. It is now saved under that day's date and listed as "Logged in (no shift on the
    schedule)". It is not counted as a scheduled shift, so attendance rates are unchanged. If that day's shift is added to
    the schedule later, the log-in is matched with it;
  * when the attendance tracking start (`config/att`) had not been saved yet, the report listed nothing. Recorded log-ins
    are now always listed, and the first agent log-in saves the start date;
  * the report's attendance details list only included agents who had case activity in the period. It now lists every
    agent on the schedule, and the report loads the older attendance records when it opens.
  * Agent Status → Log in time uses the same 2-hour early window as recording, and also shows a log-in with no shift.
  * Export All → Agent Attendance shows "Logged in (no shift)" for those rows.
* **Canceled cases.** When the case status is Canceled, closing requires only the case number (Aruba / AT&T / SFDC by
  case type), Account Name, Case Severity and SLA. Open checklist items, part and CE times and the maintenance window are
  not required. Closing does not show the SLA met/missed pop-up. The case is saved with `slaNa: {why:'Canceled'}` (a
  normal case field), Case History says "Canceled case — no SLA result.", and the reports show "Canceled (no SLA)".
  Reopening clears the mark.
* **Realtime saving unchanged.** Nothing in the sync, save queue or shim changed. `slaNa` is saved like any other case field.
* Tests: `tests/feature_checks.js` (Canceled and no-shift log-in checks), new `tests/live_cancel_and_att.js`.

## Active cases shared out again; hand-over queue removed; attendance and scorecard fixes; faster opening (Dec 2, 05:30)

* **Active cases shared out again (round 4).** The screen that runs the automatic ownership work shares every active case out
  equally once more. It reads the active cases from the database too, including ones outside the page's newest 1,000. The new
  owners are protected for 7 days: a case moved away automatically goes back to them, while a transfer made by a person is
  kept. **Settings → Shift Schedule → Case ownership** shows when the cases were last shared out. Managers also get a
  "Share out the active cases again" button there (click it twice to confirm), so another round no longer needs an update.
* **Why the distribution could look ignored.** A page left open on an older version kept the "hand-over screen" lease and
  kept handing cases over at the end of shifts. The server now refuses that lease to pages on an older version, and those
  pages are asked to refresh. **Refresh every open PAT page once after this update.**
* **Hand-over queue removed.** The case-count setting in Settings, the hourly batches and the "Hand-over Queue" transfer
  option are gone. Cases still sitting in the queue go out round robin to the agents online, like new cases waiting in the
  Queue. A case stays with its owner until it is closed. Agent Status still switches to Unavailable · EOS at the end of a shift.
* **Attendance: present but shown Absent, with no log-in time.**
  * Log-ins were recorded only for sign-ins with the agent role. People on the schedule who sign in with a team-member
    account are now recorded too.
  * The end-of-shift Absent check now reads the saved record first. Before, it could overwrite a log-in that the agent's
    screen had saved but that had not yet reached the screen running the check.
  * A log-in with no shift on the schedule is kept as a separate record (`<name>_<date>_ns`). It counts only for a shift it
    falls in, from 2 hours before the start. Staying signed in after the end of a shift no longer creates a new log-in.
* **Scorecard: due misses during temporary ownership.** A reminder that falls due while the case is temporarily with the
  coordinator (owner on PTO / OFF) now counts for that coordinator, not the owner. This is read from Case History, so older
  cases count correctly too. The misses list marks those rows TEMPORARY and explains them.
* **Speed / clean-up.**
  * The server reads changed documents in one database call (before: one call per document).
  * A collection too big to send along is remembered for 10 minutes instead of being read in full after every change.
  * The guard and cover checks run every 20 seconds instead of every second.
  * Removed the old hand-over queue, balancing and "hand over before end of shift" code, plus a call to a function that
    no longer existed.
* **Realtime saving unchanged.** The save queue, sync and shim save paths were not changed. The only shim change is that it
  sends the page version with each message.
* Tests: `tests/feature_checks.js` (new checks; the checks for the removed hand-over and balancing are marked RETIRED),
  `tests/rules_conflict_check.js` (rules for the removed queue dropped).

## Personalized voice alert (Dec 2, 06:00)

* When a reminder alarm opens for the agent whose case it is, or for the coordinator temporarily handling it, the screen also
  says their name after the alarm sound starts, e.g. "Maria, your reminder for case 5 3 0 0 1 2 3 is due in 5 minutes." For
  a high-priority case it adds "high priority", and at the ETA it says "is due now". The case number is read digit by digit.
* It uses the browser's built-in voice: nothing is sent to any server and nothing is saved. It is heard only on that person's
  own screen. It follows the volume setting and the quiet list, and it stops when the alert is closed or completed.
  Managers' monitoring alerts are not spoken.
* Settings → Alerts → "🗣 Voice alert: say my name when my reminder is nearing due (this device)", on by default, with a
  ▶ Test button. It is greyed out in a browser that has no built-in voice.
* Nothing else changed: the alarm sounds, pop-ups, timing and saving are as before.
* Tests: `tests/feature_checks.js` (voice alert checks).

## Voice alerts for every alert, one after another; case closure date; simulation updated (Dec 2, 06:40)

* **Several alerts at once.** Spoken alerts now wait their turn: one at a time, in the order the alerts opened, so none
  is cut off. Acknowledging or closing an alert drops what it still had to say, and the next one plays. With several due
  reminders, the next reminder pop-up opens as soon as the current one is completed, snoozed or closed, and it is spoken too.
* **More alerts with the name spoken** (same switch in Settings → Alerts, this device):
  * Mentions: "Maria, you were mentioned on case … by …". Case notifications: "Maria, you have a case notification for
    case …: …".
  * Maintenance window notices, both the one before the start and the one at the start: "Maria, the maintenance window for
    case … starts in 3 hr." / "… starts now."
  * Temporary ownership requests for the coordinator on duty: "John, temporary ownership approval for case …: Maria is off."
* **Case closure date.**
  * Completed cases show it on the Closed badge in the case list.
  * Weekly report: new last column "Case Closure Date".
  * Report builder: the field is now named "Case Closure Date".
  * Excel: Extract Excel and Export All → All Cases, Work Orders and Revisits, and the SLA Report all include it.
  * Older cases without a saved closure time use the time of their "Case closed" line in Case History.
* **Simulation.** Besides the reminder, case notification, announcement and mention, it now shows a maintenance window
  notice (before the start, then again at the start 2 minutes later) and a temporary ownership request. All of them give
  the voice alert, spoken with the name of the agent the alert is for, and the timeline in Settings → Simulation lists them.
  It still runs only on that screen and saves nothing.
* Nothing else changed: alarm sounds, pop-ups, timing, saving and realtime updates are as before.
* Tests: `tests/feature_checks.js` (new checks), new `tests/live_sim_voice.js`.

## Realtime updates and saving checked after the Dec 2 changes (Dec 2, 07:00)

* No code change. Compared with the last version checked before today's changes:
  * The page's save and sync code is identical: the save queue, sending only what changed, merging checklists from two
    screens, applying updates from other screens, and the saved case fields.
  * The browser bridge only adds the page version to each message.
  * The server changes are limited to three things: changed documents are read in one call (still refreshed whenever the
    collection changes), a very large collection is not re-sent in full (changes are still sent), and pages on an older
    version can no longer hold the ownership lease (their saves are still accepted).
* New two-screen test `tests/live_realtime_all.js`, run against the normal test server and again with `LIGHT=1`, which acts
  like MongoDB right after a restart. It checks that:
  * changes from both screens at the same time reach both screens within a second (case fields, checklist items added on
    each screen, a reminder, a Canceled case closed without the SLA pop-up, a new case, an agent status);
  * changes made just before a refresh are kept and reach the other screen;
  * a reminder completed from a spoken alert is saved;
  * running the simulation writes nothing to the shared cases.
* All other suites pass again: the browser bridge tests, slow server, typing, keep on close, the server tests, and every
  two-screen and refresh test. The only failure is the attendance check that depends on the date.

## December 1 attendance: only Roland De Juan Absent; attendance corrections; case activity counts (Dec 2, 12:30)

* **December 1.** Several agents who worked that day have no log-in on record. The causes were fixed early on Dec 2: sign-ins
  with a team-member account were not recorded, and the end-of-shift check could overwrite a saved log-in. As instructed,
  only **Roland De Juan** is Absent on December 1. Everyone else on the schedule that day without a log-in on record shows
  "Present (corrected)", and a recorded log-in keeps its own time and On time / Late status. This is built into the app, so
  nothing has to be run on the database. The Dec 1 Absent records stay in the database as they were; the report, scorecard,
  attendance rates and Excel files show the corrected status.
* **Manager corrections** (Reports → Performance → Attendance details):
  * "Mark present" on an Absent row, "Mark absent" on a present row with no log-in, and "Undo".
  * Saved in `config/attfix` (marks per shift; days for whole-day corrections) and shown on every screen straight away.
  * A correction never changes a saved log-in time, and the rows show who corrected them.
* **Case activity.** An agent with no log-in on record who updated cases during the shift (from 2 hours before the start)
  shows "Present (case activity)" with the time of the first update, and the end-of-shift check no longer marks them
  Absent. The live Agent Status, case assignment, alarms and alerts are unchanged.
* Realtime updates, saving, alarms and alerts: no change to that code. All tests pass again (two-screen realtime, refresh,
  alarms, maintenance window reminders, voice alerts).
* Tests: `tests/feature_checks.js` (new checks), new `tests/live_att_fix.js`.

## Log-in times not showing (Dec 2, 13:20)

* **Cause.** The 04:30 version saved a "no shift" log-in under the same id as that day's shift. That happened for agents who
  had PAT open outside their shift, e.g. still open after a night shift. From 05:00 on, the app correctly ignored such a
  record for the day's shift, but it also took it as "already recorded" and never saved the shift's real log-in. The
  agents showed no log-in time (Agent Status and the attendance report) even though they were signed in. The Dec 1
  correction in the 12:30 update did not cause it; it only became visible as agents logged in for today's shifts.
* **Fix.**
  * Such a record counts as the shift's log-in only when it was made up to 6 hours before the shift start (PAT open before
    the shift).
  * Otherwise the shift's real log-in is saved over it, as soon as the agent's screen is open on this version. Agents who
    are signed in now get their log-in recorded within a few seconds after the update; nothing has to be run on the
    database.
  * The end-of-shift check never marks Absent on the strength of such a record (it reads the saved record first).
* For a shift today that ended before this update and has no real log-in saved, the report shows "Present (case activity)"
  when the agent updated cases, and a manager can use "Mark present" for the others.
* Realtime updates, saving, alarms and alerts: not changed. All tests pass.
* Tests: `tests/feature_checks.js` (the case is reproduced: it fails on the previous version and passes now).

## Slow opening after the 12:30 / 13:35 updates (Dec 2, 14:30)

Two things added today made the screen that runs the end-of-shift check do far more work than needed:

* **Repeated database reads.** For an agent whose day was blocked by an old "no shift" record (see 13:20), the end-of-shift
  check read that agent's saved record from the database again every second, for as long as the page was open. Each
  shift's record is now read once per page; the shift's own log-in retries at most every 30 seconds.
* **Case activity scan.** The check went through every case's whole history again whenever the number of loaded cases
  changed (many times while the page opens) and at least once a minute.
  * The end-of-shift check now uses a small index: the days each agent worked each case, checklist / maintenance window /
    SLA updates, and only the last 3 days of history. It is rebuilt at most every 3 minutes and not in the first minute
    after the page opens.
  * The reports use the full index, rebuilt at most once a minute.
  * Measured with 1,000 cases × 400 history lines: one scan took 361 ms before and 110 ms now (full: 235 ms), and it runs far
    less often.
* Opening with 1,000 cases measured about 1 s to the first draw and to all cases, the same as before today's updates.
* Nothing else changed: attendance results (Dec 1 correction, case activity, log-in fix), realtime updates, saving, alarms
  and alerts are the same, and all tests pass.

## Alarms, notices, log-ins and saving showing late (Dec 2, 21:45)

* **One failing step no longer holds everything up.** The page runs its checks every second (hand-over screen checks,
  drawing the page, maintenance window notices, temporary ownership requests, recording the log-in) and every 0.3 s
  (alarms, announcements, case alerts, mentions, sounds). These ran one after another without protection: when one step
  failed, for example on unusual data, every step after it was skipped in that tick, and if the failure repeated, on every
  tick. Alarms, notices and the log-in then showed late or not at all. Each step now runs on its own, and the log-in is
  recorded first in the 1-second loop.
* **Alarms no longer wait for the activity feed.** Alarms waited until both the cases and the case-activity feed had
  loaded; a slow activity feed held back every alarm. They now wait at most 10 seconds after the cases have loaded.
* **People on the schedule signed in with a team-member account** now get their own case alarms and their mentions /
  case notifications, as agents do. Their log-ins have been recorded since this morning. The owner name is compared the
  same way as everywhere else (aliases count).
* **Realtime and saving checked:** with three screens open, the page sends about 1 request per second per screen while
  idle (nothing repeats unnecessarily). A change made on one screen showed on the others in about 1.3–1.7 s with the test
  server, and about 3 s when every server round trip takes 0.5 s, as on a busy Streamlit server. Nothing in the save or
  sync code changed.
* `tests/live_host.py`: optional `STATS=<file>` counts the requests the pages send (for speed checks).

## Coordinators' log-ins; saves, alerts and log-ins reaching other screens faster (Dec 2, 22:30)

* **Coordinators shown Absent.**
  * A coordinator who signs in with manager access was never recorded: only agent and team-member sign-ins were. Any
    sign-in of a person on the schedule who is not a manager is now recorded.
  * The backup path (the sign-in notes read by the screen doing the end-of-shift work) took a leftover "no shift" record
    from the 04:30 version as "already recorded" and never saved the shift's log-in. It now saves it.
* **Log-in saved in one step.** The log-in used to be saved with a read and then a write, and the read waited behind the
  screen's other saves. When the screen already holds the last 3 days of attendance (normally within seconds of opening),
  the log-in is now saved directly. A save still waiting after 30 s is tried again.
* **Reads no longer wait behind saves** (`web/shim.js`). While a screen keeps saving (typing, many changes), its single
  reads waited until the saves stopped: the attendance check, and refreshes after someone else's change. Up to 5 single
  reads that have waited 2 s or more now go along with the saves. Saves still go first, at most 40 per message, and nothing
  else in the sync changed.
* New test `tests/live_coord_login.js`, run normally and with `LIGHT=1` (MongoDB-like). A coordinator's log-in reaches the
  manager's screen in under 1 s, also with manager access. An agent's log-in and a reminder from a screen that keeps saving
  every 200 ms arrive in about 1 s, and the last typed value is saved.
* All other suites pass (realtime, refresh, alarms, maintenance window reminders, voice alerts, attendance).

## Updates reach every screen after a refresh; managers see who runs an older version (Dec 3, 03:00)

* **Why fixes did not show up for some people.** The page was always served from the same address. A browser could keep
  showing a copy it had stored, even after a refresh, which is why the red "please refresh" message sometimes came back.
  Pages opened before an update also keep running the code they were opened with until they are refreshed. Those older
  copies still talked to the new server, which can explain the slow or white openings, saves, alarms and log-ins showing
  late or not at all, and coordinators' log-ins not being recorded: the fixes for those were never running on their
  screens.
* **Fix.** The page address now carries the version (`pet_station_<version>`), so after an update a refresh always loads
  the new page. A browser can no longer serve an older stored copy. (`streamlit_app.py`; the component's value key stays
  `pet_station`.)
* **Managers see who is still on an older version.**
  * Every page tells the server its version and who is signed in. The server counts the pages seen in the last 2 minutes.
  * Above Agent Status, managers see "⚠ N open PAT pages on an older version: names — ask them to refresh". Pages opened
    before this update show in the count, and their names appear once they run this version.
  * Saves from older pages are still accepted, so work is never lost. Only the ownership lease is refused to them, as
    before.
* New stress test `tests/live_rem_race.js` (normal and `LIGHT=1`). Four screens change the same 6 cases at once: one sets
  a reminder on each, the ownership screen moves owners and requests temporary ownership, and a coordinator and another
  agent tick items. Everything is kept on every screen and after a refresh, and the alarm goes off.
* New server tests `tests/test_old_pages.py`. All other suites pass.
* **After this update:** reboot the app, then ask everyone to refresh PAT once. Anyone the notice still lists should
  refresh again (Ctrl+Shift+R / Cmd+Shift+R).

## "My Cases" includes temporarily reassigned cases; "🛟 Temporarily mine" filter (Dec 3, 03:30)

* When the owner is on PTO or rest day and a case is temporarily reassigned to the coordinator on duty, the case now shows
  under **My Cases** for that coordinator, both once approved and while it waits for their approval.
* New checkbox next to My Cases: **🛟 Temporarily mine** shows only the cases temporarily reassigned to you. Extract Excel
  lists it among the filters in use.
* In the case list, a temporarily reassigned case shows the 🛟 badge with the coordinator's name next to the owner (violet:
  approved; amber: pending).
* Nothing else changed: the owner stays the case owner, and saving and realtime updates are as before.
* Tests: `tests/feature_checks.js`.

## Add a log-in time for someone tagged Absent by a system error; every log-in saved (Dec 3, 08:00)

* **"＋ Log-in" / "＋ Add log-in time"** (managers, including the Developer):
  * Shown next to an Absent agent in Agent Status, and on Absent rows (or rows without a log-in) in Reports → Performance →
    Attendance details.
  * A small window asks for the log-in time and saves it in the database (`att/<name>_<date>`) like a normal log-in:
    On time or Late from that time, shown on every screen straight away.
  * The record carries who added it and why (`src:'manual'`, `by`, `at`, `why`). The attendance list marks it "log-in added
    by …".
  * The person is no longer Absent on the schedule, Agent Status, attendance rates or Excel files.
  * A saved log-in is never overwritten: if one already exists, it is kept and shown. Agents cannot use it.
* **Every log-in saved, so the problem does not come back.** Besides the agent's own screen and the sign-in notes, the
  end-of-shift check now saves the first case update during the shift as the log-in (`src:'activity'`) when no log-in was
  saved. Before, it only stopped the Absent mark, so the database had nothing. Combined with the Dec 2 / Dec 3 fixes
  (coordinators, team accounts, leftover records, versioned page address), every way of signing in is recorded.
* **Reminders.** New test `tests/live_rem_instant.js` (normal and `LIGHT=1`). A reminder shows beside its checklist item
  in the case window at once and never disappears while it saves (checked every 0.1 s for 6 s). The other screen gets it,
  both screens keep each other's changes, and it stays after a refresh. No change was needed in that code.
* Nothing else changed. Realtime updates and saving are as before, and all tests pass.

## Update — Dec 3, 2026 (late): saving fix, Delete case, Awaiting Closure Confirmation, maintenance-window time zone

**Saving / alarms not kept (priority fix).** The server ran every save while holding one global lock, so each screen
waited for every other screen's database writes (with Atlas-like latency, a message with a few changes took 2.5–4 s and
another screen needed ~7.5 s to see them; saves queued behind that were sometimes overtaken and lost). Now:
- database work runs outside the lock; saves to different documents run in parallel (MongoDB only);
- one lock per document guards the server-side merge, so two screens saving the same case never overwrite each other;
- change counters live in memory and are written to MongoDB in the background (`$max`, never moves back);
- checklist items are merged field by field on both server and browser — a reminder/alarm set on one screen while
  another ticks the same item keeps both changes, and a newly set reminder keeps the item open;
- the browser always sends its merge base, even right after opening a case.
Measured with the MongoDB-like test mode: a message now takes ~0.37 s and every screen has the change in ~1.1 s.

**Delete case** — coordinators, managers and the developer get "🗑 Delete case" in the case window (click twice to
confirm). The case disappears on every screen and does not come back on refresh; the deletion is written to History.

**Awaiting Closure Confirmation** — new case status and a new purple tile. Cases with that status leave "Active" and are
listed under the new tile; changing the status to anything else puts the case back under Active (unless it is closed).

**Maintenance-window time zone** — every maintenance-window form has a time-zone dropdown (default Eastern). The window is
saved as the real moment plus its zone; notices, warnings and alarms fire at the right moment and times are shown in the
window's zone.

**Clean-up** — removed unused Eastern-only helpers (`fmtET`, `xdtET`, `COVER_MW`) and an outdated hand-over note.

**Tests** — `tests/fake_mongo.py` (thread-safe fake MongoDB with latency), `tests/test_save_merge.py`,
`tests/live_dec3.js`; `tests/live_host.py` gains `MONGO=1` (real MongoStore code over the fake) and `TIMING=1`.

## Update — Dec 3, 2026 (23:39): maintenance windows back to EST; Delete case removes the case from the database

**Maintenance-window time zone reverted.** The time-zone dropdown is gone; maintenance windows are typed and shown in EST
(Eastern) exactly as before, and notices / warnings / alarms use that Eastern time (`fmtET`, `xdtET`, `COVER_MW` are back).
The *Maintenance-window time zone* part of the previous section no longer applies. Everything else from that update stays
(saving / reminders / alarms fix, Delete case, Awaiting Closure Confirmation).

**Delete case now removes the case from the database.** The server deletes the case document, its case history and the
notices/mentions about it; one "Case deleted" history record is kept as the audit trail. The deletion is remembered
(`config/deleted_cases`, 30 days), so a screen that still had the case open, or an offline save waiting to be sent, can
never write the old case back. A case added again later with the same number is saved normally. On the screen that
deletes, the delete waits for any save of that case still on its way, and the two-click confirmation is no longer reset
by realtime refreshes.

**Tests** — `tests/test_delete_case.py`; `tests/live_dec3.js` now checks the database after a delete and the EST form.

## Update — Dec 4, 2026 (00:45): temporarily reassigned cases keep moving until the alarm is dealt with

**New rule.** When a case is temporarily with a coordinator (owner off) and its alarm / alert has not been acknowledged and
updated, the case moves at that coordinator's end of shift to the next coordinator on duty, and keeps moving at each end of
shift until the alarm is acknowledged with documentation **and** the next alarm is set (or the owner is on duty again, or
the case is closed). "Not dealt with" means: an alarm whose ETA passed and was not completed/acknowledged, a maintenance
window start not acknowledged, or — once the alarm the cover was for has passed — no next alarm set (a case Awaiting Closure
Confirmation needs no next alarm). Each move asks the new coordinator for approval (same notice as before) and is written to
the case history as "Temporary ownership moved" with the reason; reports count it like the other cover records. An owner on
PTO / OFF with an alarm already overdue and no cover yet is also given to the coordinator on duty.

**Alarms reach the coordinator holding the case.** The coordinator on duty used to get only the informational "monitoring"
alert for a case they were covering; now they get the real alarm (acknowledge & document), also while the cover is still
waiting for approval, and the coordinator a case moves to gets its open alarm again (once).

The rule is checked every 20 s by the one screen that does the automatic ownership work. Saving and realtime updates are
unchanged (an acknowledgement + next alarm reached the other screen in 0.5–1 s in the MongoDB-like test).

**Tests** — new block in `tests/feature_checks.js`; `tests/live_cover_rotate.js` (two screens, also with `MONGO=1`).

## Update — Dec 4, 2026 (01:18): scroll bars, December 1 correction removed, "＋ Log-in" saves on the first try

**Scrolling.** The "Add a new case" window could not scroll: a rounded-corner style rule also set `overflow:hidden` on it,
so the bottom of the form was out of reach on smaller screens. It scrolls again. The page, the cases table and that window
now have visible scroll bars (the "thin" ones were hard to see, and hidden on a Mac). No layout change.

**December 1 attendance correction removed.** The built-in rule (everyone present on Dec 1 except one name) and whole-day
corrections are gone; an older whole-day correction saved in `config/attfix` is ignored. A missed log-in is fixed with
"＋ Log-in". Per-shift "Mark present / Undo" by a manager is unchanged.

**"＋ Log-in" saving.** Causes found: (1) the save first read the record and only then wrote it — a slow or failed read
stopped the save; (2) any attendance update arriving while it was being saved put the old "Absent" record back on screen,
so it looked unsaved; (3) the screens that write attendance (sign-in, end-of-shift check, case activity) each read and then
wrote, so an "Absent" record could be written over a log-in saved a moment earlier. Now the log-in is written straight
away (retried until it gets through, also after a reload), stays on screen while on its way, and the server decides every
attendance write one at a time per record: a saved log-in is never replaced by an Absent record or a later time.

**Tests** — `tests/test_att_put.py`, `tests/live_att_save.js` (also with `MONGO=1`), feature checks updated.

## Update — Dec 4, 2026 (02:52): no more sudden white screen / reload while working; alarms never lost on a reload

**Cause of the sudden reloads.** The Dec 3 update put the page version into the app frame's name (`pet_station_<version>`).
A new name changes the frame's address, so after every update or reboot each open page reloaded by itself (white screen),
even while someone was typing — the automatic reload removed on Nov 25 had come back through another door. The frame's
name is fixed again (`pet_station`): an open page keeps running and shows the red "please refresh" bar. What the Dec 3
change was for (a refresh showing an older copy kept by the browser) is kept another way: a page that has just opened and
finds it is an older copy loads the new one by itself, once, within its first 30 seconds and only before anyone has
clicked or typed — never while it is being used.

**Alarms / changes lost on a reload.** Saves of one case go out one after another. If the page went away (reload, frame
rebuilt, app restarted, tab closed) while one was still on its way, the saves waiting behind it — e.g. an alarm set right
after another change — never reached the outbox kept in the browser and were lost (the "Reminder set" history line arrived,
the alarm did not). Now they are all handed to the outbox when the page goes away, and are sent in order (at once, or
after the reload). Setting / removing / completing an alarm and adding a checklist item are also saved at once instead of
after the usual 0.25 s pause.

**If a reload still happens** (e.g. Streamlit Cloud restarting the app), the case that was open and the alarm form with
what was typed in it open again (same person, within 10 minutes), next to the Add Case form that was already kept.

**Tests** — `tests/live_reload_keep.js` (slow database: change on its way + alarm + immediate reload; reopen; outdated
copy; page in use never reloads); feature checks; `tests/test_old_pages.py` updated.

## Update — Dec 6, 2026 (03:27): covers go to available agents (no approval); Awaiting cases out of the MW / Due tiles

**Temporary reassignment rule.** When a case owner is on PTO / OFF (or a cover has to move on because its alarm is still
open at the end of the holder's shift), the case no longer goes to the coordinator on duty. It is shared out between the
**available agents** — on shift at that time, not off / absent / unavailable, not about to end their shift, never the
coordinator on duty or the owner — the agent holding the fewest temporary cases first (then the fewest active cases).
There is **no approval** any more: the agent and the coordinator on duty both get a "🛟 Temporary ownership" notice
(information only, with OK / OK all and Open case, spoken by the voice alerts), and the case history says who was notified.
Only when no agent is available does the case go to the coordinator on duty; it moves to an agent as soon as one is
available while the alarm is still open. Covers made before this update (with the coordinator or waiting for approval) are
taken over the same way. Everything else stays: the agent gets the real alarm (acknowledge & document), the cover keeps
moving at each end of shift until the alarm is acknowledged and updated and the next alarm is set, and it ends when the
owner is on duty again. Report timelines count the new records ("Temporary ownership assigned" / "moved").

**Awaiting Closure Confirmation.** Cases with that status are not counted or listed in the Maintenance Window Reminder tile
(window start passed) or the Due Reminders tile; they come back in both as soon as the status is changed.

**Tests** — feature checks (cover rule, notices, rotation, fallback, tiles); `tests/live_cover_rotate.js`,
`tests/live_ownership_cover.js`, `tests/live_sim_voice.js` updated.

## Update — Dec 6, 2026 (07:32): covers never go to the coordinator on duty; made 3 h 30 / 1 h before

- **No fallback to the coordinator on duty.** When no agent is available, the case waits (it stays where it is) and goes
  to the next available agent as soon as there is one. Covers still held by a coordinator from before move to an agent the
  same way.
- **Only cases with something coming up, and only shortly before it.** A case is temporarily reassigned only for an alarm
  or a maintenance window start: the cover is made **3 hours 30 minutes before the maintenance window starts** and **1 hour
  before the alarm** (`COVER_LEAD`), to an agent on shift at that time. Cases with nothing coming up stay with their owner.
  An alarm that already went off unacknowledged while the owner is off is still covered (as before).
- Everything else from the morning update stays (available agents only, shared out, no approval, notices to the agent and
  the coordinator on duty, moved on at the end of shift while the alarm is open, back to the owner when on duty).

## Update — Dec 6, 2026 (17:44): cases sorted by maintenance window start; today's maintenance window pop-up

- **Sort.** Active cases are listed by the nearest maintenance window start instead of the next alarm: windows coming up
  first (nearest on top), then windows that already started (most recent first); cases without a window after them, still
  by their next reminder. New cases stay on top as before.
- **Today's maintenance windows pop-up.** At the first sign-in of the day a pop-up lists the maintenance windows starting
  today (Eastern day, times in EST). Managers / the developer and the coordinator on duty see every case with a window
  starting today; agents see only the cases they own and the ones temporarily given to them. It can only be closed with
  **Acknowledge**, which appears after 10 seconds (Escape or clicking outside do nothing). Once per person per day in that
  browser; no pop-up when there is nothing starting today.
- **Tests** — feature checks; `tests/live_mwday.js` (also with `MONGO=1`).

## Update — Dec 6, 2026 (20:36): answers no longer dropped (saves / alarms / log-ins), faster on a slow database

**What was going wrong.** The page talks to the server through Streamlit: each message makes Streamlit run the app once and
send the answer back. Three things made answers get lost or late on a slow moment (opening the app, a busy database):
1. **`runner.fastReruns = true`** (`.streamlit/config.toml`): a message arriving while the server was still answering the
   previous one *stopped* that run and started a second one for the same page at the same time; the stopped run kept
   working and then threw its answer away. Now **false**: a new message waits for the current run.
2. **The page re-sent after a fixed 4 s** without an answer — on any moment slower than that, every answer was cut off
   again and again (nothing arrived, the server repeated the same work: slow opening, saves / alarms / log-ins not showing).
   Now the wait follows how fast the server answers (at least 4 s, 2.5 x the usual answer time, doubled after each
   unanswered send, at most 20 s), and coming back to the tab no longer cuts off an answer on its way (`web/shim.js`).
3. **Reads waited on each other on the server**: up to 25 single-document reads per message went to MongoDB one after
   another, and every request waited for its own re-read of the change counters every 2 s. Now single reads of one
   collection are fetched in **one** database call (`MongoStore.prime`), the other reads run at the same time, and the
   counters are always answered from memory (one background refresh every 2 s picks up writes made outside the app).

Measured with the MongoDB-like test database at 2.5–3.5 s per call (much slower than Atlas): before, the app never
finished opening and nothing reached the other screen; now it opens in ~15 s and an alarm reaches the other screen in ~25 s.
At normal speed nothing changes (well under a second).

**Clean-up** — removed `tmpApproveAll` (left over from the approval notice, Dec 6 morning); comments brought up to date.

**Tests** — `tests/test_speed_reads.py`; `tests/live_slow_db.js` (slow database: opens, a new case and an alarm reach the
other screen).

## Update — Dec 7, 2026 (18:08): covers back to the coordinator on duty; absent cover; sort by due time; MW time zones

- **Temporary reassignment goes to the coordinator on duty only** (the Dec 6 sharing out between available agents is
  reverted). The rest stays: only for an alarm / maintenance window start coming up (3 h 30 min before the window, 1 hour
  before the alarm), no approval (the coordinator on duty gets the notice and presses OK), and while the alarm is not
  acknowledged and updated (next alarm set) the case moves to the next coordinator on duty at each end of shift. A cover
  still held by an agent from the Dec 6 rule moves to the coordinator on duty.
- **New reason: absent.** An owner who is on shift but still not logged in **5 minutes** after the start of the shift is
  covered the same way (their cases with an alarm / maintenance window start coming up go to the coordinator on duty,
  logged as "is absent (not logged in 5 minutes after the start of the shift)"). As soon as the owner logs in, those cases
  are no longer temporarily reassigned ("… logged in: the case is back with …").
- **Sort reverted:** active cases are sorted by the nearest due time (next reminder) again; new cases stay on top.
- **Next Reminder** in the case table shows the date and the time (e.g. "Dec 8, 9:30 PM").
- **CSR only** cases have a "🧾 CSR only" tag next to the case number in the case table.
- **Maintenance window time zone.** Set / Edit / Update / Add new maintenance window have a **Time zone** list: Eastern
  (EST / EDT) first and selected by default, then the common zones and every zone of Settings → Timezone and Data. Start and
  end are typed in that zone; the window keeps its zone (`z`) and the case (window list, case table, Excel) shows the
  local time with the zone. `s` / `e` stay the real moments, so a window typed in India time alarms at the right moment.
  **Alarms and notices show the start in Manila time** (maintenance window notices, the "start passed" notice, the
  temporary ownership notice, today's maintenance window pop-up — which now uses the Manila day). The case window shows
  "Start in Manila time (alarms)" under the window. Windows saved before have no zone and are read as Eastern, as before.
  Reports → Daily trend still counts windows per Eastern day (unchanged).
- **Start time colour** (case table, case window, today's pop-up): red when the start has passed, yellow when it is
  3 hours or less away, green when it is more than 3 hours away (closed and CSR only cases are not coloured).
- **Clean-up** — the owner column no longer shows the 🛟 cover badge twice; removed the unused `coverAgent`, `mwSortKey`
  and `tmpApprove`.
- **Tests** — feature checks (cover to the coordinator on duty, absent cover, rotation, sort, Next Reminder date, CSR tag,
  time zone conversion, colours); live tests updated: `live_cover_rotate`, `live_ownership_cover`, `live_dec3`,
  `live_mw_reminders`, `live_mwday`. `tests/test_delta.py`: page size budget 820 KB (+5 KB for this update).

## Update — Dec 8, 2026 (02:40): CSR only in the maintenance window column; "POC" / "POC on duty"

- **CSR only cases** show "🧾 CSR only · no maintenance window" in the case table's Maintenance Window column instead of a
  window (they were already left out of the maintenance window tile and notices).
- **"Coordinator" is now "POC" and "coordinator on duty" is "POC on duty"** everywhere on screen: Agent Status
  ("🎧 POC on duty", the aux shows "POC on duty"), Settings → Profiles & POCs, the temporary ownership and transfer
  notices and history, messages, reports (POC scorecard, also the Excel sheet). Display text only: the role, the
  saved data (`config/coordinators`, the `COD` aux value) and permissions are unchanged, and older history that says
  "coordinator on duty" is still read correctly (temporary ownership timeline, approval response time).
- **Regression check** of the Dec 7 update: feature checks, server tests and every live two-screen test in both modes
  (saving, realtime updates, attendance log-ins, alarms on checklist items, slow database).

## Update — Dec 8, 2026 (05:16): an absent POC's temporarily reassigned cases go to the POC on duty

- A POC who holds temporarily reassigned cases and is still not logged in (shown as absent in Agent Status) **5 minutes
  after the start of their shift** no longer keeps them: **all** the cases temporarily with that POC — whether their alarm
  is still open or not — are temporarily reassigned to the current POC on duty (no approval; the POC on duty gets the
  notice; the case history says "<name> is absent (not logged in 5 minutes after the start of the shift): all the cases
  temporarily with <name> are temporarily reassigned to <POC on duty> (POC on duty)").
- If the absent POC is the POC on duty themselves, the cases go to another POC who is on shift and not absent (never to an
  absent POC — this also applies to the covers for an absent or off owner).
- Not before 5 minutes after the start of the shift; a POC who has logged in keeps their cases; when the case owner is
  back on duty the cover simply ends, as before. Everything else about covers is unchanged.
- Tests: feature checks (absent POC holder, nothing open, 3 minutes, POC on duty absent, logged in, owner back) and the new
  live test `tests/live_poc_absent.js` (two screens, both modes; it fails on the previous version).

## Update — Dec 9, 2026 (10:21): region follows the case; case table; On hold status; clickable all-data Excel

- **Region follows the case from Dec 1, 2026.** A case's region is the time it was received (or, without a received time,
  entered) in **Manila time**: **APJ 6 AM – 2 PM**, **EMEA 2 PM – 10 PM**, **AMS 10 PM – 6 AM** (`caseRegion`, `rgByTime`).
  Its received count, the updates on it, its reminders and its SLA count for that region in the reports and the all-data
  Excel ("Region (received by)" in All Cases). Cases received before Dec 1 keep the earlier rule (the region of the shift
  the agent worked).
- **Scorecard / Agent productivity:** an agent is listed under the region **most of their cases** came from in the period
  and compared with each region's average by the cases they worked (the mixed benchmark already used for agents who worked
  in two regions). Weekly trends follow the agent by name, so a region change does not break them.
- **Case table:** Maintenance Window is the first column (with the colour bar and the transfer tick box); the Checklist
  and Reminders columns are removed. **Next Reminder** is colour coded: **red** past due, **yellow** 1 hour or less to the
  ETA, **green** more than 1 hour.
- **New status "On hold • Awaiting new maintenance window"** (not for CSR only cases, which have their own statuses): the
  case leaves the "maintenance window start passed" tile and gets no "Update the maintenance window" prompt until the
  status is changed. It stays an active case; everything else (reminders, notices of a coming window) is unchanged.
- **Download all data (Excel):**
  - Every number in **Performance by Region** is clickable: it opens the cases behind it on the new **Details** sheet
    (e.g. a day's "Cases received" for APJ lists those cases), with "◂ Back" to the number. Very large files leave the
    oldest daily numbers unlinked so the file stays quick to open (their cases are still in All Cases).
  - The **Summary graphs** are clickable (they open their details), and a "▸ Click to view" line under each graph links to
    the cases behind it (received, closed, active at the end, SLA cases, on time, productivity) or the matching sheet.
  - **Reminders acknowledged on time** (at or before the ETA — the opposite of a due miss) replace the due-miss count in
    the Summary key figures and graphs, Performance by Region and Agent Full Numbers, with their own sheet
    **Reminders On Time**. The Due Misses Report sheet, the in-app reports and the scorecard scoring are unchanged.
- Tests: feature checks (region rule and boundaries, scorecard region, case table, colours, On hold, on-time reminders);
  `tests/live_export_all.js` checks the clickable numbers and graphs and the new sheets.

## Update — Dec 9, 2026 (12:32): "Agent productivity & due misses" made lighter

The view looks and works the same; it does less work when it opens:
- The three collapsed lists (🕘 Attendance, 📋 Full numbers per agent, ⏰ Due misses list) are built only when opened
  (`PERF_LAZY`, `perfLazy`). They were about 70% of the view (on a large test database: 456 KB → 139 KB of page,
  7,400 → 2,600 elements), so every redraw and every layout of the page is cheaper. "My productivity" still opens its
  full numbers straight away.
- The Santa on the dashboard no longer measures the page every second while Settings is open (it forced the whole open
  report to be laid out again each second).
- The report's data fingerprint serialises the staff schedule at most once a second (it did so 14 times per view).
- The history and attendance that load in the background redraw the view once when they arrive close together
  (`repRedraw` waits 0.3 s), instead of once each.
- Test tools: `tests/live_host.py` takes `SEED=<file.json>` (preload a real-sized database) and `BYTES=1` (report big
  answers). New live test `tests/live_perf_speed.js`.

## Update — Dec 9, 2026 (14:14): productivity on the cases the agent holds; daily coverage replaces the region check

- **Productivity (count)** = updated cases, once per case per day, **only on cases the agent held at the time**: their own
  cases, or cases temporarily assigned to them (the POC on duty). Updating a colleague's case no longer counts. For POCs,
  their own and temporarily assigned cases count on duty or not (time on duty is no longer left out). Same rule in the
  productivity view, the scorecard, Agent Status ("updated today") and the all-data Excel (`heldUpd`, `holdAt`,
  `holdSegs`, `workTimes`).
- **Daily coverage** (`coverage`): on each shift the person worked (present in attendance), of the open cases they held
  for 2 hours or more of it (own or temporarily assigned; not Awaiting Closure Confirmation or On hold), the share they
  updated — averaged over their shifts. E.g. held 20, updated 17 = 85%.
- **Scorecard:** the productivity KPI is rated on daily coverage — 90%+ = 5, 80% = 4, 70% = 3, 55% = 2, below = 1 — for
  agents and POCs. There is **no region comparison** any more (the region-average benchmark `regionAvgs` / `benchOf`
  and the POCs' average are removed). Regions remain for grouping only.
- The productivity table has a **Daily coverage** column (with "x of y held"); Agent Full Numbers in the all-data Excel
  has "Daily coverage (productivity rating)"; the guide and the note explain the rule.

## Update — Dec 10, 2026 (02:39): scorecard updated for the recent changes; reason for a new maintenance window

- **Agent scorecard** (weights): Productivity — daily coverage **25%**; **Reminders acknowledged on time 25%** (due
  reminders acknowledged at or before their ETA ÷ all due reminders of the cases they held: 95%+ = 5, 85% = 4, 75% = 3,
  60% = 2) — replaces "Due misses per case"; **Follow-through 15%** (cases received that they updated ÷ received, never
  over 100%); Time to acknowledge 10%; Reminders left unacknowledged 10%; Attendance 15%.
- **POC scorecard**: Approval response time 20%, Requests handled on duty 10%, Hand-over queue care 10%, Productivity —
  daily coverage 15%, Follow-through 15% (same rule, scored from 3 cases), **Reminders acknowledged on time 10%** (own
  and temporarily assigned cases) — replaces "Due misses per case", Reminders 5%, Attendance 15%.
- No region comparison anywhere in the scorecard; a KPI without data still shares its weight equally with the others.
  The productivity view's "Needs attention" monitor and the Due Misses Report are unchanged.
- **Add new maintenance window** asks for the **reason** first in a pop-up: Part Availability, Lift Availability, FE
  Availability, Part is missing, or Others (a comment is required). The reason is shown on the add form (with
  "Change"), saved with the new window (`reason`, `reasonNote`), written in the case history ("· Reason: …") and shown
  in the case's window list. Cancel adds nothing.
- Tests: feature checks (scorecard weights and ratings, on-time count, reason pop-up); new live test
  `tests/live_mw_reason.js`.

## Update — Dec 10, 2026 (11:12): scorecard as one list; lates lower the attendance percentage

- **Scorecard:** everyone is in one list ("👥 Everyone", lowest score first, as before) — no separate block per region,
  since the per-region requirements are gone. The POC guide text no longer mentions a comparison with the POCs' average.
- **Attendance:** a late shift counts for less — **6–15 min late = 0.9** of a shift, **16–30 min = 0.75**, **31–60 min
  = 0.5**, **over 60 min = 0.25** (within 5 min = on time = 1). Before, a late counted 1 − minutes late ÷ shift length
  (10 min on a 9 h shift = 0.98), so the percentage still rounded to 100%. A percentage below 100% is never shown as 100%
  (19.9 of 20 shifts = 99%). Same rule in the scorecard (agents and POCs), the productivity table and the Excel files.

## Update — Dec 14, 2026 (14:09): a theme for every month; New Year's Eve countdown; coaching & role fit report

- **Monthly themes (Philippine celebrations).** After Christmas the month's theme shows by itself (Settings → Theme →
  Christmas → "Then a monthly Philippine celebration", on by default; "🇵🇭 Every month" or any single theme can also be
  chosen). Every Christmas element has its own version in each theme: the character on the Due tile and his list, the
  parade over the cases table (every 10 minutes), helpers in the case window and the alert pop-ups with the things they
  carry, the character popping out of the announcement gift, the corner with a countdown and the agents' names below
  Agent Status, lights / garland / section stripes, falling things and the login page border.

  | Month | Theme | Character on the Due tile · list | Parade |
  |---|---|---|---|
  | Jan (from Dec 31) | 🎆 New Year | Baby New Year · Resolution List | "Happy New Year" jeepney |
  | Feb | 💘 Love Month | Cupid · Cupid's List | Cupid on a cloud pulled by doves |
  | Mar | 💜 Women's Month | Ate Lakas · To-Do List | "Happy Women's Month" jeepney |
  | Apr | 🏖 Summer | Kuya Sunny · Sunburn List | banca with seagulls |
  | May | 🌸 Flores de Mayo | Reyna Elena · Wilting List | Santacruzan arch with sagala |
  | Jun | 🌈 Pride Month | Bahaghari · Rainbow List | "Love is Love" jeepney |
  | Jul | ☔ Tag-ulan & Nutrition Month | Ulan · Rain Check List | paper boats in the rain |
  | Aug | 📜 Buwan ng Wika | Mang Juan · Listahan | "Mabuhay! Buwan ng Wika" jeepney |
  | Sep | ⭐ Ber months | Batang Karoling · Karoling List | carolers with parols |
  | Oct | 🎃 Halloween & Undas | Bruhita · Boo List | witch's broom with bats |
  | Nov–Dec | 🎄 Christmas (unchanged) | Santa · Naughty List | sleigh |

  Countdowns in the corner: Valentine's Day, International Women's Day, Araw ng Kagitingan, Santacruzan (May 31), the Pride
  March (last Saturday of June), Buwan ng Wika, National Heroes Day, Christmas, Halloween. Christmas is exactly as before.
- **New Year's Eve:** at **11:59:50 PM (Manila)** a big 10 → 1 countdown shows on the dashboard, then fireworks and a
  **"Welcome 2027!"** pop-up (once; closes with "Cheers!" or after 25 s). It is drawn over the page — nothing reloads and
  work goes on; reminder / mention / announcement pop-ups stay above it. Settings → Theme has "⏱ Preview the New Year
  countdown". Fireworks and the banner stay Dec 31 – Jan 7; the rest of January keeps the New Year theme with resolutions.
- **Coaching & role fit** (Reports, **managers and the developer only**): for each agent in the period — 📝 documentation
  quality (notes written when completing reminders and checklist items: length, saying what is next, dates / numbers,
  vague or copy-pasted notes), 🔄 updates (daily coverage), ⏰ reminders on time (and still open), ⚡ responsiveness
  (time to acknowledge due reminders; for POCs also transfer answers) and 📅 attendance. It flags who is not performing
  (🚩 action plan / ⚠ coaching / ✅ performing) with the reasons, gives a profile (e.g. All-rounder, Fast responder,
  Thorough documenter, Busy hands, Attendance risk), the fit for the Agent and the POC role, coaching tips and the weakest
  notes. Agents and POCs do not see the tab.
- Nothing changed in saving, realtime updates, the attendance log-in or alerts.
- Tests: `tests/live_themes.js` (every theme, the countdown at 11:59:50 PM with a fake clock, the report's access);
  `tests/test_delta.py` page budget 910 KB.

## Update — Dec 16, 2026 (07:48): New Year sounds every year; covers; POC "temporary reassignment care"; off-hours not counted; MW pop-up

- **New Year sounds:** from 11:59:50 PM on Dec 31 a voice counts **10 → 1** (with a tick each second); at midnight the
  "Welcome <year>!" pop-up comes with **fireworks** (whistle, bang, crackle), **party horns** and a **crowd** shouting
  "Happy New Year! Welcome <year>!". All made in the browser (no sound files). "Cheers!" stops it. Silent when the screen's
  volume is 0, in Do not disturb, or with Settings → Theme → "🔊 New Year sounds on my screen" off. Browsers only play
  sound on a screen that was clicked at least once since it was opened.
- **Every year:** the countdown now runs every Dec 31 for the coming year (2027, 2028, …) whatever theme is set — not only
  when the New Year theme is on. It does not run when the theme is set to Off or effects are hidden on that screen.
- **Temporary reassignment to the POC on duty:** also for an owner marked **Absent on the schedule**, and for an owner whose
  shift already ended when the alarm / window start falls in their OFF / PTO day that has not started yet (e.g. tomorrow
  OFF, window at 1 AM) — it is now covered 3 h 30 min / 1 h before as intended, not only once the OFF day starts.
- **POC scorecard:** "Hand-over queue care" is removed (no hand-over). New KPI **Temporary reassignment care** (10%): of
  the cases temporarily reassigned to the POC, the share they attended while they had them (alarm / window start
  acknowledged, reminder completed or any update) before the case moved on or went back to the owner.
- **Due misses / time to acknowledge:** a reminder that fell due outside the work hours of the person it counts for (after
  their shift, rest day, PTO) is not counted against them (shown "not counted" in the list and the Excel files). One due on
  shift but acknowledged after the shift counts only the time on shift. Applies to agents and POCs (scorecard, productivity,
  coaching report).
- **Maintenance window pop-up:** "Later" now counts only for the person who clicked it and only for that window start.
  Before, the owner's "Later" hid the pop-up for everyone (POC on duty, cover, managers) and also for the next window.
- Saving, realtime updates, attendance log-in and alerts unchanged.

## Update — Dec 16, 2026 (14:10): New Year countdown voice in time with the screen; clear "Welcome twenty twenty-seven"

- **Countdown voice in sync:** each number is said just before it shows on screen (by how long that computer's voice takes
  to start, measured on every number). A number still being said is cut off when the next one is due and a late one is
  skipped, so the voice never falls behind (before, the numbers queued up: "nine" while 7 showed). A reminder being read
  out is never cut off.
- **Clear voice after the countdown:** one voice (the best English voice on the computer), normal pitch and speed — the
  raised pitch and the mix of different voices sounded broken. It says "Happy New Year!" then "Welcome twenty
  twenty-seven!" (years as words, every year: "twenty twenty-eight", …). Fireworks, horns and cheering are turned down
  while it speaks and are made a second at a time (before, hundreds of sounds started at once and could crackle).

## Fix — Dec 17, 2026 (12:26): app not loading data after the Dec 17 restart

- Checked: nothing in the Dec 16 updates touches loading; `streamlit_app.py`, `web/shim.js` and `requirements.txt` were the
  same from Dec 14 (last working) to Dec 16. The Dec 17 restart installed newer software (Streamlit 1.68, pymongo 4.20,
  Python 3.14).
- "The fragment with id … does not exist anymore" appears only a few times after each restart (pages opened before it,
  and a background tab about once a minute) — not for every message — so it is not what stops the data. The quick partial
  runs stay on (as Dec 14-16); `PET_FRAGMENTS = "0"` in Secrets turns them off.
- The database connection now survives a newer pymongo refusing one of the tuning options: it connects again with the basic
  options instead of falling back to memory (no data).
- The app's log now says what the database is doing: `[PAT] Storage: MongoDB database '…' (pymongo …) - connected`, or the
  reason it is not connected / not answering, and when it comes back (passwords are hidden).

## Update — Dec 17, 2026 (12:32): requirements kept to the tested versions; Dec 16 + Dec 17 updates together

- `requirements.txt`: `streamlit>=1.50,<1.58`, `pymongo>=4.6,<4.17` (+ `dnspython`, no `[srv]` extra). The Dec 17 restart
  had installed the newest Streamlit (1.68, a new server engine) and pymongo 4.20; with it the data loaded slowly or not
  at all and the fragment message kept appearing.
- Included: all Dec 16 updates and the Dec 17 checklist dates + pinned case top bar, plus the database log lines and
  connection fallback (12:26).
- If the install fails on Streamlit Cloud (Python 3.14), set the app's Python version to 3.12 (as in the Dockerfile).

## Fix — Dec 17, 2026 (13:01): data not loading — MongoDB reads timing out

- The app's log (new `[PAT]` lines) showed the real cause: the database connects, but every big read timed out after 30 s
  (51 times in 15 minutes, always on the same Atlas node `shard-00-02`) while the quick pings still answered. Each time the
  connection "came back", the app threw away everything already read and started all the big reads again — so the data
  never finished loading.
- Now (`streamlit_app.py`): reads come in batches of 200 documents (each round trip is quick even on a slow link), the
  traffic to Atlas is compressed (zlib), a slow batch may take up to 90 s, and when the connection comes back what was
  already read is kept (it is tied to each collection's change counter, so a changed collection is still read again).
- "The fragment with id … does not exist anymore" once a minute is one browser tab left open from before a restart (a
  background tab sends once a minute). It is harmless; it stops when that tab is closed or refreshed. The
  "Expected ASGI message 'http.response.start'" lines come from Streamlit's own server and do not affect the app.
- Tests: fake cursors in `tests/fake_mongo.py` and `tests/test_mongo_cache.py` accept `batch_size`.

## Fix — Dec 17, 2026 (13:20): login team photo missing

- The newer Streamlit (1.57+, new Starlette / Uvicorn server) failed to send the login pictures, which the app served as
  separate files ("Exception in ASGI application … Expected ASGI message 'http.response.start'" in the log), so the photo
  was blank. On that server the pictures now stay inside the page, as they are in `web/pet_station.html`; on the older
  server they are still separate files. `PET_SPLIT_IMAGES = "1"` / `"0"` in Secrets forces either way.
- Tests: `tests/test_delta.py` checks both ways.
- 13:23: the pictures now always stay inside the page (not only when the new server is detected); `PET_SPLIT_IMAGES = "1"`
  sends them as separate files again.

## Fix — Dec 18, 2026 (16:13): slow loading after log-in (since the Dec 17 login-photo fix)

- Cause: to make the team photo show on the newer Streamlit server, the two login pictures (about 0.75 MB of text) were
  put back inside the page, near its top. The browser had to download them before it could start the app, so the app
  asked for its data much later.
- Now (`streamlit_app.py`, `late_images`): the pictures go at the very end of the page, after the app's script. The app
  starts and asks for its data first; the pictures arrive right after and a small script puts them in place (photo,
  background, faces and welcome picture as before). On a 4 Mbps connection the app now starts in about 2.2 s instead of
  3.7 s. `PET_SPLIT_IMAGES = "1"` still sends them as separate files instead.
- Nothing else changed. Tests: `tests/test_delta.py`.

## Update — Dec 19, 2026 (16:04): Vendor Selector (top 3 vendors for a case, running estimate with revisits)

- New tile **Vendor Selector** on "Tools for this case" (every case type except CSR). Clicking it opens a pop-up above the
  case window (the case window stays open behind it; Escape or × closes it).
- Filled in from the case: account (checked on the server against the real names in the secrets — only yes / no comes
  back, the real name never reaches the page), service level (NBD / 4hr / 6hr call to repair, mapped per vendor with the
  SLA_Map sheet), device (from the model number), lift (and THD lift), maintenance window start / end and the time zone it
  was written in (editable: the times are re-read in the chosen zone and shown in the site's local time).
- Site: country, then state, postal code and city as dropdowns (US ZIP codes filtered by state, Canada, Australia, Japan
  prefectures, Brazil cities). The site is saved on the case (`c.site`) and per account + store number (collection
  `vsite`, read only for the open case's account). A case with no store number is never guessed; the account's saved sites
  are offered, grouped by country.
- Results: the 3 cheapest vendors in US dollars with a line-by-line breakdown, then every priced vendor, fixed-fee
  contracts and vendors that cannot take the job (with the reason). Distance, onsite hours and travel hours are not asked:
  travel comes from the vendor's zone lists, a standard 2 h visit inside the window is assumed.
- "Select" records the vendor on the case (`c.vendor`: name, estimate, service level, who, when) with a history line; it
  shows in the case details and reaches every screen in real time.
- Revisits: every revisit is priced too, with the case vendor by default, and the case shows the **running estimated
  cost** for all visits. A revisit added later counts at the first visit's estimate until the selector prices it.
- Rate card tab (managers and the developer only): import Excel (check screen first: rows added / changed / removed,
  errors; choose to replace sheets or only add / update), download the current rate card (formatted, all sheets) or a
  formatted template. The rate card that comes with PAT is `data/vendor_rate_card.json.gz` (from
  Rate_Card_Geography_and_Exceptions_FY27.xlsx); an imported one is kept in the database (`config/vendorRates`).
- Exchange rates: European Central Bank daily reference rates, fetched by the server (refreshed every 6 hours); a manager
  can override a currency.
- Speed: the selector's code and the rate card are fetched from the server only the first time someone opens it, so
  opening PAT is as fast as before.
- Files: `web/vendor_selector.js` (new), `data/vendor_rate_card.json.gz` (new), `web/pet_station.html`, `web/shim.js`,
  `streamlit_app.py`. Tests: `tests/test_vendor.py`, `tests/live_vendor_selector.js`, `tests/feature_checks.js`.
- Realtime updates, saving, attendance log-in and alerts are unchanged.

## Update — Dec 19, 2026 (17:59): Vendor Selector faster and smaller; rate card moved to Settings; first tool on every case

- Speed: the Vendor Selector used to fetch its code (110 KB) and the rate card (250 KB) through the app's data connection
  the first time it was opened. On Streamlit that answer shares the channel with every save and update, so opening it made
  the whole app slow. Now both come with the page, at the very end (after the app's script, so the app starts and loads
  its data first; `streamlit_app.py`, `late_vendor`). The rate card is kept in a compact form (about 130 KB instead of
  250 KB; `RC.packModel` / `RC.unpackModel`). When PAT has been up for 20 s and the screen is idle, the rate card is
  opened and indexed in the background, so the first click opens the selector at once. In the test setup, with every
  server answer delayed by 1.5 s, the selector opens in about 0.2 s instead of 5.8 s. The form shows at once; the secret
  account check and the account's saved sites fill in when they arrive. An imported rate card and the last exchange rates
  are kept in the browser, so they are not downloaded again on every visit.
- The Rate card tab is no longer in the pop-up: it is in **Settings → Timezone and Data → Vendor rate card** (managers and
  the developer): import Excel, download the current rate card or a template, exchange-rate overrides.
- Smaller text in the pop-up, the same size as the case details (12–14 px), so there is less scrolling.
- The Vendor Selector is the **first** tool in "Tools for this case", on every case (CSR cases too).
- Files: `web/vendor_selector.js`, `data/vendor_rate_card.json.gz` (compact form), `web/pet_station.html`,
  `streamlit_app.py`. Tests: `tests/live_vendor_selector.js`, `tests/feature_checks.js`, `tests/test_vendor.py`,
  `tests/test_delta.py`. Realtime updates, saving, attendance log-in and alerts are unchanged.

## Update — Dec 23, 2026: white screen, attendance, Vendor Escalation

### White screen that opens again by itself, and pages that stop getting answers

- Cause of the white screen: when the connection between a browser and Streamlit drops for a moment, Streamlit stops the
  update that is running. If that happened before the update had drawn PAT's frame, Streamlit removed the frame (white
  screen) and the next update built it again (PAT "reopens", and the last change could be lost).
- Fix (`streamlit_app.py`, `_runner`, `frame_hold`): once an update has started, the frame is always drawn before Streamlit
  may stop it, so the frame is never removed. The frame also has PAT's background colour with "PAT is opening…" instead of
  plain white while it loads for the first time.
- **Second cause of the same white screen**: after a reconnect Streamlit draws the whole page once, and the page's own
  message follows right behind it. If that second run started before the browser had fetched the drawing (a few hundredths of
  a second), Streamlit threw PAT's frame out of the waiting messages but still reported "page finished", and the browser
  removed the frame. Fix (`streamlit_app.py`, `keep_whole_run`): nothing is thrown away while a finished whole-page run is
  still waiting for the browser. In the test setup with a slower line: 10 connection drops gave a white screen before,
  none now.
- Cause of pages that stay open but stop saving and updating (and of log-ins that never arrived): after some drops
  Streamlit gives the browser a new, empty session. That session refuses every message ("The fragment with id … does not
  exist anymore") until the page is refreshed; in the log one page stayed like that for more than an hour.
- Fix (`web/shim.js`, `connWatch`, `connCheck`, and `streamlit_app.py`, `wake_button`, `_open_page_msg`): the page is told
  the moment the connection drops, notices that nothing is answered any more and asks the new session for one whole run,
  by itself, without a reload. Work goes on where it was, what is typed stays, and unsaved changes are sent again (about
  10 s after the drop in the test setup, about 22 s when the connection state cannot be read). The server never runs the
  same message twice, so a change that is handed over again cannot overwrite newer data.
- New log lines, one per event: `[PAT] A page opened again N s after its last sign of life: …` (with the reason: the
  browser put the tab to sleep, the frame was rebuilt, or the page was refreshed) and
  `[PAT] A page without answers for N s after a dropped connection works again`.
  One or two "fragment … does not exist anymore" lines can still follow a drop; they stop within seconds.
- `requirements.txt`: Starlette is kept below 1.4. The newest Starlette does not work together with this Streamlit version
  when a file is served ("Expected ASGI message 'http.response.start'", 131 times in the log).

### Attendance: absences shown as Present or not shown

- Cause: the month attendance tracking started in is a grace month (every scheduled shift counts as present). The start
  (`config/att` → `since`) is set once. A screen that could not read it took it as "never set" and saved the current time
  as the start. The grace month then moved to December, so absences already tagged showed as **Present (first month)** in
  Attendance details and as a normal shift on the Shift Schedule, and no new absence was tagged.
- Fix: the start is put back to the oldest attendance record on file (`attSinceFix`); the server never saves a later start
  over an earlier one (`att_since_keep`); a month from December 2026 on in which someone is tagged Absent is never treated
  as the grace month (`attGraceEnd`). The days on which nothing was tagged are kept with the start (`gap`): a shift without
  a log-in on those days still shows as Absent.
- **What shows as Absent**, in Attendance details and on the Shift Schedule alike (`attOf`, `attAbsDays`): a shift that was
  tagged Absent and neither corrected in PAT nor corrected or deleted in the database. PTO, OFF and corrected days do not.
- **Deleted in the database** (`_att_watch`, `attNoRec`): a change made directly in MongoDB shows in PAT within about 2
  minutes, without a refresh. A deleted Absent record counts as a correction ("Present (corrected) by a change in the
  database") and is not tagged again; before, an open screen could tag the shift Absent again. Records deleted before this
  update are not counted; Attendance details names them under the list ("shifts with no log-in and no attendance record"),
  with **Mark absent** for a manager.
- **Mark present / Mark absent**: each correction is saved on its own (`att_marks_save`). The whole list used to be sent
  from the manager's own copy, so two managers at the same moment, or a page with an old copy, removed each other's
  corrections and the absence came back.
- A log-in saved under another spelling of the same name counts for that person (`attAlt`). The list shows every row of
  the month (it stopped at 400) and says when older days are still loading.
- When a manager types the shift back over an automatic Absent on the Shift Schedule, it is saved like **Mark present**.
- Log-ins in real time, automatic Absent tagging, ＋ Log-in and lates work as before.

### Vendor Escalation (new tool on every case, right after the Vendor Selector)

- Opens once a vendor is chosen on the case. Two separate parts, one after the other:
  1. **The vendor's own contacts**: as many levels as the vendor has given (1 to 20, for example 5 or 6 for Barrister).
  2. **The Vendor Management team**: locked until every contact of the vendor was tried without a response. Then the people
     who cover the vendor and country, in order (1st, 2nd, 3rd …), only those on shift by the schedule in Manila time
     (OFF and PTO are skipped, with their next shift); the back-up only when nobody else is on shift; Management Support last.
- It shows **one level at a time**, with the contacts by type of communication (phone, email, Teams, other) and call / email
  / Teams / copy buttons. Every type of communication of a level has to be tried before the next level appears; people of
  later levels are not shown before that. A vendor that has given no contacts yet starts with the Vendor Management team,
  and the pop-up says so.
- Every attempt is recorded: who recorded it, when, the contact, the outcome and a note. Outcomes: **no response**,
  **responded** (the escalation goes on hold), **still responding**, and **stopped responding** for someone who had
  responded before. Own entries can be undone for 10 minutes; "Start a new round" begins at level 1 again and keeps the
  record. Entries go to every screen in real time and into the Case History; two people recording at the same moment both
  keep their entry (`c.esc`, merged entry by entry).
- Second tab **Supply chain, order management and after hours**: the contacts and steps for the case's country, special
  handling, and the account's queue, MSM and CXM contacts.
- **Settings → Timezone and Data → Vendor escalation** (managers and the developer): **Import Excel**, **Download current**
  and **Download template**. The import shows a check screen first (what changes per sheet, "2 → 7 levels" per vendor,
  mistakes with their row number); mistakes stop the import, and nothing is saved before **Apply for everyone**. A sheet
  that is missing or empty in the file stays as it is in PAT.
- The workbook: *Start Here* (guide), *Vendor Contacts* (one row per contact person, with its level; vendors without
  contacts have five yellow rows ready to fill in, ignored while they are empty), *VM Team by Vendor* (who covers which
  vendor and country), *VM Team* (usual week and contact details), *Schedule Mon YYYY* (one column per date for PTO, OFF and
  other shifts, filled with the usual week), then the supply chain, carrier, after-hours and account sheets. Drop-down
  lists, a colour per level, frozen headers.
- To add a level: add a row for the vendor with the next number and import the file. To remove one: delete its rows. A row
  for one country is used there instead of the "All" row of the same level.
- The first consolidated workbook (one sheet *Vendor Escalation Matrix* for both) is accepted too: people of the Vendor
  Management team go to *VM Team by Vendor*, everyone else becomes a contact of the vendor.
- Privacy: the contacts are not in this repository. They are imported by a manager and kept in MongoDB (`_private/esc`),
  and a page loads them only when the tool is opened. Rows that belong to an account are stored under its pseudonym from
  `ACCOUNT_REAL_NAMES`; text that contains the customer's name is stored encrypted and shows as `•••` (Copy and a
  manager's download give the full text). Accounts without a pseudonym are not stored, and the import says which.

### Small fixes

- **A change taken back within about a second is saved too** (`INFL` in `saveNow`): an item ticked and unticked, a severity
  changed and changed back, an entry undone. It looked "not changed" because the first save was still on its way, and the
  first value came back a moment later.
- The Vendor Selector and Vendor Escalation pop-ups close when someone is signed out.
- A computer whose clock is corrected while PAT is open uses the right time at once.

### Files and tests

- Files: `streamlit_app.py`, `web/pet_station.html`, `web/shim.js`, `web/escalation.js` (new), `web/vendor_selector.js`,
  `requirements.txt`.
- Tests: `tests/streamlit_model.py` (a model of Streamlit's sessions that runs the real app; Streamlit itself is not
  needed) with `tests/live_sessions.js`, `tests/test_frame_hold.py`, `tests/test_att_watch.py`,
  `tests/live_att_absences.js` (changes made in the database itself), `tests/test_escalation.py`,
  `tests/escalation_checks.js`, `tests/live_vendor_escalation.js`, `tests/feature_checks.js`.
- Realtime updates, saving, attendance log-in and alerts are otherwise unchanged.

## Clean-up — Dec 25, 2026: unused, outdated and conflicting code

PAT works as before. What went was found with a parser (which names can be reached at all), with the coverage of every test (what never
runs) and by asking the browser which styles it ignores; each piece was then checked by hand.

### Removed (nothing used it any more)

- `web/pet_station.html`
  - The old "cases today" numbers that Agent Status stopped showing on Dec 2 (`dayParts`, `dayWorked`, `workersIn`, `workDays`).
  - The pop-up for automatic moves, switched off since Nov 13 (`NOTED`, `RNOTE`, `flushMoves`), and the branches that moved a case to
    the hand-over queue removed on Dec 2 (the name is still known for cases saved before).
  - Calculations in *Download all data* whose results were never shown (among them a whole month of statistics).
  - Small helpers, lists and marks: `onDutyAt`, `attAutoAbsent`, `charIn`, `nlIs`, `nyCountSnd`, `SIM_REMS`, `NOTICE_QUEUE`,
    `NAUGHTY_T`, `SEENP`, `COVER_MW`, `COVER_AL`, two icons, and about 25 unused variables and parameters.
  - Styles: a phone layout block that browsers always ignored because of a stray `\n` in front of it (it never had any effect), two
    invalid font lines, four utility classes, and rules that a later rule always overrides.
- `web/shim.js`: parts of the storage interface the page never calls (downloads, `isOwner`, `canEdit`, `can`, `me`, `profiles`, asset
  list and delete, adding to a collection without an id).
- `streamlit_app.py`: the requests `asset_list` and `asset_del`, and the switch `PET_SPLIT_IMAGES` with the old way of sending the login
  pictures as separate files (the way that made them disappear on Dec 17). They are always at the end of the page now, and the switch
  is ignored if it is still in Secrets.
- `web/vendor_selector.js`: distance, travel hours and number of lifts (inputs of the first prototype that PAT never fills in),
  `statesFor`, the old rate card tab, unused exports. `web/escalation.js`: three unused exports.
- Tests: 51 checks of rules removed on Dec 2 and `tests/_prof_tmp.js`.

### Conflicts solved

- The tool tiles were styled twice; there is one definition now. The old fixed colours for New Year, Love Month and Halloween no longer
  compete with the monthly themes (the lights keep the colours they had).
- `use_fragments` was described as off by default while it is on. Comments that described the removed hand-over and balancing rules are
  gone or corrected, and so is the overview at the top of this file.
- Texts on screen that contradicted the rules since Dec 2: "Your open cases stay with you *until your end of shift*", "no more
  handovers", "follows shift handover", "end-of-shift hand-over", "auto-assign at EOS". Eight texts in Settings still said "coordinator"
  instead of "POC".
- The Vendor Selector showed "Does not offer undefined" for a vendor without that service; it now names the service.

### Kept on purpose

- Everything that reads or writes older case fields (for example `bal`, `hop`, `hoq`, `eos`), so nothing changes in what is saved.
- The kept-copy, outbox and reconnect code, the one-time repair of closed cases, and loading the Vendor Selector and Vendor Escalation
  on demand (used when someone clicks before the end of the page has arrived).
- `ATT_OFF` (the tests switch attendance off with it) and the IM•LOGIC bridge file, which is shared with that app.

### How it was checked

- Old and new version side by side with a frozen clock and the same 30 cases, every element with its text, position and style:
  163 screens at desktop width (460,000 elements) and the same 163 at phone width (510,000). At each width 154 are identical; the other
  nine differ only where a corrected sentence is shorter (six) or a Cancel button lost an argument nothing read (three).
- The old and the new price engine of the Vendor Selector with the real rate card: 59,156 questions, 104,112 vendor answers, no
  difference except the corrected text above.
- All 199 functions used by buttons and fields exist, with the same number of uses as before.
- All tests, also with the MongoDB code and with dropped connections. The check for the screen that does the automatic work no longer
  depends on timing.
- Files: `streamlit_app.py`, `web/pet_station.html`, `web/shim.js`, `web/vendor_selector.js`, `web/escalation.js`, `README.md`,
  `tests/`. `requirements.txt` is unchanged.

## Update — Dec 27, 2026: phone layout, reports that stay open, saving and alarms re-checked, no white screen

Asked for: switch the phone layout on, keep opened report lists open, check saving, attendance, alarms and the checklist once more,
and no sudden white screen. The faults listed here were all in the version in use. Those in bold each have a test that fails there
and passes now.

### Phone layout (screens up to 640 px)

- The block of phone styles that a stray `\n` had switched off is back, rewritten for today's screens: windows use the full width,
  the header no longer overlaps, the search box and the buttons use the whole row, notices open at the top, and an iPhone no longer
  zooms in when a field is tapped. Wider screens look as before.

### Screens are updated in place (`morphTo`)

- A redraw changes only what is different, so an opened list, a scrolled part, the cursor and half-typed text stay. Report lists no
  longer close when new data comes in, and an open report follows the cases and their history (at most every 4 seconds).
- **The wrong checklist item could be ticked or renamed.** A click named the item by its position; when an item was added or removed
  on another screen in that moment, the click hit the neighbour. Clicks now name the item itself.
- **The open case did not follow the others while the cursor was in one of its fields** (it stays there after adding an item): up to
  two minutes in the test. Now it does, without touching what is being typed. The same for dates set by a colleague and an open
  Settings tab.

### Saving

- **An alarm or a tick on a new checklist item could be lost.** When another screen saved the same case in the seconds after an item
  was added, it passed the new item on in its list the way it knew it, and the server took that for the newer one. The page now
  sends the right base along (`saveNow`), and the server never lets an item it already has be replaced by a sender that did not know
  it (`merge_by_id`).
- A deleted case number that was added again showed on the screen but was not in the database.
- The first changes to a new case (within about a second) were sent as the whole case again and could put back what somebody else
  had changed in that second. They are sent as changes.
- **Before the first answer of the database** (a slow start, no copy in the browser yet) the page looked empty ("No active cases",
  "Local Data"), and a case added in that moment was lost. It now says "Loading the cases…", and Add Case and Settings wait for the
  data.

### Realtime

- **A page that opened without a copy of the data read everything again after every change of anybody**, for as long as it stayed
  open: the case list, the activity feed and the settings (in the test 6 changes caused 35 reads; now 1). That happened when nobody
  had opened PAT in the ten minutes before and the browser had no copy of the last 12 hours, as at the start of a shift. It made
  that screen slow and gave the server work everybody felt. Such a page now keeps what it reads, and changes arrive as small pieces
  as everywhere else (`PIECE` in `web/shim.js`).
- **Tabs in the background kept taking the automatic work away from the screen in front, without doing it.** A browser runs the
  timers of such a tab only once a minute, and what the tab knew was a minute old. With several of them open, giving out waiting
  cases, temporary ownership and marking absences came minutes late: in the test with four such tabs the screen in front had the
  work 0% of the time, now 100%. A screen takes it over only after it has heard from the server that nobody has it, and never on the
  older copy a page opens with.
- Alarms, new cases and changes of colleagues came up to a minute late in a tab in the background. A small worker keeps the time
  there: alarms are checked every second, the server is asked every 10 seconds.
- After a dropped connection the page works again after 0.3 to 1.5 seconds, at worst about 5 (it was up to 15).

### Signing in and attendance

- **A refresh signed people out when the first answer took more than 0.3 seconds**: everyone added to the schedule after the
  built-in list of names was made, and everyone with an account of their own. The sign-in is kept now; nothing is decided before the
  data is there.
- A face could be clicked before the password state was known; a protected profile then looked like one without a password. The
  click waits.
- Sign in by e-mail said "Incorrect email or password" while the accounts were still loading.

### Alarms

- **Nothing is lost when the page loads again** (refresh, frame drawn anew, tab woken up): the alarm on the screen, the ones waiting
  behind it, snoozed alarms, an alarm that fell due while the page was loading, and a mention, announcement or scheduled alert
  nobody acknowledged. What was acknowledged stays away; opening PAT anew in another tab starts clean, as before.

### White screen

- Streamlit can throw the app's frame away and draw it again (connection replaced, app restarted). Until now that was a white area
  and a start from the login page or the bare dashboard. Now a still picture of the last screen stays in place, the data is handed
  over, and usually within 1 to 2 seconds everything is back: open case or report, opened lists, filters, typed text, cursor, scroll
  position, alarms. If it takes longer than 3 seconds a line says "Reconnecting… your work is kept".
- When the whole tab is loaded again (refresh, or the browser had put the tab to sleep) there is a short loading moment, then the
  same comes back. A second refresh within 20 seconds starts clean on purpose.
- Browsers put tabs to sleep to save memory: a sleeping tab loads again when it is opened, and nothing rings in it meanwhile. To
  prevent it, add the address of PAT to *Always keep these sites active*. Chrome: Settings > Performance. Edge: Settings > System
  and performance > Performance.

### How it was checked

- **Long test** (`tests/soak_people.js`): four agents and a manager work on the same cases for 3.5 minutes with real clicks and keys
  while connections drop, pages are refreshed and frames are drawn anew. Four runs in the different ways Streamlit can reconnect,
  with and without the MongoDB code: 527 items added, 212 alarms set, 102 acknowledged, 353 ticks, 79 dropped connections, 40
  refreshes or new frames. Nothing was missing, doubled or put back, in the database, in the history and on every screen. An added
  item reached the other screens after about 1.5 seconds (all five screens and the server on one small computer). The version in use
  fails this test.
- Frame drawn anew, filmed: no blank picture, everything back after 0.3 to 0.8 seconds.
- All other tests: 103 on the server, 1,029 on the page, 44 with several live screens in both database modes, the IM•LOGIC bridge,
  six ways of reconnecting, opening without a copy of the data.
- Old and new version side by side: 163 screens at desktop width look the same (the only differences: the step the walking elf is
  at, and buttons of the schedule that now carry the person's name). 70 screens checked at phone size.
- Not possible here: Streamlit Cloud itself, MongoDB Atlas and real phones.
- New tests: `tests/soak_people.js` (the long test above), `live_item_alarm_race.js`, `live_new_case.js`, `live_reports.js`,
  `live_alarm_reload.js`, `live_signin_kept.js`, `live_background_tab.js`, `live_background_lease.js`, `live_frame_rebuilt.js`,
  `reports_keep.js`; extended: `live_open_without_boot.js`, `typing_keep.js`, `test_save_merge.py`, `feature_checks.js`,
  `streamlit_model.py`.
- Files: `streamlit_app.py`, `web/pet_station.html`, `web/shim.js`, `README.md`, `tests/`. `requirements.txt` and Secrets are
  unchanged; nothing needs to be moved or merged in the database.

## Update — Dec 29, 2026: no region in the agent productivity report

The scorecard has had one list for everyone since Dec 10; the agent productivity report still showed regions. Now it does not.

- **Reports → Agent productivity & due misses:** one block **"👥 Everyone"** instead of one block each for APJ, EMEA and AMS: summary
  cards, chart and table hold all agents, in the order used inside each region before (who needs attention first, then the highest
  productivity). Gone too: the note "earlier EMEA 3 days" behind a name, the Region column in *Full numbers per agent*, and the
  sentences about regions in the texts and the guide.
- **My productivity** (the agent's own view): "How you compare with the team" uses the average of the **whole team**. It was the
  average of the agents in the same region.
- **Download Excel** of this report and of the scorecard: no Region column in Scorecard, POC scorecard, Dashboard and
  Productivity; one chart with all agents instead of one per region.
- **Scorecard:** the small region label under each name and the last sentences about regions are gone. Scores are unchanged.
- **Download all data (Excel):** the Region column is gone from the two tabs that repeat this report and the scorecard by month,
  **Agent Full Numbers** and **Monthly Scorecard**.
- **Unchanged:** the region of a *case* (the time it was received) in Download all data: Performance by Region, All Cases,
  Reminders On Time, Due Misses Report, Details and the Summary graphs. No number was changed: productivity, follow-through, due
  misses, attendance and scores are counted as before, for the same agents.
- One help line in the Shift Schedule no longer says that the schedule sets "the region used in the scorecard".
- Earlier sections of this file that describe this report or the scorecard by region (Nov 14, Nov 17, Dec 9) no longer apply.

Checked on the same data and at the same time, old version next to new: in four files of *Download all data* every cell, colour,
width and graph is the same apart from the two removed columns (about 226,000 cells); 163 screens are the same apart from this
report, the scorecard, My productivity and the help line. New test `tests/live_perf_excel.js`; extended: `live_export_all.js`, `feature_checks.js`.
Files: `web/pet_station.html`, `README.md`, `tests/`. `streamlit_app.py`, `web/shim.js`, `requirements.txt`, Secrets and the
database are unchanged.

## Update — Dec 29, 2026 (11:46): due misses — 15 minutes leeway; OFF, PTO, Lunch and Break do not count

- **15 minutes to update.** A reminder is a due miss only when nobody dealt with it by **15 minutes after its ETA** (`MISS_MIN`). In
  those 15 minutes nothing is counted. Then:
  - acknowledged or completed within them = **on time** (also in "Reminders acknowledged on time" of the scorecard and in Download all
    data);
  - moved to another time, removed, or the case closed within them = not counted at all, like a reminder moved before its ETA.
- **Not counted against the person** when they did not have those 15 minutes, that is, at the ETA or at any time in the 15 minutes they were
  - off shift by the schedule: OFF, PTO, Absent on the schedule, before or after the shift (as since Dec 16; new: also when the shift
    ends before the 15 minutes are over);
  - **Unavailable for Lunch or Break**. Coaching, Admin and Other still count, and so does being Absent (no log-in) without OFF or PTO
    on the schedule, as before. The POC on duty shows as "POC on duty" and cannot set Lunch or Break; pass the duty on first.
- Such a miss is in no number: not in due misses, on time, time to acknowledge or still unacknowledged. The **Due misses list** and both
  Excel files show it with the reason, e.g. "Not counted: Test Amy was on Lunch (12:01 PM – 12:58 PM)". The closed list shows how
  many count and how many do not.
- **Lunch and Break times are kept from this version on.** Until now PAT only knew the current status, so for earlier days nobody can
  tell who was at lunch. Each Lunch / Break of a minute or more is saved when it ends (`auxlog/<name>_<start>`: name, reason, from,
  to), also when it ends because the person is put on duty as POC or signed out for inactivity. One still running counts from the
  status itself. One left on after the shift does not reach into the next shift. Only the reports read these times; they are not part
  of the data a page opens with.
- The 15 minutes and OFF / PTO apply to **all dates**, so numbers and scores of earlier periods can go up. Nothing in the
  database was changed for it: the reports work it out when they are opened.
- Two errors are gone: a reminder of a **canceled case** that was closed before the ETA counted as a miss and stayed "still
  unacknowledged" for ever; a reminder **removed** after its ETA stayed "still unacknowledged" for ever too (removed after the 15
  minutes it is still a miss, but no longer an open one).
- Unchanged: alarms ring at the same moments, the Due Reminders tile counts a reminder from its ETA, the miss counts for whoever had the case
  at the ETA, and the time to acknowledge is measured from the ETA (also for those acknowledged within the 15 minutes).
- An open report follows by itself: when someone starts or ends Lunch or Break, and when the 15 minutes of a reminder are over.
- Tests: `tests/live_due_miss.js` (new: several screens, both Excel files); a table of 42 cases in `feature_checks.js`; adjusted: `shim_reconnect.js`,
  `reports_keep.js`, `live_reports.js`, `live_perf_speed.js`, `test_mongo_cache.py`. Files: `web/pet_station.html`, `web/shim.js` and
  `streamlit_app.py` (one line each, for the new records), `README.md`, `tests/`. `requirements.txt` and Secrets are unchanged.

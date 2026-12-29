# Stripe-O-Matic 9000 — striping & signage take-off and quoting

A small web app for PCI estimators. You measure striping, markings, markers and signs on aerial imagery or on PDF, DWG and DXF plans, and it produces quantity quotes in the same layout as the estimating workbook's **Quote** tab. Pricing is handled in a separate module; Stripe-O-Matic deals in quantities only.

## Run it

Requires **Node.js 18 or newer** (`node -v` to check).

```bash
cd ~/Projects/Stripe-O-Matic_9000/app
npm install        # first time, and again after an update that adds packages
npm start          # → http://localhost:8080
```

Or run `./start.sh`, which does both steps.

Other people on the office network can open `http://<this-computer's-IP>:8080`. To change the port, run `PORT=3000 npm start`.

All data is stored in `data/db.json`: items, settings and projects. A dated copy goes into `data/backups/` once a day, and the last 30 are kept. To start over, delete `db.json` and the app rebuilds it from `data/seed.json`.

## Hosting on Render

`render.yaml` sets up a Render web service with a persistent disk for all saved data (`DATA_DIR=/var/data`).

1. Put this folder in a **private** GitHub repository. `.gitignore` keeps the database, plans and backups out of it.
2. In Render, choose **New → Blueprint**, pick the repository, and enter an `INITIAL_PASSWORD`.
3. When the service is live, sign in as `kr` with that password. Then go to Admin → Company → **Restore from backup…** and upload a backup made on your PC (Admin → Company → **Download backup**).

The disk needs a paid instance, because free instances have no persistent disk and go to sleep. The 2 GB *Standard* size is recommended; plan-sheet rendering can run out of memory at 512 MB.

| Setting | What it does |
|---|---|
| `DATA_DIR` | Where the app saves data. The default is `./data`. |
| `PLAN_TILE_WORKERS` | How many plan sheets render at once. Use 1 on small servers. |
| `INITIAL_PASSWORD` | The starting password for built-in accounts on a brand-new database. |
| `PORT` | The port the app listens on. |

## Signing in

Everyone has their own account (roles: Estimator, Office, Administrator). Usernames are the estimator initials in lower case — **jv, fv, eg, gj, kr, ca** — and every password starts as **`password`**. The first sign-in asks you to choose your own. **kr** is the administrator: Admin → **Users** adds people, resets passwords (back to `password`), changes roles or disables an account. Preferences (mouse buttons, zoom speed) are saved with each account, so they follow you to any computer.

## Pages

| Page | What it's for |
|---|---|
| **Bid Schedule** (home page) | The shared bid schedule: due dates, times, PM, job, agency, resource, engineer's estimate, PCI quote, low bidder, low sub and notes, grouped by day. Click a job description to start or open its quote. *Summary* shows quotes and wins by PM. Administrators can import the bid schedule workbook (`PCI_Estimating_Bid Schedule.xlsx`). |
| **Calendar** | Each user's bid due dates and meetings from the Bid Schedule, plus their own events. There's also a private subscribe link for Outlook or phone calendars. |
| **Job Schedule** | A board of crews, trucks or equipment by day, with drag and drop and double-booking warnings. *Crews & resources* manages crew members, crews, trucks, equipment and material. *Wall calendar* shows a whole month on a big monitor. Open to every account. |
| **Projects** | List of quotes with status (Draft / Submitted / Won / Lost). New, duplicate, delete. |
| **Aerial** | Search a location, pick a detail and draw on imagery or maps. Lines are LF, areas are SF, clicks are EA. Measurements are grouped by bid schedule: **+ Schedule** adds one, right-click a tab to rename / remove it, right-click a measurement or detail to move it to another schedule. |
| **Plans** | Upload PDF, DWG or DXF plans and take off on the sheets with the same tools, items and bid schedules. DWG/DXF drawings are plotted from model space at their real units, so their scale is set automatically; PDF sheets get their scale set per sheet. |
| **Quantities** | Every take-off measurement in a spreadsheet-style table: edit schedule, detail, location, multiplier, quantity and note in place; add typed-in rows (negative to deduct); move rows between bid schedules; per-schedule totals; CSV export. |
| **Quote** | Header, bid schedules (lump sum or itemized), other bid items such as mobilization and traffic control, the addenda acknowledgement (pick 1–10), and the inclusions/exclusions text. Downloads as Excel; prints to PDF. |
| **Jobs** | Work orders built from a quote and its take-off: header, items by schedule, measure / notes, and quantities by location. Download Excel uses the company's work order master; print to PDF. Open to every account. |
| **Project Mgmt** | Runs a won job from setup to closeout: checklist, contacts, documents, RFIs, material submittals, transmittals, change orders and costs. Open to every account. |
| **Quote Log** | Every estimator's log: numbers issued, totals, status, and gaps. Everyone can view all logs; you can edit only your own (administrators can edit all). |
| **Admin** (administrators) | Item catalog (no prices; **Clear catalog** empties it to start over, keeping a backup in `data/backups`). Also company letterhead, default quote text, take-off rules (RPM overage, default adhesive), imagery API keys, company map layers, and user accounts. |

## Map controls

| Action | How |
|---|---|
| Pan | **Middle mouse button** drag, always. Right-drag and left-drag panning are options in **Preferences** |
| Zoom | Mouse wheel = your **zoom speed** (Preferences, default 0.5 level per click) · **Shift + wheel** = a quarter of that |
| Switch item | **Right-click the map** (or press-and-hold, if right-click is set to finish) → search for another detail · right-click a detail in *Project take-off* → **Add to this Measurement** |
| Draw | Left-click points, double-click / Enter to finish, Backspace removes last point |

Lines draw in the detail's line color with a 1 px black outline. Details set to **Skip** draw dashed at their real stripe / gap length (default 12′ / 36′); set color and line style per item in Admin. Each item can also have a 48 × 48 SVG icon (Admin → item → Icon), stored in `data/icons/`.

## Bid Schedule and Calendar

* **Import:** Bid Schedule → **Import Excel** (administrators) reads the bid schedule workbook. It uses any sheet whose header row has DATE, TIME, PM, JOB DESCRIPTION, AGENCY, RESOURCE, TYPE, ENG. ESTIMATE, PCI QUOTE, LOW BIDDER, LOW SUB, LOW SUB QUOTE and NOTES.
  * Weekday divider rows and the legend are skipped.
  * Green rows and descriptions starting with Q&A, PRE BID, JOB WALK or MANDATORY become meetings.
  * Other fill colors are kept as the row color.
  * A year typed with an extra digit (20026) takes the year of the row above.
  * Re-importing updates rows with the same date, time, description and agency, and adds the rest.
* **Starting a quote:** clicking a job description creates the project in the PM's quote log and links it to the row. Office accounts can view and edit the schedule but can't start quotes.
* **Calendar feed:** `/cal/<private token>.ics` lists the user's bids, with a reminder 2 hours before each is due, plus their meetings and events. Outlook desktop and phones on the office network can subscribe to it. Google Calendar and Outlook.com need the app reachable from the internet.

## Jobs (work orders)

Jobs → **New work order**, or **Work order** on a project's Quote page. The work order is filled in from the quote:

* **Lines.** Each take-off detail becomes an item line, using the quote's item numbers and descriptions on itemized schedules. RPMs are listed by type and removals are included; layout is left off.
* **Schedules.** Multiple bid schedules get *SCHEDULE A / B* headings.
* **Other bid items.** Mobilization and traffic control are copied only if you tick *Include other bid items*.
* **PM and super.** The PM is the quote's estimator, and the superintendent defaults from Admin → Company → **Work orders** (FV, JV, KR → JD; everyone else → JZ, as in the master's formula).
* **Your edits.** Everything is editable once the job exists. **Rebuild items** re-reads the quote and take-off and keeps the header, contacts and notes.
* **Breakdown.** *Quantities by location* totals each measured detail by its take-off location and fills the **Quantities** sheet. More than 13 details or 21 locations spill onto extra Quantities sheets.

**Download Excel** writes into the work order master (`server/templates/work-order-master.xlsx`, WORK ORDER MASTER 2026 V2). Admin → Company → Work orders can upload a newer master, as long as it keeps the same cell layout. Jobs with more than 22 lines get extra item rows.

**Office** accounts (Admin → Users → role *Office*) are for staff who aren't estimators. They see Jobs and the Quote Log, can create and edit work orders, and can't change projects or quotes.

## Job Schedule

Set up **Crews & resources** first, then drag jobs from *Not scheduled* onto a crew and day, or use **Schedule work**.

* **Crews & resources.** Crew members (role, phone, crew), crews, trucks, equipment and material. Untick *Active* to retire something that has been scheduled; its history stays.
* **Bookings.** Each has a crew, start date, number of work days, day or night shift, optional start time, trucks, equipment, extra people, material and notes. Weekends are skipped unless *Work weekends* is ticked. A job can have several bookings. *Other* books time without a job, such as a shop day or a truck in for repair.
* **Time off.** Enter it under *Crews & resources*. Crew members who are off are named in the row under each day on the wall calendar, and on any booking they are part of.
* **Moving.** Drag any day of a booking and the whole booking moves with it. Dropping on a weekend turns on *Work weekends*.
* **Double-bookings** are flagged in red, not blocked: a crew or person on two bookings the same day, or a truck or machine with two crews on the same shift. Two bookings on the same shift are fine for a crew or person if each has a different start time.
* **Material.** *Planned* adds up what bookings still need, and *Short* means that is more than you have on hand. Ticking *Material used* on a booking takes its quantities off the on-hand count; unticking puts them back.
* **Work orders.** Scheduling an *Open* job makes it *Scheduled* and fills in the work date, which then follows the first scheduled day unless someone typed a different date. Taking a job off the schedule reverses that. Other statuses are left alone.
* **Wall calendar** (`#/schedule/wall`). The current month on one screen, with job numbers and contractors in small text with two columns of jobs in each day, and a row under each day naming crew members who are off (first name and last initial). Text shrinks further if a busy month needs it. The color is the crew's. It refreshes every minute and rolls over to the next month by itself. The computer driving the monitor has to be signed in (an *Office* account works), and sign-ins last 30 days.

## Project Mgmt (won jobs)

Project Mgmt → **Set up a job** and pick the quote. Won quotes that aren't set up yet are listed at the top of the page. The PM, superintendent, customer, job number and bid amount are filled in from the quote, its work order and the bid schedule.

* **Overview.** Job details, setup checklist, contacts, work orders, and what needs action (unanswered RFIs, submittals that came back, late items).
* **Documents.** Any file up to 100 MB, sorted by category. Files are stored in `data/jobdocs/` and are part of the backup. Plans uploaded for the take-off are listed too.
* **RFIs, submittals, transmittals, change orders.** Numbered per job, with attachments and a letterhead form to print or save as PDF. **Add from take-off** lists the submittals the quote's materials call for. **Create transmittal** on a submittal carries its attachments over, and marking that transmittal Sent marks the submittal Submitted.
* **Costs.** Budget and cost to date by category against the contract value plus approved change orders. Amounts are typed in; they don't come from the quote.

Deleting a job here keeps its quote and work orders. Only the person who set it up or an administrator can delete it.

## Preferences (per user)

Click your initials (top right) or the gear in the take-off rail. Saved with your account:

* **Left mouse button** — *Draw only* (default) or *Draw and pan* (click adds points, click-drag pans).
* **Right mouse button** — *Pan* (right-drag pans, right-click opens the menu) or *Finish measurement* (right-click finishes the line/area; press and hold opens the menu).
* **Zoom speed** — 0.1 to 1 zoom level per wheel click.
* Change password · Sign out.

## PDF plans

Aerial → **Plans** → *Upload PDF plans…* (multi-page sets are fine). The sheet replaces the aerial; the same tools, menus and items work on it, and sheet measurements roll into the same schedules and quote as map measurements.

* **Set scale** on each sheet before measuring: pick the printed scale (engineering 1" = 10'…200', architectural 1/16"…1" = 1'-0", or custom), or **Measure** a known dimension and type its length (e.g. `400`, `12'6"`). Tick *Apply to every sheet* for sets drawn at one scale. Printed scales assume full-size PDFs; for half-size sets, measure.
* Changing a sheet's scale re-calculates everything already drawn on it.
* ‹ › or PgUp / PgDn change sheets; **Map** returns to the aerial. Clicking a plan measurement in the list jumps to its sheet.
* PDFs are stored in `data/plans/` on the server.
* **Fast sheets.** After upload, the server renders every sheet into a tile pyramid: 512 px WebP tiles, about 270 dpi for 36×24 sheets and 540 dpi for 11×17. It does this in background worker threads with MuPDF and sharp, which `npm install` adds. The current sheet and its neighbours go first; *Optimizing n/N* in the sheet bar shows progress. Until a sheet is ready it renders in the browser as before. Once it's ready, panning, zooming and changing sheets work like the aerial imagery: the browser caches the tiles, and the next and previous sheets are pre-loaded. Zooming in past the tile resolution switches to vector rendering for sharp linework. Plans uploaded earlier are prepared the first time they're opened. Tiles live next to the PDF in `data/plans/<project>/<plan>.tiles/`.

## Quote numbers

Admin → Company & quote text → **Quote numbering**: one company log, or a separate log per estimator. New projects always draw from the signed-in estimator's log (administrators can pick any). In per-estimator mode each estimator has a first digit, digit count and next number (PCI: JV 1xxxx, FV 2xxxx, EG 3xxxxx, GJ 4xxxx, KR 5xxxx, CA 6xxxx). Numbers already used by a project are skipped. The estimator's name, email and phone print on the quote; tick **Sig.** only for estimators whose signature image is in `public/img/signature.jpg`.

## Imagery & map data

* **No key needed:** Esri World Imagery, Esri Clarity (high-res), USGS NAIP, Esri streets, OpenStreetMap. Address search uses the Esri World Geocoder, with OpenStreetMap as a fallback.
* **Mapbox Satellite / Satellite Streets / Streets:** add a free Mapbox access token in Admin → Imagery. Sign up at mapbox.com and copy the *Default public token* (`pk.…`). The free allowance is 750,000 satellite tiles and 200,000 street-style tiles a month.
* **Google Satellite / Hybrid / Roadmap:** add a Google Maps Platform key in Admin → Imagery, with the **Map Tiles API** enabled. Google charges per session above its free tier.
* **ArcGIS / county GIS:** use *Add layer* and paste any ArcGIS REST MapServer, ImageServer or FeatureServer URL. WMS and XYZ tile URLs work the same way. A layer can be added to one project or saved for every project.
* **Google Earth:** import `.kml` / `.kmz` files, either as a reference layer to trace or converted directly into measurements. Export the take-off as KML to check it in Google Earth. *Open in Google Earth* in the status bar opens the current view there.

## Automatic quantities

The schedule options add these automatically:

* **RPMs:** LF ÷ the detail's RPM spacing × the overage factor (default 1.10).
* **Layout:** the LF of all striping.
* **Removals:** quantity × removal SF ratio.

Pricing, sliding-scale prices and minimum charges were removed in version 10 (pricing moves to its own module). The first start after updating keeps a copy of the old database in `data/backups/db-before-pricing-removal-….json`.

## Admin lists

**Admin** opens an overview, with a sub-page for each list: item catalog, crew, equipment, material, approved vendors and customer contacts.

* **Import spreadsheet** reads `.xlsx` or CSV. It finds the heading row, matches common headings (change any match in the preview), and shows new, updated and skipped rows before saving. First/last name, year/make/model and street/city/state/ZIP columns are joined.
* **Importing again updates.** Crew match by name (or employee #), equipment by unit #, material and vendors by name, contacts by name and company (or by email when there is no name). Blank cells and rows missing from the file change nothing.
* **Crew sheets with trucks.** A row holding only a truck goes to the person above it, `101 | 102` is two trucks, and a line such as *YARD CREW* sets the group. Units not on the equipment list are added. A truck can be assigned to several people. If the file lists trucks for someone, they replace that person's old ones.
* **Contacts without a name** are told apart by email, so one company can have several addresses.
* **Shared records.** Crew, equipment and material are the Job Schedule's own records. Vendors are suggested on job costs, and contacts can be picked in Project Mgmt.
* A copy of the lists goes to `data/backups/lists-….json` before each import or bulk delete (the last 30 are kept).

Only administrators can change these lists here. Fields and accepted headings are defined in `public/js/lists.js`.

## Updating the catalog from a workbook

Use Admin → Item catalog → **Import workbook** and choose any estimating workbook. It reads the `ITEMS` tab: new codes are added and RPM spacing is updated for codes the app already has. **Import / Export CSV** handles bulk edits in Excel.

## Files

```
server/        Express API, JSON store, Excel quote writer
public/        Browser app (no build step)
  js/estimate.js   quantity logic, shared with the server
data/seed.json     starting catalog + quote text, extracted from the Jurupa Valley workbook
scripts/extract_seed.py   rebuilds seed.json from a workbook (python3 + openpyxl)
```

export async function renderHelp(root) {
  root.innerHTML = `<div class="page"><div class="page-inner prose">
  <div class="breadcrumb"><span>Stripe-O-Matic 9000</span>/<b>Help</b></div>
  <h1 style="font-size:28px;margin:0 0 8px">How Stripe-O-Matic 9000 works</h1>
  <p class="muted">Projects → map take-off → quote. Pricing comes from the Admin item catalog.</p>

  <h2>Bid Schedule (home page)</h2>
  <p>The company's shared list of bid due dates, meetings and results, grouped by day like the estimating workbook. Click any cell to edit it; the pencil edits the whole row. Filter by PM (or <b>Mine</b>), search, or show only <b>Upcoming</b>, <b>Past</b> or <b>Results needed</b> (bids PCI quoted with no low bidder entered yet). <b>Summary</b> gives quotes and wins by PM, like the workbook's Summary tab.</p>
  <p><b>Click a job description</b> to start its quote: the agency, project name, bid date and PM fill in, and the quote number comes from the PM's log. After that the row shows the quote # and clicking it opens the quote; the quote's total shows in PCI QUOTE until a number is typed there. Estimators start quotes for their own bids; administrators for anyone. Administrators can <b>Import Excel</b> to bring in or refresh rows from the bid schedule workbook.</p>
  <h2>Calendar</h2>
  <p>Shows your bid due dates and meetings straight from the Bid Schedule, plus your own events (double-click a day, or <b>Add event</b>). Switch to Everyone or another PM from the menu. <b>Add to Outlook / Google</b> gives a private link to subscribe to from your own calendar app.</p>

  <h2>Job Schedule</h2>
  <p>Add crew members, crews, trucks, equipment and material under <b>Crews &amp; resources</b>. Drag a job from <b>Not scheduled</b> onto a crew and day, then click it to set work days, shift, start time, trucks, equipment and material. Drag a booking to move it. A red outline means a crew, person, truck or machine is double-booked. Scheduling an Open job marks it Scheduled and fills in its work date. <b>Wall calendar</b> puts the whole month on a big monitor, showing job numbers and contractors, with a row under each day for crew members who are off. Enter days off under Crews &amp; resources, <b>Time off</b>.</p>

  <h2>1. Start a project</h2>
  <p>Projects → <b>New project</b>. Enter the agency, project name and bid date. Pick the estimator — with per-estimator logs (Admin → Company → Quote numbering) the quote # comes from that estimator's own sequence (KR = 5xxxx, EG = 3xxxxx, …). Type a number to override it.</p>

  <h2>Accounts</h2>
  <p>Sign in with your initials (e.g. <code>kr</code>). Passwords start as <code>password</code>; you'll be asked to change it. Your mouse and zoom preferences are saved with your account. <b>Quote Log</b> shows everyone's quote numbers; you can edit only your own log.</p>

  <h2>2. Find the site (Aerial) or open the plans (Plans)</h2>
  <p>Every project has two take-off views that share the same items, bid schedules and quantities: <b>Aerial</b> (aerial imagery and maps) and <b>Plans</b> (plan sheets). Switch with the <b>Aerial / Plans</b> buttons in the take-off header or the green project bar.</p>
  <p><b>Plans</b> takes PDF, DWG and DXF files (<b>Upload</b> on the left rail, or File → Upload plans). PDF sheets are prepared as image tiles in the background (<i>Optimizing 3/12</i>) and need their scale set once per sheet (printed scale, or <b>Measure</b> a known dimension). DWG and DXF drawings are plotted from model space at their real units, so their scale is set automatically and measurements come out in true feet; if a drawing has no units set, feet are assumed and you should check a known distance. 3D solids, regions, tables and a few other CAD objects aren't drawn; the upload message lists anything skipped. File → <b>Download this plan's original file</b> gets the DWG/DXF/PDF back. ‹ › / <kbd>PgUp</kbd> <kbd>PgDn</kbd> change sheets.</p>
  <p><b>Managing plans</b>: in the <b>Plans</b> menu each plan has <b>+</b> (add pages) and a trash can (remove the whole plan, with every measurement on it). Hover a sheet and click <b>×</b> to remove just that sheet. The same commands are on the sheet bar and under <b>File</b>. <b>Add pages</b> appends every page of a PDF, DWG or DXF (addenda, revised sheets) to the end of the plan; existing sheets, scales and measurements don't change. A removed sheet disappears from the sheet list and its measurements and markups are deleted; <b>Restore removed sheets</b> in the Plans menu brings the sheet back (empty).</p>
  <p>In Aerial, search an address, intersection, city or <code>lat, lng</code> (<kbd>Ctrl K</kbd>). Switch imagery from the top-right menu: Esri World Imagery, Esri Clarity (sharper in most of SoCal), USGS, Google (needs an API key), or any ArcGIS / WMS / XYZ service you add. <b>Open in Google Earth</b> in the status bar opens the same view in Google Earth for 3D / historical imagery.</p>

  <h2>3. Take off</h2>
  <ul>
    <li>Pick a detail in <b>Striping &amp; marking detail</b> (the blue box, or press <kbd>/</kbd>). The drawing tool switches automatically: polyline for LF, area for SF, count for EA.</li>
    <li><b>Right-click the map</b> to search for a different detail without leaving the map. Right-click a detail in <b>Project take-off</b> → <b>Add to this Measurement</b> to measure more of it. If you're mid-line and the new detail draws the same way, your points are kept.</li>
    <li>Pan with the <b>middle mouse button</b> (press the wheel and drag). Scroll to zoom (speed is in Preferences); hold <kbd>Shift</kbd> while scrolling for fine steps.</li>
    <li><b>Preferences</b> (click your initials, top right): right button = <i>Pan</i> (right-drag pans; right-click finishes a measurement in progress, otherwise opens the menu) or <i>Finish measurement</i> (right-click finishes; press and hold for the menu). Left button = <i>Draw only</i> or <i>Draw and pan</i>.</li>
    <li>Click to add points; <b>right-click</b>, double-click or <kbd>Enter</kbd> to finish (right-click also ends placing counts), <kbd>Backspace</kbd> removes the last point, hold <kbd>Shift</kbd> to lock to 45° angles, <kbd>Esc</kbd> cancels. Points snap to nearby vertices.</li>
    <li>Location fills in from the street under the first point; type one to override. <b>Multiplier</b> counts a line more than once (e.g. 2 for both sides).</li>
    <li>Click a measurement to edit it: drag vertices, click a midpoint to add one, right-click a vertex to delete it, change its detail or schedule, or override the quantity. <kbd>Delete</kbd> removes it; <kbd>Ctrl Z</kbd> undoes.</li>
    <li>Lines are drawn in each detail's color with a black outline; skip details are dashed at their real stripe/gap length. Set color, solid/skip and an SVG icon per item in Admin.</li>
    <li><b>Add item</b> enters a quantity from plans without drawing.</li>
    <li>Tools: <kbd>V</kbd> select, <kbd>L</kbd> line, <kbd>A</kbd> area, <kbd>C</kbd> count, <kbd>M</kbd> ruler (not saved), <kbd>K</kbd> markup.</li>
    <li><b>Item hotkeys</b>: right-click a detail in the item list (or a measurement on the map) → <b>Assign hotkey…</b>, or highlight a detail in the search and press <kbd>Shift Enter</kbd>. Use a number, a letter, <kbd>F1</kbd>–<kbd>F12</kbd>, or any of those with <kbd>Shift</kbd> (bare V, L, A, C, M, K stay tool keys). Pressing the hotkey picks the item and starts drawing it — mid-line, a hotkey for an item that draws the same way keeps your points. Hotkeys belong to your login, work in Aerial and Plans, and are listed (and removable) in Preferences.</li>
  </ul>

  <h2>Bid schedules in the take-off</h2>
  <p><b>+ Schedule</b> (next to the BS tabs) adds a bid schedule or add alternate; it gets the next letter automatically. Click a tab to work in that schedule — new measurements go into it. Right-click a tab to rename it, make it an alternate (not in the total) or remove it (its measurements move to another schedule or are deleted). Right-click a measurement on the map to <i>Move to bid schedule</i>, or right-click a detail in the item list to move all of that detail at once.</p>
  <h2>Quote log ⇄ Excel</h2>
  <p>On <b>Quote Log</b>, <b>Upload Excel log</b> reads your quote log workbook (Quote Number, Estimator, Job-Customer Name, Date, Amount, Low Bidder, Listed Striping Company, Sub Bid Amount, Notes) into your log. Upload the file again any time to sync: the latest upload replaces the previous one, and the toast tells you how many rows were new, changed or removed. Numbers used in the spreadsheet are never handed out to new projects, and your next quote # moves past them. Rows only in the spreadsheet show an <b>EXCEL</b> tag; numbers that are Stripe-O-Matic projects show the project's total and link to its quote. <b>Download Excel</b> writes the merged log back out in the same layout, so you can keep working in the spreadsheet.</p>
  <h2>Markup (notes only)</h2>
  <p>Press <b>K</b> or click the pen at the bottom of the tool rail to mark up the open plan sheet (or the map). Pen, highlighter, line, arrow, rectangle, ellipse, revision cloud and text, in seven colors and three weights. Markups are never counted, measured or priced. <b>Select</b> lets you click a markup to move it, recolor it, delete it (Del) or double-click text to edit it; Ctrl+Z undoes. The eye button shows or hides markups; <b>Clear</b> removes every markup on the current sheet. Each sheet keeps its own markups.</p>
  <h2>Current project</h2>
  <p>The green bar under the menu shows the project you're working on, on every page, with quick links to its Aerial, Plans, Quantities and Quote. Opening any project makes it current; <b>Switch</b> jumps to the project search and ✕ clears it.</p>
  <h2>Quantities table</h2>
  <p><b>Quantities</b> (top menu, or the button in the take-off header) lists every measurement in a spreadsheet-style table. Change the schedule, detail, location, multiplier, quantity override or note in place; Enter and ↑/↓ move between rows. <b>Add row</b> types in a quantity that isn't drawn (from the plans' summary of quantities, say); enter a negative number to deduct. Tick rows to move them to another schedule or delete them. The tables below show each schedule's total quantities, including automatic RPMs, layout and removals. <b>Export CSV</b> downloads the table.</p>
  <h2>4. Automatic quantities</h2>
  <ul>
    <li><b>RPMs</b>: each detail with an RPM spacing and type adds markers = LF ÷ spacing × overage (Admin → Company, default 1.10), as bitumen or epoxy per schedule.</li>
    <li><b>Layout</b>: total LF of striping and LF markings.</li>
    <li><b>Removals</b> (off by default): striping LF × removal SF ratio, and markings × SF each.</li>
  </ul>

  <h2>5. Import &amp; export</h2>
  <p>Import Google Earth <code>.kml</code>/<code>.kmz</code>, <code>.geojson</code> or a lat/lon <code>.csv</code>, either as a reference layer to trace over or converted straight into measurements. Placemarks named with an item code (e.g. <code>D.22 T 6</code>) become that item. Export KML to review the take-off in Google Earth.</p>

  <h2>6. Quote</h2>
  <p>Quotes list items and quantities only — pricing is handled in a separate module. Each bid schedule prints as a lump-sum line followed by the quantities it covers, or itemized. Add mobilization and traffic control as other bid items, and edit the inclusions, exclusions and conditions for that quote. <b>Addenda note</b> is a list: pick how many addenda were issued (1–10) and the standard sentence prints with the general conditions. <b>Download Excel</b> produces the Quote tab with a <code>BS</code> detail tab per schedule; <b>Print / PDF</b> prints the preview.</p>

  <h2>7. Jobs — work orders</h2>
  <p><b>Jobs → New work order</b>, or <b>Work order</b> on a project's Quote page. Pick the quote and the work order is filled in from it: each take-off detail becomes an item line (with its quote item no. on itemized schedules), RPMs are listed by type, removals are included, and each bid schedule gets a <i>SCHEDULE A / B</i> heading. Layout is left off. Tick <i>Include other bid items</i> to also copy mobilization and traffic control.</p>
  <ul>
    <li>Fill in the Job No., date, super, time, location, map page, customer and contacts. The PM is the quote's estimator and the super defaults from Admin → Company → Work orders.</li>
    <li>Edit, add, delete or reorder any line; the item list belongs to the job from here on. <b>Rebuild items</b> replaces the lines with the current quote and take-off, keeping the header, contacts and notes.</li>
    <li><b>Quantities by location</b> totals the take-off by each measurement's location and prints as the Quantities breakdown page.</li>
    <li><b>Download Excel</b> fills the company's work order master (Work Order, DAR, Labor | Equipment, Quantities). <b>Print / PDF</b> prints the work order and the breakdown.</li>
    <li>Jobs are open to every account. <b>Office</b> accounts see only Jobs and the Quote Log.</li>
  </ul>

  <h2>8. Project Mgmt — running a won job</h2>
  <p>Mark the quote <b>Won</b>, then <b>Project Mgmt → Set up</b>. Each job has a setup checklist, contacts, documents, RFIs, submittals, transmittals, change orders and costs, and the list page shows what needs action. RFIs, submittals, transmittals and change orders print on the company letterhead.</p>

  <h2>Admin lists</h2>
  <p><b>Admin</b> opens an overview of the company lists: item catalog, crew, equipment, material, approved vendors and customer contacts. <b>Import spreadsheet</b> takes an Excel (.xlsx) or CSV file, matches its headings, and shows which rows are new, updated or skipped before anything is saved. Importing the same list again updates it: people, material and vendors match by name, equipment by unit number, and contacts by name and company (or by email when there is no name). Blank cells never erase anything. Crew, equipment and material are the same records the Job Schedule uses. Approved vendors are suggested on job costs, and customer contacts can be picked when you add a contact to a job.</p>
  <h2>Item catalog</h2>
  <p>Admin → Item catalog holds the details estimators measure (no prices). <b>Clear catalog</b> deletes every item so you can start over — type CLEAR to confirm. A copy of the old catalog is saved in the server's <code>data/backups</code> folder, and take-offs keep their measurements; details that are no longer in the catalog show as <i>not in catalog</i> until an item with the same code is added back.</p>
  </div></div>`;
}

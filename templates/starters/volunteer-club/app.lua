local lapis = require("lapis")
local aloha = require("aloha")

local db = aloha.db
local auth = aloha.auth
local mail = aloha.mail
local util = aloha.util

local app = lapis.Application()
app:enable("etlua")
app.layout = "layout"

local SITE_NAME = os.getenv("ALOHA_SITE_NAME") or "Club Volunteer Plan"
local CATEGORIES = { "Setup", "Hospitality", "Kitchen", "Logistics" }

db.setup()
aloha.errors.install(app)
auth.ensure_schema()
auth.install(app, {
  site_name = SITE_NAME,
  after_login_path = "/",
})
auth.mount_routes(app, {
  site_name = SITE_NAME,
  after_login_path = "/",
})

local schema_ready = false
local schema_pending = false

local function run_schema()
  if db.is_postgres() then
    db.query([[
      CREATE TABLE IF NOT EXISTS shifts (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Setup',
        shift_date TEXT NOT NULL,
        time_slot TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        capacity INTEGER NOT NULL DEFAULT 4,
        created_at TEXT NOT NULL
      )
    ]])
    db.query([[
      CREATE TABLE IF NOT EXISTS signups (
        id SERIAL PRIMARY KEY,
        shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
        volunteer_name TEXT NOT NULL,
        volunteer_email TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )
    ]])
  else
    db.query([[
      CREATE TABLE IF NOT EXISTS shifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Setup',
        shift_date TEXT NOT NULL,
        time_slot TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        capacity INTEGER NOT NULL DEFAULT 4,
        created_at TEXT NOT NULL
      )
    ]])
    db.query([[
      CREATE TABLE IF NOT EXISTS signups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
        volunteer_name TEXT NOT NULL,
        volunteer_email TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )
    ]])
  end

  db.query("CREATE INDEX IF NOT EXISTS idx_shifts_category ON shifts(category)")
  db.query("CREATE INDEX IF NOT EXISTS idx_signups_shift_id ON signups(shift_id)")

  local count = tonumber(db.scalar("SELECT COUNT(*) FROM shifts")) or 0
  if count == 0 then
    local now = util.utc_now_iso()
    local s1 = db.insert("shifts", {
      title = "Morning Setup & Tables",
      category = "Setup",
      shift_date = "2026-06-20",
      time_slot = "08:00 - 10:30",
      location = "Main Lawn",
      capacity = 4,
      created_at = now,
    }, "id")
    db.insert("shifts", {
      title = "Welcome & Check-In Desk",
      category = "Hospitality",
      shift_date = "2026-06-20",
      time_slot = "10:00 - 13:00",
      location = "Club Entrance",
      capacity = 3,
      created_at = now,
    })
    db.insert("shifts", {
      title = "Grill & Refreshments Stand",
      category = "Kitchen",
      shift_date = "2026-06-20",
      time_slot = "12:00 - 15:30",
      location = "Pavilion Kitchen",
      capacity = 5,
      created_at = now,
    })
    db.insert("shifts", {
      title = "Evening Cleanup & Packdown",
      category = "Logistics",
      shift_date = "2026-06-20",
      time_slot = "17:00 - 19:00",
      location = "Main Lawn",
      capacity = 4,
      created_at = now,
    })
    local first_id = s1 and s1[1] and s1[1].id
    if first_id then
      db.insert("signups", {
        shift_id = first_id,
        volunteer_name = "Maya Lin",
        volunteer_email = "maya@example.org",
        notes = "Bringing extra canopy clips",
        created_at = now,
      })
    end
  end

  schema_ready = true
  schema_pending = false
end

local function ensure_schema()
  if schema_ready then
    return
  end
  if ngx and ngx.get_phase and ngx.get_phase() == "init" and db.is_postgres() then
    schema_pending = true
    return
  end
  run_schema()
end

ensure_schema()

app:before_filter(function(self)
  if schema_pending and not (ngx and ngx.get_phase and ngx.get_phase() == "init") then
    run_schema()
  end
  self.site_name = SITE_NAME
  self.categories = CATEGORIES
  self.current_path = (self.req and self.req.parsed_url and self.req.parsed_url.path) or "/"
end)

local function is_valid_category(cat)
  for _, c in ipairs(CATEGORIES) do
    if c == cat then
      return true
    end
  end
  return false
end

local function load_board(self, category, q)
  local active_cat = is_valid_category(category) and category or "All"
  local search = util.trim(q)
  local pattern = "%" .. search .. "%"

  local shifts
  if active_cat ~= "All" and search ~= "" then
    shifts = db.query([[
      SELECT id, title, category, shift_date, time_slot, location, capacity, created_at
      FROM shifts
      WHERE category = ? AND (LOWER(title) LIKE LOWER(?) OR LOWER(location) LIKE LOWER(?))
      ORDER BY shift_date ASC, time_slot ASC, id ASC
    ]], active_cat, pattern, pattern)
  elseif active_cat ~= "All" then
    shifts = db.query([[
      SELECT id, title, category, shift_date, time_slot, location, capacity, created_at
      FROM shifts
      WHERE category = ?
      ORDER BY shift_date ASC, time_slot ASC, id ASC
    ]], active_cat)
  elseif search ~= "" then
    shifts = db.query([[
      SELECT id, title, category, shift_date, time_slot, location, capacity, created_at
      FROM shifts
      WHERE LOWER(title) LIKE LOWER(?) OR LOWER(location) LIKE LOWER(?)
      ORDER BY shift_date ASC, time_slot ASC, id ASC
    ]], pattern, pattern)
  else
    shifts = db.query([[
      SELECT id, title, category, shift_date, time_slot, location, capacity, created_at
      FROM shifts
      ORDER BY shift_date ASC, time_slot ASC, id ASC
    ]])
  end

  local all_signups = db.query([[
    SELECT id, shift_id, volunteer_name, volunteer_email, notes, created_at
    FROM signups
    ORDER BY id ASC
  ]])

  local signups_by_shift = {}
  for _, s in ipairs(all_signups or {}) do
    local sid = tonumber(s.shift_id)
    signups_by_shift[sid] = signups_by_shift[sid] or {}
    table.insert(signups_by_shift[sid], s)
  end

  for _, sh in ipairs(shifts or {}) do
    local list = signups_by_shift[tonumber(sh.id)] or {}
    sh.signups = list
    sh.taken = #list
    sh.open_slots = math.max(0, (tonumber(sh.capacity) or 0) - sh.taken)
  end

  local total_shifts = tonumber(db.scalar("SELECT COUNT(*) FROM shifts")) or 0
  local total_cap = tonumber(db.scalar("SELECT COALESCE(SUM(capacity), 0) FROM shifts")) or 0
  local total_signups = tonumber(db.scalar("SELECT COUNT(*) FROM signups")) or 0

  self.page_title = "Volunteer Shifts"
  self.active_category = active_cat
  self.q = search
  self.shifts = shifts or {}
  self.stats = {
    shifts = total_shifts,
    capacity = total_cap,
    signups = total_signups,
    open_slots = math.max(0, total_cap - total_signups),
  }
end

local function csv_cell(val)
  local s = tostring(val or "")
  if s:match("^[=+%-%@\t\r]") then
    s = "'" .. s
  end
  s = s:gsub('"', '""')
  return '"' .. s .. '"'
end

app:get("/", function(self)
  load_board(self, util.trim(self.params.category), self.params.q)
  if self.params.joined == "1" then
    self.alert_kind = "success"
    self.alert_msg = "You are signed up! A confirmation email has been queued if mail is enabled."
  elseif self.params.added == "1" then
    self.alert_kind = "success"
    self.alert_msg = "New volunteer shift created."
  end

  if util.is_htmx(self) then
    return { layout = false, render = "index" }
  end
  return { render = "index" }
end)

app:post("/shifts", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  local title = util.trim(self.params.title)
  local category = util.trim(self.params.category)
  local shift_date = util.trim(self.params.shift_date)
  local time_slot = util.trim(self.params.time_slot)
  local location = util.trim(self.params.location)
  local capacity = math.floor(tonumber(self.params.capacity) or 0)

  if not is_valid_category(category) then
    category = "Setup"
  end

  if title == "" or shift_date == "" or time_slot == "" or capacity < 1 or capacity > 500 then
    load_board(self, util.trim(self.params.filter_category), self.params.q)
    self.alert_kind = "danger"
    self.alert_msg = "Please fill in title, date, time slot, and a valid capacity (1-500)."
    if util.is_htmx(self) then
      return { layout = false, render = "index" }
    end
    return { status = 422, render = "index" }
  end

  db.insert("shifts", {
    title = title,
    category = category,
    shift_date = shift_date,
    time_slot = time_slot,
    location = location,
    capacity = capacity,
    created_at = util.utc_now_iso(),
  })

  if util.is_htmx(self) then
    load_board(self, util.trim(self.params.filter_category), self.params.q)
    self.alert_kind = "success"
    self.alert_msg = "Shift '" .. title .. "' added."
    return { layout = false, render = "index" }
  end

  return { redirect_to = "/?added=1", status = 302 }
end)

app:post("/shifts/:id/signup", function(self)
  local filter_cat = util.trim(self.params.filter_category)
  local filter_q = self.params.q
  local allowed = auth.check_rate_limit("volunteer_signup:" .. util.client_ip(self), 10, 300)
  if not allowed then
    if util.accepts_json(self) then
      return { status = 429, layout = false, json = { error = "Too many signup attempts", status = 429 } }
    end
    load_board(self, filter_cat, filter_q)
    self.alert_kind = "warning"
    self.alert_msg = "Too many signup attempts. Please wait a few minutes and try again."
    if util.is_htmx(self) then
      return { status = 429, layout = false, render = "index" }
    end
    return { status = 429, render = "index" }
  end

  local shift_id = tonumber(self.params.id)
  local name = util.trim(self.params.volunteer_name)
  local email = util.trim(self.params.volunteer_email):lower()
  local notes = util.trim(self.params.notes)

  if not shift_id or name == "" or not email:match("^[^%s@]+@[^%s@]+%.[^%s@]+$") then
    load_board(self, filter_cat, filter_q)
    self.alert_kind = "danger"
    self.alert_msg = "Please enter your name and a valid email address."
    if util.is_htmx(self) then
      return { layout = false, render = "index" }
    end
    return { status = 422, render = "index" }
  end

  local shift, signup_err = db.transaction(function()
    local s = db.select_one(
      "SELECT id, title, category, shift_date, time_slot, location, capacity FROM shifts WHERE id = ?",
      shift_id
    )
    if not s then
      return nil, "This shift no longer exists."
    end
    local existing = db.select_one(
      "SELECT id FROM signups WHERE shift_id = ? AND volunteer_email = ?",
      shift_id,
      email
    )
    if existing then
      return nil, "This email is already signed up for '" .. s.title .. "'."
    end
    local taken = tonumber(db.scalar("SELECT COUNT(*) FROM signups WHERE shift_id = ?", shift_id)) or 0
    if taken >= (tonumber(s.capacity) or 0) then
      return nil, "Sorry, '" .. s.title .. "' is already full."
    end
    db.insert("signups", {
      shift_id = shift_id,
      volunteer_name = name,
      volunteer_email = email,
      notes = notes,
      created_at = util.utc_now_iso(),
    })
    return s
  end)

  if not shift then
    load_board(self, filter_cat, filter_q)
    self.alert_kind = "warning"
    self.alert_msg = signup_err or "Could not complete signup."
    if util.is_htmx(self) then
      return { layout = false, render = "index" }
    end
    return { status = 409, render = "index" }
  end

  pcall(mail.send, {
    to = email,
    subject = "Volunteer Shift Confirmed: " .. shift.title,
    text = string.format(
      "Hi %s,\n\nThanks for signing up for %s!\nDate: %s\nTime: %s\nLocation: %s\n\nSee you there!",
      name,
      shift.title,
      shift.shift_date,
      shift.time_slot,
      shift.location ~= "" and shift.location or "TBD"
    ),
    html = "<p>Hi <strong>" .. util.escape_html(name) .. "</strong>,</p>"
      .. "<p>Thanks for volunteering for <strong>" .. util.escape_html(shift.title) .. "</strong>!</p>"
      .. "<ul><li><strong>Date:</strong> " .. util.escape_html(shift.shift_date) .. "</li>"
      .. "<li><strong>Time:</strong> " .. util.escape_html(shift.time_slot) .. "</li>"
      .. "<li><strong>Location:</strong> " .. util.escape_html(shift.location ~= "" and shift.location or "TBD") .. "</li></ul>",
  })

  if util.is_htmx(self) then
    load_board(self, filter_cat, filter_q)
    self.alert_kind = "success"
    self.alert_msg = "Signed up " .. name .. " for " .. shift.title .. "."
    return { layout = false, render = "index" }
  end

  return { redirect_to = "/?joined=1", status = 302 }
end)

app:post("/signups/:id/cancel", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  local signup_id = tonumber(self.params.id)
  if signup_id then
    db.delete("signups", { id = signup_id })
  end
  if util.is_htmx(self) then
    load_board(self, util.trim(self.params.filter_category), self.params.q)
    self.alert_kind = "info"
    self.alert_msg = "Volunteer registration removed."
    return { layout = false, render = "index" }
  end
  return { redirect_to = "/", status = 302 }
end)

app:get("/export.csv", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  local rows = db.query([[
    SELECT
      sh.id AS shift_id,
      sh.title AS shift_title,
      sh.category AS category,
      sh.shift_date AS shift_date,
      sh.time_slot AS time_slot,
      sh.location AS location,
      sh.capacity AS capacity,
      sg.volunteer_name AS volunteer_name,
      sg.volunteer_email AS volunteer_email,
      sg.notes AS notes
    FROM shifts sh
    LEFT JOIN signups sg ON sg.shift_id = sh.id
    ORDER BY sh.shift_date ASC, sh.time_slot ASC, sh.id ASC, sg.id ASC
  ]])

  local lines = {
    "Shift ID,Shift Title,Category,Date,Time Slot,Location,Capacity,Volunteer Name,Volunteer Email,Notes",
  }
  for _, r in ipairs(rows or {}) do
    lines[#lines + 1] = table.concat({
      csv_cell(r.shift_id),
      csv_cell(r.shift_title),
      csv_cell(r.category),
      csv_cell(r.shift_date),
      csv_cell(r.time_slot),
      csv_cell(r.location),
      csv_cell(r.capacity),
      csv_cell(r.volunteer_name or ""),
      csv_cell(r.volunteer_email or ""),
      csv_cell(r.notes or ""),
    }, ",")
  end

  return {
    status = 200,
    layout = false,
    content_type = "text/csv; charset=utf-8",
    headers = {
      ["Content-Disposition"] = 'attachment; filename="volunteer-shifts.csv"',
    },
    table.concat(lines, "\n") .. "\n",
  }
end)

app:get("/health", function(self)
  local ok = db.scalar("SELECT 1")
  return {
    json = {
      ok = tonumber(ok) == 1,
      dialect = db.dialect(),
    },
  }
end)

return app

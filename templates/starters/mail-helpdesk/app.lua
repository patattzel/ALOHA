local lapis = require("lapis")
local app_helpers = require("lapis.application")
local aloha = require("aloha")

local json_params = app_helpers.json_params
local db = aloha.db
local auth = aloha.auth
local mail = aloha.mail
local cron = aloha.cron
local util = aloha.util

local app = lapis.Application()
app:enable("etlua")
app.layout = "layout"

local SITE_NAME = os.getenv("ALOHA_SITE_NAME") or "ALOHA Helpdesk"

db.setup()
aloha.errors.install(app)
auth.ensure_schema()
auth.install(app, {
  site_name = SITE_NAME,
  after_login_path = "/tickets",
})
auth.mount_routes(app, {
  site_name = SITE_NAME,
  after_login_path = "/tickets",
})

local schema_ready = false
local schema_pending = false

local function run_schema()
  if db.is_postgres() then
    db.query([[
      CREATE TABLE IF NOT EXISTS tickets (
        id SERIAL PRIMARY KEY,
        subject TEXT NOT NULL,
        requester_email TEXT NOT NULL,
        requester_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        priority TEXT NOT NULL DEFAULT 'normal',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    ]])
    db.query([[
      CREATE TABLE IF NOT EXISTS ticket_messages (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        sender_type TEXT NOT NULL DEFAULT 'inbound',
        sender_email TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    ]])
  else
    db.query([[
      CREATE TABLE IF NOT EXISTS tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL,
        requester_email TEXT NOT NULL,
        requester_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        priority TEXT NOT NULL DEFAULT 'normal',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    ]])
    db.query([[
      CREATE TABLE IF NOT EXISTS ticket_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        sender_type TEXT NOT NULL DEFAULT 'inbound',
        sender_email TEXT NOT NULL DEFAULT '',
        sender_name TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    ]])
  end

  db.query("CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status)")
  db.query("CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket_id ON ticket_messages(ticket_id)")

  local count = tonumber(db.scalar("SELECT COUNT(*) FROM tickets")) or 0
  if count == 0 then
    local now = util.utc_now_iso()
    local res = db.insert("tickets", {
      subject = "Welcome to your email-powered Helpdesk",
      requester_email = "support@example.org",
      requester_name = "ALOHA Onboarding",
      status = "open",
      priority = "normal",
      created_at = now,
      updated_at = now,
    }, "id")
    local tid = res and res[1] and res[1].id
    if tid then
      db.insert("ticket_messages", {
        ticket_id = tid,
        sender_type = "inbound",
        sender_email = "support@example.org",
        sender_name = "ALOHA Onboarding",
        body = "Incoming emails sent to your Cloudron inbox arrive at /_hooks/mail and appear here automatically. Replies you send go straight back via aloha.mail.send.",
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
  self.current_path = (self.req and self.req.parsed_url and self.req.parsed_url.path) or "/"
end)

local function parse_email_sender(raw)
  local s = util.trim(raw)
  local name, addr = s:match("^(.-)%s*<([^>]+)>%s*$")
  if addr then
    name = util.trim(name):gsub('^"', ""):gsub('"$', "")
    return util.trim(addr):lower(), name ~= "" and name or addr
  end
  return s:lower(), s:match("^([^@]+)") or s
end

local function load_inbox(self, status_filter, q, selected_id)
  local status = (status_filter == "open" or status_filter == "pending" or status_filter == "resolved") and status_filter or "all"
  local search = util.trim(q)
  local pattern = "%" .. search .. "%"

  local tickets
  if status ~= "all" and search ~= "" then
    tickets = db.query([[
      SELECT id, subject, requester_email, requester_name, status, priority, created_at, updated_at
      FROM tickets
      WHERE status = ? AND (LOWER(subject) LIKE LOWER(?) OR LOWER(requester_email) LIKE LOWER(?) OR LOWER(requester_name) LIKE LOWER(?))
      ORDER BY updated_at DESC, id DESC
    ]], status, pattern, pattern, pattern)
  elseif status ~= "all" then
    tickets = db.query([[
      SELECT id, subject, requester_email, requester_name, status, priority, created_at, updated_at
      FROM tickets
      WHERE status = ?
      ORDER BY updated_at DESC, id DESC
    ]], status)
  elseif search ~= "" then
    tickets = db.query([[
      SELECT id, subject, requester_email, requester_name, status, priority, created_at, updated_at
      FROM tickets
      WHERE LOWER(subject) LIKE LOWER(?) OR LOWER(requester_email) LIKE LOWER(?) OR LOWER(requester_name) LIKE LOWER(?)
      ORDER BY updated_at DESC, id DESC
    ]], pattern, pattern, pattern)
  else
    tickets = db.query([[
      SELECT id, subject, requester_email, requester_name, status, priority, created_at, updated_at
      FROM tickets
      ORDER BY updated_at DESC, id DESC
    ]])
  end

  local active_ticket = nil
  local wanted_id = tonumber(selected_id)
  if wanted_id then
    for _, t in ipairs(tickets or {}) do
      if tonumber(t.id) == wanted_id then
        active_ticket = t
        break
      end
    end
    if not active_ticket then
      active_ticket = db.select_one(
        "SELECT id, subject, requester_email, requester_name, status, priority, created_at, updated_at FROM tickets WHERE id = ?",
        wanted_id
      )
    end
  end
  if not active_ticket and tickets and #tickets > 0 then
    active_ticket = tickets[1]
  end

  local messages = {}
  if active_ticket then
    messages = db.query([[
      SELECT id, ticket_id, sender_type, sender_email, sender_name, body, created_at
      FROM ticket_messages
      WHERE ticket_id = ?
      ORDER BY id ASC
    ]], active_ticket.id)
  end

  self.page_title = "Ticket Inbox"
  self.status_filter = status
  self.q = search
  self.tickets = tickets or {}
  self.active_ticket = active_ticket
  self.messages = messages or {}
  self.counts = {
    all = tonumber(db.scalar("SELECT COUNT(*) FROM tickets")) or 0,
    open = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'open'")) or 0,
    pending = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'pending'")) or 0,
    resolved = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'resolved'")) or 0,
  }
end

app:get("/", function(self)
  self.page_title = "Support"
  self.open_count = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'open'")) or 0
  if self.params.submitted == "1" then
    self.alert_kind = "success"
    self.alert_msg = "Your support request has been received. Reference #" .. tostring(tonumber(self.params.tid) or 1) .. "."
  end
  return { render = "index" }
end)

app:post("/submit", function(self)
  local requester_name = util.trim(self.params.name)
  local requester_email = util.trim(self.params.email):lower()
  local subject = util.trim(self.params.subject)
  local body = util.trim(self.params.body)

  if requester_name == "" or not requester_email:match("^[^%s@]+@[^%s@]+%.[^%s@]+$") or subject == "" or body == "" then
    self.page_title = "Support"
    self.open_count = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'open'")) or 0
    self.alert_kind = "danger"
    self.alert_msg = "Please complete your name, email address, subject, and message."
    self.form_name = requester_name
    self.form_email = requester_email
    self.form_subject = subject
    self.form_body = body
    return { status = 422, render = "index" }
  end

  local now = util.utc_now_iso()
  local ticket_id = db.transaction(function()
    local res = db.insert("tickets", {
      subject = subject,
      requester_email = requester_email,
      requester_name = requester_name,
      status = "open",
      priority = "normal",
      created_at = now,
      updated_at = now,
    }, "id")
    local tid = res and res[1] and res[1].id
    db.insert("ticket_messages", {
      ticket_id = tid,
      sender_type = "inbound",
      sender_email = requester_email,
      sender_name = requester_name,
      body = body,
      created_at = now,
    })
    return tid
  end)

  pcall(mail.send, {
    to = requester_email,
    subject = "[#" .. tostring(ticket_id) .. "] Received: " .. subject,
    text = "Hi " .. requester_name .. ",\n\nWe received your support request (#" .. tostring(ticket_id) .. "). Our team will reply by email soon.\n\nYour message:\n" .. body,
    html = "<p>Hi <strong>" .. util.escape_html(requester_name) .. "</strong>,</p><p>We received your support request <strong>[#" .. tostring(ticket_id) .. "]</strong> and will reply soon.</p>",
  })

  return { redirect_to = "/?submitted=1&tid=" .. tostring(ticket_id), status = 302 }
end)

app:get("/tickets", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  load_inbox(self, util.trim(self.params.status):lower(), self.params.q, self.params.id)
  if util.is_htmx(self) then
    return { layout = false, render = "tickets" }
  end
  return { render = "tickets" }
end)

app:post("/tickets/:id/reply", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  local ticket_id = tonumber(self.params.id)
  if not ticket_id then
    return app.handle_404(self)
  end

  local ticket = db.select_one(
    "SELECT id, subject, requester_email, requester_name, status FROM tickets WHERE id = ?",
    ticket_id
  )
  if not ticket then
    return app.handle_404(self)
  end

  local body = util.trim(self.params.body)
  local kind = (self.params.kind == "note") and "note" or "agent"
  local next_status = util.trim(self.params.next_status):lower()
  if next_status ~= "open" and next_status ~= "pending" and next_status ~= "resolved" then
    next_status = (kind == "agent") and "pending" or ticket.status
  end

  if body == "" then
    load_inbox(self, util.trim(self.params.filter_status):lower(), self.params.q, ticket_id)
    self.alert_kind = "danger"
    self.alert_msg = "Please enter a reply or note before sending."
    if util.is_htmx(self) then
      return { layout = false, render = "tickets" }
    end
    return { status = 422, render = "tickets" }
  end

  local now = util.utc_now_iso()
  db.transaction(function()
    db.insert("ticket_messages", {
      ticket_id = ticket_id,
      sender_type = kind,
      sender_email = self.current_user.email,
      sender_name = self.current_user.display_name ~= "" and self.current_user.display_name or self.current_user.email,
      body = body,
      created_at = now,
    })
    db.update("tickets", {
      status = next_status,
      updated_at = now,
    }, { id = ticket_id })
  end)

  local mail_warning = nil
  if kind == "agent" then
    local ok_send, send_res, send_err = pcall(mail.send, {
      to = ticket.requester_email,
      subject = "Re: [#" .. tostring(ticket_id) .. "] " .. ticket.subject,
      text = body,
      html = "<p>" .. util.escape_html(body):gsub("\n", "<br />") .. "</p>"
        .. '<p style="opacity:0.7">Reply to keep ticket [#' .. tostring(ticket_id) .. "] updated.</p>",
    })
    if not ok_send or not send_res then
      mail_warning = "Reply saved to ticket, but outbound email could not be delivered right now (" .. tostring(send_err or send_res) .. ")."
    end
  end

  if util.is_htmx(self) then
    load_inbox(self, util.trim(self.params.filter_status):lower(), self.params.q, ticket_id)
    if mail_warning then
      self.alert_kind = "warning"
      self.alert_msg = mail_warning
    else
      self.alert_kind = "success"
      self.alert_msg = (kind == "note") and "Internal note saved." or ("Reply sent to " .. ticket.requester_email .. ".")
    end
    return { layout = false, render = "tickets" }
  end

  return { redirect_to = "/tickets?id=" .. tostring(ticket_id), status = 302 }
end)

app:post("/tickets/:id/status", function(self)
  local denied = auth.require_role(self, "admin")
  if denied then return denied end

  local ticket_id = tonumber(self.params.id)
  local new_status = util.trim(self.params.status):lower()
  if not ticket_id or (new_status ~= "open" and new_status ~= "pending" and new_status ~= "resolved") then
    return { redirect_to = "/tickets", status = 302 }
  end

  db.update("tickets", {
    status = new_status,
    updated_at = util.utc_now_iso(),
  }, { id = ticket_id })

  if util.is_htmx(self) then
    load_inbox(self, util.trim(self.params.filter_status):lower(), self.params.q, ticket_id)
    self.alert_kind = "success"
    self.alert_msg = "Ticket #" .. tostring(ticket_id) .. " marked as " .. new_status .. "."
    return { layout = false, render = "tickets" }
  end

  return { redirect_to = "/tickets?id=" .. tostring(ticket_id), status = 302 }
end)

app:post("/_hooks/mail", json_params(function(self)
  if not mail.verify_hook(self) then
    return { status = 403, layout = false, json = { error = "Forbidden" } }
  end

  local sender_email, sender_name = parse_email_sender(self.params.from or self.params.fromAddress or "sender@unknown")
  local subject = util.trim(self.params.subject)
  if subject == "" then
    subject = "Support Inquiry"
  end
  local body = util.trim(self.params.text or self.params.body or self.params.bodyPreview or "")
  if body == "" then
    body = "(No message text)"
  end

  local now = util.utc_now_iso()
  local matched_id = tonumber(subject:match("%[#(%d+)%]"))

  local ticket_id = db.transaction(function()
    if matched_id then
      local existing = db.select_one("SELECT id, status, requester_email FROM tickets WHERE id = ?", matched_id)
      if existing and type(existing.requester_email) == "string"
        and util.trim(existing.requester_email):lower() == sender_email:lower()
      then
        db.insert("ticket_messages", {
          ticket_id = matched_id,
          sender_type = "inbound",
          sender_email = sender_email,
          sender_name = sender_name,
          body = body,
          created_at = now,
        })
        db.update("tickets", {
          status = "open",
          updated_at = now,
        }, { id = matched_id })
        return matched_id
      end
    end

    local res = db.insert("tickets", {
      subject = subject,
      requester_email = sender_email,
      requester_name = sender_name,
      status = "open",
      priority = "normal",
      created_at = now,
      updated_at = now,
    }, "id")
    local new_tid = res and res[1] and res[1].id
    db.insert("ticket_messages", {
      ticket_id = new_tid,
      sender_type = "inbound",
      sender_email = sender_email,
      sender_name = sender_name,
      body = body,
      created_at = now,
    })
    return new_tid
  end)

  return {
    status = 200,
    layout = false,
    json = {
      ok = true,
      ticket_id = ticket_id,
    },
  }
end))

app:post("/_cron/open-summary", json_params(function(self)
  if not cron.verify_request(self) then
    return { status = 403, layout = false, json = { error = "Forbidden" } }
  end
  local open_count = tonumber(db.scalar("SELECT COUNT(*) FROM tickets WHERE status = 'open'")) or 0
  return {
    status = 200,
    layout = false,
    json = {
      ok = true,
      open_tickets = open_count,
    },
  }
end))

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

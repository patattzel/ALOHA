local cjson = require("cjson.safe")
local bridge = require("aloha.bridge")
local util = require("aloha.util")
local db = require("aloha.db")

local M = {}

local function infer_error_class(msg)
  local lower = tostring(msg or ""):lower()
  if lower:find("sqlite", 1, true)
    or lower:find("postgres", 1, true)
    or lower:find("no such table", 1, true)
    or lower:find("syntax error", 1, true) and lower:find("near ", 1, true)
    or lower:find("constraint", 1, true)
    or lower:find("relation ", 1, true)
  then
    return "database_error"
  end
  if lower:find("etlua", 1, true) or lower:find("views.", 1, true) then
    return "template_error"
  end
  if lower:find("attempt to", 1, true) or lower:find("bad argument", 1, true) then
    return "runtime_error"
  end
  return "lua_error"
end

local function parse_file_and_line(err_str, trace_str)
  local sources = { tostring(err_str or ""), tostring(trace_str or "") }
  for _, src in ipairs(sources) do
    for file, line in src:gmatch("([%w%._/%-]+%.e?t?lua):(%d+):") do
      if not file:find("/lapis/", 1, true) then
        return file, tonumber(line) or 0
      end
    end
  end
  for _, src in ipairs(sources) do
    local file, line = src:gmatch("([%w%._/%-]+%.e?t?lua):(%d+):")()
    if file then
      return file, tonumber(line) or 0
    end
  end
  return "app.lua", 0
end

local function sanitize_message(err)
  local s = tostring(err or "Internal server error")
  s = s:gsub("[\r\n]+", " ")
  s = util.trim(s)
  if #s > 400 then
    s = s:sub(1, 397) .. "..."
  end
  return s
end

local function emit_error_log(payload)
  local encoded = cjson.encode(payload)
  if not encoded then
    encoded = '{"source":"lua","status":500,"error_class":"lua_error","message":"serialization failed"}'
  end
  local line = "APP_ERROR " .. encoded
  if ngx and ngx.log and ngx.ERR then
    ngx.log(ngx.ERR, line)
  else
    io.stderr:write(line .. "\n")
  end
end

local function render_500_html()
  local body_parts = {
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    "  <title>Something went wrong</title>",
    '  <link rel="stylesheet" href="/static/css/theme.css" />',
    '  <link rel="stylesheet" href="/static/css/base.css" />',
    '  <link rel="stylesheet" href="/static/css/components.css" />',
    "</head>",
    "<body>",
    '  <main class="aloha-auth-shell" data-aloha="Error Page">',
    '    <section class="aloha-card aloha-auth-card" data-aloha="Error Card">',
    '      <div class="aloha-stack">',
    '        <span class="aloha-badge aloha-badge-danger">HTTP 500</span>',
    "        <h1>We ran into an unexpected problem</h1>",
    '        <p class="aloha-muted">Something went wrong while handling your request. This incident has been recorded cleanly without exposing private session data.</p>',
    '        <div class="aloha-row">',
    '          <a href="/" class="aloha-btn aloha-btn-primary">Back to Home</a>',
    '          <button type="button" class="aloha-btn aloha-btn-ghost" onclick="window.location.reload()">Try Again</button>',
    "        </div>",
    "      </div>",
    "    </section>",
    "  </main>",
    "</body>",
    "</html>",
  }
  return table.concat(body_parts, "\n")
end

local function render_404_html()
  local body_parts = {
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    "  <title>Page not found</title>",
    '  <link rel="stylesheet" href="/static/css/theme.css" />',
    '  <link rel="stylesheet" href="/static/css/base.css" />',
    '  <link rel="stylesheet" href="/static/css/components.css" />',
    "</head>",
    "<body>",
    '  <main class="aloha-auth-shell" data-aloha="Not Found Page">',
    '    <section class="aloha-card aloha-auth-card" data-aloha="Not Found Card">',
    '      <div class="aloha-stack">',
    '        <span class="aloha-badge aloha-badge-neutral">HTTP 404</span>',
    "        <h1>Page not found</h1>",
    '        <p class="aloha-muted">The page you requested does not exist or has moved.</p>',
    '        <div class="aloha-row">',
    '          <a href="/" class="aloha-btn aloha-btn-primary">Go to Home</a>',
    "        </div>",
    "      </div>",
    "    </section>",
    "  </main>",
    "</body>",
    "</html>",
  }
  return table.concat(body_parts, "\n")
end

local is_errortest_authorized

is_errortest_authorized = function(self)
  local headers = self and self.req and self.req.headers
  local provided = (ngx and ngx.var and ngx.var.http_x_aloha_errortest)
  if type(provided) ~= "string" or provided == "" then
    provided = util.header_value(headers, "x-aloha-errortest")
  end
  if type(provided) ~= "string" or provided == "" then
    provided = (ngx and ngx.var and ngx.var.http_x_aloha_bridge_token)
    if type(provided) ~= "string" or provided == "" then
      provided = util.header_value(headers, "x-aloha-bridge-token")
    end
  end
  return bridge.verify_token(provided)
end

function M.install(app)
  if not app then
    error("aloha.errors.install requires a Lapis Application instance")
  end

  if rawget(app, "handle_404") == nil then
    app.handle_404 = function(self)
      if util.accepts_json(self) then
        return {
          status = 404,
          layout = false,
          json = {
            error = "Not found",
            status = 404,
          },
        }
      end
      if util.is_htmx(self) then
        return {
          status = 404,
          layout = false,
          content_type = "text/html; charset=utf-8",
          '<div class="aloha-alert aloha-alert-warning" role="alert" data-aloha="Not Found Notice">The requested item was not found.</div>',
        }
      end
      return {
        status = 404,
        layout = false,
        content_type = "text/html; charset=utf-8",
        render_404_html(),
      }
    end
  end

  app.handle_error = function(self, err, trace)
    local orig = self.original_request or self
    local req = (orig and orig.req) or self.req
    local parsed_url = req and req.parsed_url
    local route = (orig and orig.route_pattern)
      or (parsed_url and parsed_url.path)
      or "/"
    local method = (req and req.method) or "GET"
    local msg = sanitize_message(err)
    local file, line = parse_file_and_line(err, trace)

    local payload = {
      source = "lua",
      route = tostring(route),
      method = tostring(method),
      status = 500,
      error_class = infer_error_class(msg),
      message = "Handler exception",
      file = file,
      line = line,
    }

    pcall(emit_error_log, payload)

    self.status = 500

    if util.accepts_json(orig) or util.accepts_json(self) then
      return {
        status = 500,
        layout = false,
        json = {
          error = "Internal server error",
          status = 500,
        },
      }
    end

    if util.is_htmx(orig) or util.is_htmx(self) then
      return {
        status = 500,
        layout = false,
        content_type = "text/html; charset=utf-8",
        '<div class="aloha-alert aloha-alert-danger" role="alert" data-aloha="Error Notice"><strong>Something went wrong.</strong> Please refresh or try again in a moment.</div>',
      }
    end

    return {
      status = 500,
      layout = false,
      content_type = "text/html; charset=utf-8",
      render_500_html(),
    }
  end

  app:match("/__errortest/lua", function(self)
    if not is_errortest_authorized(self) then
      return {
        status = 403,
        layout = false,
        json = { error = "Forbidden" },
      }
    end
    error("aloha errortest: intentional lua exception")
  end)

  app:match("/__errortest/db", function(self)
    if not is_errortest_authorized(self) then
      return {
        status = 403,
        layout = false,
        json = { error = "Forbidden" },
      }
    end
    db.query("SELECT * FROM __aloha_nonexistent_errortest_table")
    return { status = 200, layout = false, json = { ok = true } }
  end)

  return app
end

return M

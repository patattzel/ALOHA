local lapis = require("lapis")
local aloha = require("aloha")

local db = aloha.db
local auth = aloha.auth

local app = lapis.Application()
app:enable("etlua")
app.layout = "layout"

local SITE_NAME = os.getenv("ALOHA_SITE_NAME") or "My ALOHA App"

db.setup()
aloha.errors.install(app)
auth.install(app, { site_name = SITE_NAME })

app:before_filter(function(self)
  self.site_name = SITE_NAME
end)

app:get("/", function(self)
  self.page_title = "Home"
  return { render = "index" }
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

-- Run from the extracted bundle root. Compile source without invoking app code.
local etlua = require("etlua")
local files = assert(io.popen("find src -type f -print0"))
local paths = files:read("*a")
assert(files:close())
local count, found_app = 0, false
for path in paths:gmatch("[^%z]+") do
  local file = assert(io.open(path, "rb"))
  local source = file:read("*a")
  file:close()
  local fn, err
  if path:match("%.etlua$") then
    fn, err = etlua.compile(source)
  else
    fn, err = load(source, "@" .. path, "t")
  end
  assert(fn, path .. ": " .. tostring(err))
  if path == "src/app.lua" then found_app = true end
  count = count + 1
end
assert(found_app, "Missing src/app.lua")
print("Compiled " .. count .. " Lua and EtLua files")

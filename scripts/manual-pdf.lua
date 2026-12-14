-- passed to pandoc by build-manual-pdf.py
-- \widowpenalty can't reach across items, so never break after the first or before the last

local function penalty(value)
  return pandoc.RawBlock("latex", "\\csname @itempenalty\\endcsname=" .. value .. "\\relax")
end

local function keep_ends(list)
  local n = #list.content
  for i = 1, n - 1 do
    local glued = i == 1 or i == n - 1
    table.insert(list.content[i], penalty(glued and "10000" or "-\\csname @lowpenalty\\endcsname"))
  end
  return list
end

return {
  { BulletList = keep_ends, OrderedList = keep_ends },
}

// Compact overview of data.js without reading 40k lines.
// Usage: node tools/summary.js [filter]          — one line per vehicle: id | make model | fluids count | verified?
//        node tools/summary.js --id <id>          — one record as JSON
const fs = require("fs"), path = require("path");
const w = {}; new Function("window", fs.readFileSync(path.join(__dirname, "..", "data", "data.js"), "utf8"))(w);
const vs = w.AUTO_DATA.vehicles, a = process.argv.slice(2);
if (a[0] === "--id") {
  const v = vs.find(x => x.id === a[1]);
  if (!v) { console.error("no id " + a[1]); process.exit(1); }
  console.log(JSON.stringify(v, null, 1));
} else {
  const re = a[0] ? new RegExp(a[0], "i") : null;
  for (const v of vs) {
    const line = `${v.id} | ${v.make} ${v.model} | fl:${v.sections.service.fluids.filter(f => f.volume).length} | ${JSON.stringify(v.sections.sources || []).includes("сверено по PDF") ? "сверено" : "сверить"}`;
    if (!re || re.test(line)) console.log(line);
  }
  if (!re) console.log(`total ${vs.length}`);
}

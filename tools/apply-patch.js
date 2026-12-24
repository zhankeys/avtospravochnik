// Usage: node tools/apply-patch.js <patch.js> [--dry]   (patch exports function(data, helpers) mutating data)
// Same serialization as assets/app.js dataFileText(); asserts invariants before writing.
const fs = require("fs");
const FILE = require("path").join(__dirname, "..", "data", "data.js");
const src = fs.readFileSync(FILE, "utf8");
const w = {}; new Function("window", src)(w);
const data = w.AUTO_DATA;
const before = data.vehicles.length;
const ser = d => "/*\n * АвтоСправочник — база данных.\n * Этот файл можно править вручную или выгружать из сайта:\n" +
  " * «Данные» → «Скачать data.js», затем заменить им этот файл в репозитории.\n */\n" +
  "window.AUTO_DATA = " + JSON.stringify(d, null, 2) + ";\n";
if (ser(data) !== src) throw new Error("serializer not lossless");
const get = id => { const v = data.vehicles.find(x => x.id === id); if (!v) throw new Error("no id " + id); return v; };
const patchFile = process.argv[2];
let expectedAdd = 0;
if (patchFile) expectedAdd = require(require("path").resolve(patchFile))(data, { get }) || 0;
const sw = {}; new Function("window", fs.readFileSync(require("path").join(__dirname, "..", "assets", "schemes.js"), "utf8"))(sw);
const ids = new Set();
for (const v of data.vehicles) {
  if (ids.has(v.id)) throw new Error("dup id " + v.id);
  ids.add(v.id);
  if (!v.make || !v.model || !v.sections || !v.sections.service) throw new Error("bad record " + v.id);
  for (const u of v.units || []) {
    if (u.scheme && !sw.SCHEMES[u.scheme]) throw new Error(`${v.id}/${u.id}: нет схемы «${u.scheme}»`);
    const used = u.points.flatMap(p => p.at || []);
    for (const k of used) if (!u.scheme || !sw.SCHEMES[u.scheme].parts[k]) throw new Error(`${v.id}/${u.id}: на схеме нет детали «${k}»`);
    if (new Set(used).size !== used.length) throw new Error(`${v.id}/${u.id}: две точки на одной детали`);
    for (const p of u.points) if (p.torque && !v.sections.torque.some(r => r.part === p.torque)) throw new Error(`${v.id}/${u.id}: нет момента «${p.torque}»`);
    for (const t of u.stepsFrom ? v.sections[u.stepsFrom].steps : u.steps) for (const m of t.matchAll(/\[(\d+)\]/g)) if (!u.points[m[1] - 1]) throw new Error(`${v.id}/${u.id}: нет точки ${m[0]}`);
  }
}
if (data.vehicles.length !== before + expectedAdd) throw new Error(`count ${data.vehicles.length} != ${before}+${expectedAdd}`);
const out = ser(data);
if (out === src) { console.log("no changes"); process.exit(0); }
data.updatedAt = new Date().toISOString().slice(0, 10);
if (!process.argv.includes("--dry")) fs.writeFileSync(FILE, ser(data));
console.log("ok, vehicles:", data.vehicles.length, process.argv.includes("--dry") ? "(dry)" : "written");

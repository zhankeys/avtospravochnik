// Merge research results into data.js. JSON: { "<id>": { top:{years,power,transmission,engineCode}, intervals:[{item,km,months,note}], timing:{type,interval,interference,steps[],note}, torque:[{part,value,note}], adjust:[{param,value,note}], parts:[{part,oem,analog,note}], faults:[{symptom,cause,check}], labor:[{work,hours,note}], electric:[{title,src,note}], sources:[{title,page,note}] } }. Usage: FILL=a.json,b.json node tools/apply-patch.js tools/merge-fill.js
const fs = require("fs");
const D = "22.12.2026";
const str = x => (x == null ? "" : String(x).trim());
const norm = s => str(s).toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
const clean = (rows, keys) => (Array.isArray(rows) ? rows : []).filter(r => r && typeof r === "object")
  .map(r => Object.fromEntries(keys.map(k => [k, str(r[k])])));

function mergeRows(existing, incoming, key, valKeys) {
  const out = (existing || []).map(r => ({ ...r }));
  for (const r of incoming) {
    if (!r[key] || valKeys.every(k => !r[k])) continue;
    const hit = out.find(e => norm(e[key]) === norm(r[key]));
    if (!hit) out.push(r);
    else if (valKeys.every(k => !str(hit[k]))) Object.assign(hit, r);
  }
  return out.filter(r => valKeys.some(k => str(r[k])));
}

module.exports = (data, { get }) => {
  let used = 0;
  for (const file of process.env.FILL.split(",")) {
    const fill = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [id, f] of Object.entries(fill)) {
      const v = get(id); // throws on unknown id
      const s = v.sections;
      used++;
      for (const k of ["years", "power", "transmission", "engineCode"]) if (f.top && str(f.top[k]) && !str(v[k])) v[k] = str(f.top[k]);

      const iv = clean(f.intervals, ["item", "km", "months", "note"]);
      if (iv.length) {
        const real = s.service.intervals.filter(r => str(r.km) || str(r.months) || str(r.note));
        s.service.intervals = mergeRows(real, iv, "item", ["km", "months", "note"]);
      }

      if (f.timing && typeof f.timing === "object") {
        const t = s.timing, isTpl = !t.type && !t.interval || (t.steps || []).some(x => /^Пример/.test(x));
        const nt = { type: str(f.timing.type), interval: str(f.timing.interval), interference: str(f.timing.interference),
          steps: (f.timing.steps || []).map(str).filter(Boolean), note: str(f.timing.note) };
        if (isTpl) { s.timing = { ...nt, images: t.images || [] }; if (!nt.steps.length) s.timing.steps = []; }
        else for (const k of ["type", "interval", "interference", "note"]) if (!str(t[k]) && nt[k]) t[k] = nt[k];
        if (/^Здесь будут/.test(s.timing.note)) s.timing.note = "";
      }

      s.torque = mergeRows(s.torque, clean(f.torque, ["part", "value", "note"]), "part", ["value"]);
      s.adjust = mergeRows(s.adjust, clean(f.adjust, ["param", "value", "note"]), "param", ["value"]);
      s.parts = mergeRows(s.parts, clean(f.parts, ["part", "oem", "analog", "note"]), "part", ["oem", "analog"]);
      s.faults = mergeRows(s.faults.filter(r => !/^Пример/.test(r.symptom)), clean(f.faults, ["symptom", "cause", "check"]), "symptom", ["cause", "check"]);
      s.labor = mergeRows(s.labor, clean(f.labor, ["work", "hours", "note"]), "work", ["hours"]);
      for (const e of clean(f.electric, ["title", "src", "note"]))
        if (/^https?:\/\//.test(e.src) && !s.electric.some(x => x.src === e.src)) s.electric.push(e);
      for (const x of clean(f.sources, ["title", "page", "note"]))
        if (x.title && !s.sources.some(y => y.page === x.page && x.page)) s.sources.push({ ...x, title: `${x.title} (интернет, ${D})` });
    }
  }
  console.error("records updated:", used);
  return 0;
};

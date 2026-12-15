// Every probe laid out and written here as probeinterface (Python) does: node test/parity.mjs <ref.json from test/ref.py>
import { readFileSync } from "node:fs";
import { fromLibrary, fromPrb, layout, files } from "../dist-test/probe.mjs";

const ref = JSON.parse(readFileSync(process.argv[2], "utf8"));
const LIB = `${process.env.HOME}/.config/probeinterface/library/main`;
const near = (a, b) => (Array.isArray(a) ? a.length === b.length && a.every((x, i) => near(x, b[i])) : typeof a === "number" ? Math.abs(a - b) < 1e-9 : a === b);
let checked = 0;
const bad = [];
for (const { probe: p, text, rows, error } of ref) {
  if (error) continue;
  const g = p.source === "probeinterface" ? fromLibrary(JSON.parse(readFileSync(`${LIB}/${p.maker}/${p.name}.json`, "utf8"))) : fromPrb(text, "kwikteam");
  for (const r of rows) {
    const d = r.dims, l = layout(g, p.name, d, r.wiring), want = r.layout;
    const diff = ["xy", "shank", "channel", "stacked", "contour", "wirings"].filter((k) => !near(l[k], want[k]))
      .concat(["pitch", "spacing", "stagger"].filter((k) => !near(l.guess[k] ?? null, want.guess[k] ?? null) || !near(l.applied[k] ?? null, want.applied[k] ?? null)))
      .concat(files(g, p.name, d, r.wiring).prb.text === r.prb ? [] : ["prb"]);
    checked++;
    if (diff.length) bad.push(`${p.source}/${p.maker}/${p.name} ${JSON.stringify(d)} ${r.wiring ?? ""}: ${diff.join(", ")}`);
  }
}
console.log(`${checked} layouts checked across ${ref.filter((o) => !o.error).length} probes (${ref.filter((o) => o.error).length} Python could not read); ${bad.length} differ`);
bad.slice(0, 20).forEach((b) => console.log("  " + b));
process.exit(bad.length ? 1 : 0);

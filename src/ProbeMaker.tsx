import { useEffect, useMemo, useState } from "react";
import { Canvas, type Start } from "./Canvas";
import { canSaveToFolder, chooseFolder, download, folderName, pickText, saveToFolder } from "./files";
import { catalog, group, keepFile, ownFiles } from "./library";
import { NumField } from "./NumField";
import { files, layout as lay, opened, OWN, type Dims, type Group, type Layout, type Probe } from "./probe";

const SHANK_COLORS = ["#4c78a8", "#f58518", "#54a24b", "#e45756", "#72b7b2", "#b279a2", "#eeca3b", "#9d755d"];
const own = (): Probe[] => Object.keys(ownFiles()).map((name) => ({ source: "file", maker: "your file", name }));
const id = (p: Probe) => `${p.source}/${p.maker}/${p.name}`;
const stem = (name: string) => name.replace(/\.prb$/, "");

/** Find a probe, re-lay and wire it, or draw a new geometry from it; save .prb and probeinterface JSON. */
export function ProbeMaker() {
  const [all, setAll] = useState<Probe[]>([]);
  const [mine, setMine] = useState(own);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Probe | null>(null);
  const [loaded, setLoaded] = useState<Group | null>(null);
  const [wiring, setWiring] = useState("");
  const [dims, setDims] = useState<Dims>(OWN);
  const [folder, setFolder] = useState(folderName);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // the canvas keeps its edits while the probe stays picked; a new start remounts it
  const [start, setStart] = useState<{ from: Start; n: number } | null>(null);
  const fail = (e: unknown) => setError(String(e));
  const edit = (from: Start) => (setStart({ from, n: (start?.n ?? 0) + 1 }), setEditing(true));
  const read = () => pickText(".prb").then((f) => {
    if (!f) return;
    const p = keepFile(stem(f.name), f.text);
    setMine(own()), setPicked(p);
  }, fail);
  const open = () => pickText(".prb").then((f) => f && edit({ ...opened(f.text), contour: [], pitch: null, name: stem(f.name) }), fail);
  useEffect(() => void catalog().then(setAll, fail), []);
  useEffect(() => {
    setDims(OWN), setWiring(""), setEditing(false), setStart(null), setLoaded(null), setError(null);
    if (!picked) return;
    let live = true;
    group(picked).then((g) => live && (setLoaded(g), setWiring(lay(g, picked.name, OWN, null).wirings[0] ?? "")), fail);
    return () => void (live = false);
  }, [picked]);
  useEffect(() => setSaved(null), [picked, dims, wiring]);
  const layout = useMemo<Layout | null>(() => (loaded && picked ? lay(loaded, picked.name, dims, wiring || null) : null), [loaded, picked, dims, wiring]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = useMemo(() => [...mine, ...all].filter((p) => words.every((w) => `${p.source} ${p.maker} ${p.name}`.toLowerCase().includes(w))), [mine, all, query]);
  const out = () => files(loaded!, picked!.name, dims, wiring || null);
  const save = () => saveToFolder([out().prb]).then((names) => (setSaved(names.join(" and ")), setFolder(folderName())), fail);
  return (
    <div className="pm">
      {error && <div className="pm-error" onClick={() => setError(null)}>{error}</div>}
      <div className={editing ? "pm-probes editing" : "pm-probes"}>
        <div className="pm-list" hidden={editing}>
          <div className="pm-dims">
            <input autoFocus placeholder="search probes: brand or name" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button title="a .prb of your own, previewed and edited like a library probe" onClick={read}>read .prb…</button>
          </div>
          <div className="menu-sec-title">{hits.length} of {mine.length + all.length} probes</div>
          <div className="pm-scroll">
            {hits.map((p) => (
              <button key={id(p)} className={picked && id(picked) === id(p) ? "on" : ""} onClick={() => setPicked(p)}>
                <span className="pm-maker">{p.source === "file" ? "your file" : p.maker}</span> {p.name} <span className="pm-maker">{p.source === "file" ? "" : p.source}</span>
              </button>
            ))}
          </div>
        </div>
        {(picked || editing) && (
          <div className="pm-detail">
            <div className="menu-sec-title">{editing ? start!.from.name : `${picked!.source} · ${picked!.maker} · ${picked!.name}${layout ? ` · ${layout.xy.length} channels · ${new Set(layout.shank).size} shank(s)` : ""}`}</div>
            {start && <div style={{ display: editing ? "contents" : "none" }}><Canvas key={start.n} from={start.from} done={() => setEditing(false)} open={open} fail={fail} /></div>}
            {!editing && picked && <>
              {layout ? <ProbeDrawing layout={layout} /> : <div className="splash">loading…</div>}
              {layout?.stacked && <div className="pm-note">this file stacks its shanks end to end and its name gives no pitch: they are drawn apart here only; set a shank pitch to save them so</div>}
              {layout && <DimsRow layout={layout} dims={dims} set={(patch) => setDims({ ...dims, ...patch })} reset={() => setDims(OWN)} />}
              <label>wiring <select value={wiring} onChange={(e) => setWiring(e.target.value)}>
                <option value="">{picked.source === "probeinterface" ? "contact order" : "as in the file"}</option>
                {layout?.wirings.map((w) => <option key={w}>{w}</option>)}
              </select></label>
            </>}
            {canSaveToFolder && <label>folder <span className="pm-note">{folder ?? "none chosen: saving asks"}</span>
              <button onClick={() => chooseFolder().then(setFolder, fail)}>choose…</button></label>}
            {!editing && picked && <div className="pm-dims">
              {canSaveToFolder && <button disabled={!layout} onClick={save}>save {picked.name}.prb</button>}
              <button disabled={!layout} onClick={() => download(out().prb)}>download .prb</button>
              <button disabled={!layout} onClick={() => download(out().json)}>download .json</button>
              <button disabled={!layout} onClick={() => (start ? setEditing(true) : edit({ ...layout!, pitch: layout!.applied.pitch ?? layout!.guess.pitch, name: picked.name }))}>{start ? "back to the new geometry" : "new geometry from this probe…"}</button>
            </div>}
            {!editing && saved && <div className="pm-saved">saved {saved}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

const DIMS: [Exclude<keyof Dims, "flip">, string, string][] = [
  ["pitch", "shank pitch", "between shanks, µm; 0 keeps a file's own"],
  ["spacing", "site spacing", "between consecutive sites down a shank, µm"],
  ["stagger", "column offset", "sites alternate between two columns this far apart, µm; 0 is one column"],
];

/** Each box empty: the probe's own value, shown greyed; typed: the probe re-laid to it. */
function DimsRow({ layout, dims, set, reset }: { layout: Layout; dims: Dims; set(patch: Partial<Dims>): void; reset(): void }) {
  return (
    <div className="pm-dims">
      {DIMS.map(([k, label, title]) => (
        <label key={k} title={title}>{label}
          <NumField value={dims[k]} min={0} placeholder={String(layout.applied[k] ?? layout.guess[k] ?? "unknown")} onCommit={(v) => set({ [k]: v })} />
        </label>
      ))}
      <button className={dims.flip ? "chip plain on" : "chip plain"} title="mirror each shank left to right: the sites start on the other side" onClick={() => set({ flip: !dims.flip })}>⇋ flip</button>
      <button disabled={dims === OWN} onClick={reset}>reset</button>
    </div>
  );
}

function ProbeDrawing({ layout }: { layout: Layout }) {
  const shanks = [...new Set(layout.shank)];
  const span = Math.max(...layout.xy.map((p) => p[0])) - Math.min(...layout.xy.map((p) => p[0]));
  const top = Object.fromEntries(shanks.map((s) => [s, Math.min(...layout.xy.filter((_, i) => layout.shank[i] === s).map((p) => p[1]))]));
  const xy: [number, number][] = layout.stacked ? layout.xy.map(([x, y], i) => [x + shanks.indexOf(layout.shank[i]!) * (span + 150), y - top[layout.shank[i]!]!]) : layout.xy;
  const xs = [...layout.contour, ...xy].map((p) => p[0]), ys = xy.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs) - 20, Math.max(...xs) + 20];
  // the tip is long and empty: the view frames the contacts, cutting the contour
  const [y0, y1] = [Math.min(...ys) - 60, Math.max(...ys) + 60];
  return (
    <svg className="pm-probe" viewBox={`${x0} ${-y1} ${x1 - x0} ${y1 - y0}`}>
      {layout.contour.length > 0 && <polygon points={layout.contour.map(([x, y]) => `${x},${-y}`).join(" ")} />}
      {xy.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={-y} r={6} fill={SHANK_COLORS[shanks.indexOf(layout.shank[i]!) % SHANK_COLORS.length]} />
          <text x={x + 8} y={-y} className="pm-ch">{layout.channel[i]}</text>
        </g>
      ))}
    </svg>
  );
}

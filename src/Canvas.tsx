import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { canSaveToFolder, download, saveToFolder } from "./files";
import { NumField } from "./NumField";
import { custom, type Drawn } from "./probe";

type XY = [number, number];
type Mode = "sites" | "outline" | "order";
/** A site on shank *s*, *x* from the shank's origin, recording on *ch*. */
type Site = { s: number; x: number; y: number; ch: number };
/** What the canvas starts from: a probe's layout or an opened .prb. */
export type Start = Drawn & { contour: XY[]; pitch: number | null; name: string };
type Shape = { sites: Site[]; origins: number[]; outline: XY[] };
/** Everything undo steps through. */
type Geo = { sites: Site[]; origins: number[]; corners: XY[]; closed: boolean; flipped: boolean; clicks: number };

const PAD = 60;

/** Each shank at its own origin; shanks drawn on top of each other are laid side by side *pitch* apart. */
function shape(from: Start): Shape {
  const labels = [...new Set(from.shank)];
  const of = (s: number) => from.xy.filter((_, i) => from.shank[i] === labels[s]);
  const lows = labels.map((_, s) => Math.min(...of(s).map((p) => p[0])));
  const tops = labels.map((_, s) => Math.min(...of(s).map((p) => p[1])));
  const origins = from.stacked ? labels.map((_, s) => s * (from.pitch ?? 200)) : lows;
  const y0 = Math.min(...tops);
  const sites = from.xy.map(([x, y], i): Site => {
    const s = labels.indexOf(from.shank[i]!);
    return { s, x: x - lows[s]!, y: y - (from.stacked ? tops[s]! : y0), ch: from.channel[i]! };
  });
  const outline = labels.length === 1 ? from.contour.map(([x, y]): XY => [x - lows[0]!, y - y0]) : [];
  return { sites, origins, outline };
}

const free = (sites: Site[]) => {
  const used = new Set(sites.map((p) => p.ch));
  let c = 0;
  while (used.has(c)) c++;
  return c;
};

/** Every shank's sites, each with its channel; a site deleted is a dead channel, left out of the file. */
export function Canvas({ from, done, open, fail }: { from: Start; done(): void; open(): void; fail(e: unknown): void }) {
  const [first] = useState(() => shape(from));
  const start: Geo = { sites: first.sites, origins: first.origins, corners: first.outline, closed: first.outline.length > 2, flipped: false, clicks: 0 };
  const [hist, setHist] = useState({ past: [] as Geo[], now: start, next: [] as Geo[] });
  const { sites, origins, corners, closed, flipped, clicks } = hist.now;
  // each edit is one step; a drag adds its step on the first move and then keeps changing it
  const put = (patch: Partial<Geo>, step = true) =>
    setHist((h) => ({ past: step ? [...h.past, h.now] : h.past, now: { ...h.now, ...patch }, next: step ? [] : h.next }));
  const undo = () => (setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, next: [h.now, ...h.next] } : h)), setPicked(null));
  const redo = () => (setHist((h) => (h.next.length ? { past: [...h.past, h.now], now: h.next[0]!, next: h.next.slice(1) } : h)), setPicked(null));
  const dragged = useRef(false);
  const [mode, setMode] = useState<Mode>("sites");
  const [grid, setGrid] = useState(10);
  const [file, setFile] = useState(`${from.name}-custom`);
  const [held, setHeld] = useState<number[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [solo, setSolo] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [step, setStep] = useState<XY>([0, 20]);
  const [typed, setTyped] = useState(0);
  const [first0, setFirst0] = useState(0);
  const [adding, setAdding] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const shanks = origins.length;
  const snap = (v: number) => Math.round(v / grid) * grid;
  const abs = (p: Site): XY => [origins[p.s]! + p.x, p.y];
  const at = (e: { clientX: number; clientY: number }): XY => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [p.x, -p.y];
  };
  // the shank a point belongs to: the last whose origin it has passed
  const shankAt = (x: number) => origins.reduce((k, o, s) => (x >= o - PAD ? s : k), 0);
  const gaps = origins.slice(1).map((o, s) => o - origins[s]!);
  const pitch = gaps.length && gaps.every((g) => g === gaps[0]) ? gaps[0]! : null;
  const pts = [...sites.map(abs), ...origins.flatMap((o) => corners.map(([x, y]): XY => [x + o, y]))];
  const fit = (): [number, number, number, number] => [
    Math.min(0, ...pts.map((p) => p[0])) - PAD, Math.max(grid, ...pts.map((p) => p[0])) + PAD,
    Math.min(0, ...pts.map((p) => p[1])) - PAD, Math.max(grid, ...pts.map((p) => p[1])) + PAD,
  ];
  // the view holds still under the pointer: it refits when the shanks change, or when a typed value leaves it
  const [view, setView] = useState(fit);
  const [x0, x1, y0, y1] = view;
  useEffect(() => setView(fit()), [shanks, pitch]);
  useEffect(() => setView((v) => (pts.every(([x, y]) => x >= v[0] && x <= v[1] && y >= v[2] && y <= v[3]) ? v : fit())), [typed]);
  // pinch or ⌘/ctrl-wheel zooms about the pointer, a plain scroll pans; native, since React's wheel listener is passive
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const m = el.getScreenCTM()!;
      if (e.ctrlKey || e.metaKey) {
        const [wx, wy] = at(e), k = Math.exp(e.deltaY * 0.01);
        setView(([a, b, c, d]) => [wx - (wx - a) * k, wx + (b - wx) * k, wy - (wy - c) * k, wy + (d - wy) * k]);
      } else {
        const dx = e.deltaX / m.a, dy = e.deltaY / m.a;
        setView(([a, b, c, d]) => [a + dx, b + dx, c - dy, d - dy]);
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const refit = () => setTyped(typed + 1);
  const twice = new Set(sites.map((p) => p.ch).filter((c, i, all) => all.indexOf(c) !== i));
  const sel = picked !== null && mode === "sites" ? sites[picked] : undefined;
  const corner = picked !== null && mode === "outline" ? corners[picked] : undefined;
  // a site's twins sit at the same spot on the other shanks; a right-click edits the one shank alone
  const twins = (i: number) => (solo ? [i] : sites.flatMap((p, j) => (p.x === sites[i]!.x && p.y === sites[i]!.y ? [j] : [])));
  const linked = picked !== null && mode === "sites" ? twins(picked) : [];
  const setSite = (i: number, patch: Partial<Site>) => put({ sites: sites.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setAt = (group: number[], x: number, y: number, step = true) => put({ sites: sites.map((p, j) => (group.includes(j) ? { ...p, x, y } : p)) }, step);
  const setCorner = (i: number, p: XY, step = true) => put({ corners: corners.map((q, j) => (j === i ? p : q)) }, step);
  const add = (site: Omit<Site, "ch">, one: boolean) => {
    let all = sites;
    (one ? [site.s] : origins.map((_, s) => s)).forEach((s) => (all = [...all, { ...site, s, ch: free(all) }]));
    put({ sites: all }), setPicked(all.findIndex((p, j) => j >= sites.length && p.s === site.s));
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    svg.current!.focus();
    const one = e.button === 2;
    setSolo(one);
    dragged.current = false;
    const [x, y] = at(e);
    const s = shankAt(x), lx = snap(x - origins[s]!), ly = snap(y);
    if (mode === "order") {
      const hit = sites.findIndex((p) => Math.hypot(abs(p)[0] - x, p.y - y) < grid / 2 + 3);
      if (hit < 0) return;
      // shank s numbers from its own block: first + s × that shank's site count
      const group = one ? [hit] : sites.flatMap((p, j) => (p.x === sites[hit]!.x && p.y === sites[hit]!.y ? [j] : []));
      const n = sites.filter((p) => p.s === sites[hit]!.s).length;
      return put({ sites: sites.map((p, j) => (group.includes(j) ? { ...p, ch: first0 + p.s * n + clicks } : p)), clicks: clicks + 1 });
    }
    if (mode === "sites") {
      const hit = sites.findIndex((p) => Math.hypot(abs(p)[0] - x, p.y - y) < grid / 2 + 3);
      if (hit >= 0) return setPicked(hit), setHeld(one ? [hit] : sites.flatMap((p, j) => (p.x === sites[hit]!.x && p.y === sites[hit]!.y ? [j] : [])));
      return adding ? add({ s, x: lx, y: ly }, one) : setPicked(null);
    }
    // the outline is one shape for every shank, edited at whichever shank is clicked
    const hit = corners.findIndex(([cx, cy]) => Math.hypot(cx - (x - origins[s]!), cy - y) < grid / 2 + 3);
    if (hit === 0 && !closed && corners.length > 2) return put({ closed: true }), setPicked(0);
    if (hit >= 0) return setPicked(hit), setHeld([hit]);
    if (closed) return setPicked(null);
    put({ corners: [...corners, [lx, ly]] }), setPicked(corners.length);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (held === null) return;
    const [x, y] = at(e), step = !dragged.current;
    dragged.current = true;
    if (mode === "sites") return setAt(held, snap(x - origins[sites[held[0]!]!.s]!), snap(y), step);
    setCorner(held[0]!, [snap(x - origins[shankAt(x)]!), snap(y)], step);
  };
  const remove = () => {
    if (picked === null) return;
    put(mode === "sites" ? { sites: sites.filter((_, i) => !linked.includes(i)) } : { corners: corners.filter((_, i) => i !== picked), closed: false });
    setPicked(null);
  };
  const pick = (m: Mode) => (setMode(m), setPicked(null), m === "order" && clicks && put({ clicks: 0 }));

  // the probe view's dimensions, applied to every shank as it now stands
  const ofShank = (s: number) => sites.filter((p) => p.s === s);
  const shown = ofShank(sel?.s ?? 0);
  const ys = shown.map((p) => p.y).sort((a, b) => a - b);
  const steps = ys.slice(1).map((y, i) => y - ys[i]!).filter((d) => d > 0).sort((a, b) => a - b);
  const spacing = steps.length ? steps[steps.length >> 1]! : null;
  const offset = shown.length ? Math.max(...shown.map((p) => p.x)) - Math.min(...shown.map((p) => p.x)) : null;
  const relay = (f: (p: Site, rank: number) => Site) => {
    const rank = new Map<Site, number>();
    origins.forEach((_, s) => [...ofShank(s)].sort((a, b) => a.y - b.y).forEach((p, r) => rank.set(p, r)));
    put({ sites: sites.map((p) => f(p, rank.get(p)!)) }), refit();
  };
  const flip = () => {
    const xs = (s: number) => ofShank(s).map((p) => p.x);
    const lo = origins.map((_, s) => Math.min(...xs(s))), hi = origins.map((_, s) => Math.max(...xs(s)));
    const [a, b] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
    put({ sites: sites.map((p) => ({ ...p, x: lo[p.s]! + hi[p.s]! - p.x })), corners: corners.map(([x, y]): XY => [a + b - x, y]), flipped: !flipped });
  };
  const setShanks = (n: number) => {
    const last = origins.length - 1, gap = pitch ?? 200;
    const grown = Array.from({ length: Math.max(0, n - origins.length) }, (_, k) => origins[last]! + (k + 1) * gap);
    let kept = sites.filter((p) => p.s < n);
    grown.forEach((_, k) => ofShank(last).forEach((p) => (kept = [...kept, { ...p, s: origins.length + k, ch: free(kept) }])));
    put({ origins: [...origins.slice(0, n), ...grown], sites: kept }), setPicked(null);
  };
  const copyShank = (k: number) => {
    const one = ofShank(k), n = one.length;
    put({ sites: origins.flatMap((_, s) => (s === k ? one : one.map((p) => ({ ...p, s, ch: p.ch + (s - k) * n })))) }), setPicked(null);
  };
  const reset = () => (put(start), setPicked(null), refit());
  // ⌘Z here steps the probe, not the 3D space; text fields keep their own undo
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input") || !(e.metaKey || e.ctrlKey) || (e.key.toLowerCase() !== "z" && e.key !== "y")) return;
    e.preventDefault(), e.stopPropagation(), e.shiftKey || e.key === "y" ? redo() : undo(), refit();
  };
  const out = () => custom(origins.map((_, s) => ofShank(s).map((p): [number, number, number] => [p.x, p.y, p.ch])), origins, closed ? corners : null, file);
  // the outline needs the JSON: a .prb cannot hold one
  const save = () => saveToFolder(closed ? [out().prb, out().json] : [out().prb]).then((names) => setSaved(names.join(" and ")), fail);
  const line = (o: number) => corners.map(([x, y]) => `${x + o},${-y}`).join(" ");

  return (
    <div className="pm-editor" onKeyDown={keys}>
      <div className="pm-dims">
        <button onClick={open}>open .prb…</button>
        <button disabled={!hist.past.length} title="undo (⌘Z)" onClick={() => (undo(), refit())}>↶ undo</button>
        <button disabled={!hist.next.length} title="redo (⇧⌘Z)" onClick={() => (redo(), refit())}>↷ redo</button>
        <div className="seg">{(["sites", "outline", "order"] as const).map((m) => <button key={m} className={mode === m ? "on" : ""} onClick={() => pick(m)}>{m}</button>)}</div>
        {mode === "sites" && <button className={adding ? "chip plain on" : "chip plain"} title="while on, a click on empty space adds a site" onClick={() => setAdding(!adding)}>+ add</button>}
        <label>grid µm <NumField value={grid} min={1} onCommit={(v) => v && setGrid(v)} /></label>
        <label>shanks <NumField value={shanks} min={1} step={1} onCommit={(v) => v && setShanks(Math.round(v))} /></label>
        <button title="fit the whole probe in view (pinch or ⌘-scroll zooms, scroll pans)" onClick={() => setView(fit())}>fit</button>
        <span className={twice.size ? "pm-note pm-bad" : "pm-note"}>{sites.length} channels{twice.size > 0 && ` · channel ${[...twice].join(", ")} used twice: saving waits until each is used once`}</span>
      </div>
      <div className="pm-dims">
        <label title="between shanks, µm">shank pitch <NumField value={pitch} min={0} placeholder="uneven" onCommit={(v) => v !== null && (put({ origins: origins.map((_, s) => s * v) }), refit())} /></label>
        <label title="between consecutive sites down each shank, µm">site spacing <NumField value={spacing} min={0} onCommit={(v) => v && relay((p, r) => ({ ...p, y: r * v }))} /></label>
        <label title="sites alternate between two columns this far apart, µm; 0 is one column">column offset <NumField value={offset} min={0} onCommit={(v) => v !== null && relay((p, r) => ({ ...p, x: ((r + Number(flipped)) % 2) * v }))} /></label>
        <button className={flipped ? "chip plain on" : "chip plain"} title="mirror each shank left to right: the sites start on the other side" onClick={flip}>⇋ flip</button>
        <button onClick={reset}>reset</button>
      </div>
      <div className="pm-dims">
        {sel ? <>
          <b>{linked.length > 1 ? `${linked.length} shanks` : `shank ${sel.s + 1} alone`}</b>
          <label>channel <NumField value={sel.ch} min={0} step={1} onCommit={(v) => v !== null && setSite(picked!, { ch: Math.round(v) })} /></label>
          <label>x µm <NumField value={sel.x} onCommit={(v) => v !== null && (setAt(linked, v, sel.y), refit())} /></label>
          <label>y µm <NumField value={sel.y} onCommit={(v) => v !== null && (setAt(linked, sel.x, v), refit())} /></label>
          <span className="sep" />
          <label>next at Δx <NumField value={step[0]} onCommit={(v) => v !== null && setStep([v, step[1]])} /></label>
          <label>Δy <NumField value={step[1]} onCommit={(v) => v !== null && setStep([step[0], v])} /></label>
          <button onClick={() => (add({ s: sel.s, x: sel.x + step[0], y: sel.y + step[1] }, solo), refit())}>add</button>
          <span className="sep" />
          <button onClick={() => copyShank(sel.s)} title="every other shank takes this one's sites, channels shifted by a shank's worth">copy this shank to all</button>
        </> : corner ? <>
          <b>corner {picked! + 1}</b>
          <label>x µm <NumField value={corner[0]} onCommit={(v) => v !== null && (setCorner(picked!, [v, corner[1]]), refit())} /></label>
          <label>y µm <NumField value={corner[1]} onCommit={(v) => v !== null && (setCorner(picked!, [corner[0], v]), refit())} /></label>
        </> : mode === "order" ? <>
          <label title="the first channel of shank 1">start at <NumField value={first0} min={0} step={1} onCommit={(v) => v !== null && setFirst0(Math.round(v))} /></label>
          <b>next: {first0 + clicks}</b>
          <button disabled={!clicks} onClick={() => put({ clicks: 0 })}>restart</button>
        </> : <span className="pm-note">select a {mode === "sites" ? "site to set its channel and position" : "corner to set its position"}</span>}
      </div>
      <svg ref={svg} tabIndex={0} className="pm-probe pm-canvas" viewBox={`${x0} ${-y1} ${x1 - x0} ${y1 - y0}`}
        onContextMenu={(e) => e.preventDefault()} onPointerDown={down} onPointerMove={move} onPointerUp={() => setHeld(null)} onPointerLeave={() => setHeld(null)}
        onKeyDown={(e) => (e.key === "Delete" || e.key === "Backspace") && (e.stopPropagation(), remove())}>
        <defs>
          <pattern id="pm-grid" width={grid} height={grid} x={-grid / 2} y={-grid / 2} patternUnits="userSpaceOnUse">
            <circle cx={grid / 2} cy={grid / 2} r={Math.min(1.2, grid / 8)} />
          </pattern>
        </defs>
        <rect x={x0} y={-y1} width={x1 - x0} height={y1 - y0} fill="url(#pm-grid)" className="pm-edit" />
        {origins.map((o, s) => (closed
          ? <polygon key={`o${s}`} points={line(o)} className="pm-outline" />
          : <polyline key={`o${s}`} points={line(o)} className="pm-outline" />))}
        {mode === "outline" && origins.map((o, s) => corners.map(([x, y], i) => (
          <rect key={`c${s}/${i}`} x={x + o - 4} y={-y - 4} width={8} height={8} className={i === picked ? "pm-corner on" : "pm-corner"} />
        )))}
        {sites.map((p, i) => {
          const [x, y] = abs(p);
          return (
            <g key={i} className={mode === "outline" ? "pm-copy" : mode === "order" ? "pm-site" : twice.has(p.ch) ? "pm-site twice" : linked.includes(i) ? "pm-site on" : "pm-site"}>
              <circle cx={x} cy={-y} r={6} />
              <text x={x + 8} y={-y} className="pm-ch">{p.ch}</text>
            </g>
          );
        })}
      </svg>
      <div className="pm-note">{mode === "order"
        ? "click sites in channel order: each takes the next number, the same spot on every shank its shank's block; right-click numbers this shank alone"
        : mode === "sites"
        ? `${adding ? "click empty space to add a site on every shank; " : "turn on + add to add sites by clicking; "}drag a site to move it on all; right-click to ${adding ? "add, " : ""}pick or drag on this shank alone; Delete removes (dead channels, left out of the file)`
        : "click to add corners in order, click the first one to close; drag to move, Delete removes a corner; every shank shares the outline"}</div>
      <label>file <input value={file} onChange={(e) => setFile(e.target.value)} />{closed && " (the outline is saved in the .json: a .prb holds none)"}</label>
      <div className="pm-dims">
        {canSaveToFolder && <button disabled={!sites.length || twice.size > 0} onClick={save}>save to folder…</button>}
        <button disabled={!sites.length || twice.size > 0} onClick={() => download(out().prb)}>download .prb</button>
        <button disabled={!sites.length || twice.size > 0} onClick={() => download(out().json)}>download .json</button>
        <button onClick={done}>back to the probe</button>
      </div>
      {saved && <div className="pm-saved">saved {saved}</div>}
    </div>
  );
}

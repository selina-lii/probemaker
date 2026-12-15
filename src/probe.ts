// A probe's layout, re-laid and wired as probeinterface would, and written out as .prb or probeinterface JSON.
import { readPy, writePrb, type Py } from "./prb";
import { PATHWAYS } from "./wiring";

export type XY = [number, number];
/** Where a probe comes from: probeinterface's library, kwikteam's .prb collection, or a .prb file of the user's own. */
export type Source = "probeinterface" | "kwikteam" | "file";
export type Probe = { source: Source; maker: string; name: string };
export type Dims = { pitch: number | null; spacing: number | null; stagger: number | null; flip: boolean };
/** Sites shank by shank with their channels; *stacked*: shanks overlap side to side, as kwikteam draws them. */
export type Drawn = { xy: XY[]; shank: string[]; channel: number[]; stacked: boolean };
export type Layout = Drawn & { contour: XY[]; wirings: string[]; guess: Dims; applied: Dims };
/** A file to write: its name and text. */
export type Out = { name: string; text: string };

/** One probeinterface Probe: a library probe is one, a .prb's channel groups are one each. */
type Part = { xy: XY[]; ch: number[]; shank: string[]; json?: Record<string, unknown> };
export type Group = { source: Source; parts: Part[] };

export const OWN: Dims = { pitch: null, spacing: null, stagger: null, flip: false };
const isOwn = (d: Dims) => d.pitch === null && d.spacing === null && d.stagger === null && !d.flip;

// NeuroNexus: A<shanks>x<sites>-<length>mm-<site spacing>-<shank pitch>-<site area>
const NEURONEXUS = /A(\d+)x\d+-\d+mm-\d+-(\d+)-\d+/;
export function pitchOf(name: string): number | null {
  const m = NEURONEXUS.exec(name);
  return m && Number(m[1]) > 1 ? Number(m[2]) : null;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2;
};
const min = (v: number[]) => Math.min(...v), max = (v: number[]) => Math.max(...v);
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export function fromLibrary(json: { probes: Record<string, unknown>[] }): Group {
  const p = json.probes[0]!;
  const xy = (p.contact_positions as number[][]).map(([x, y]): XY => [x!, y!]);
  return { source: "probeinterface", parts: [{ xy, ch: xy.map((_, i) => i), shank: (p.shank_ids as string[] | undefined) ?? xy.map(() => ""), json: p }] };
}

export function fromPrb(text: string, source: Source): Group {
  const groups = [...readPy(text)].find(([k]) => k.toLowerCase() === "channel_groups")?.[1];
  if (!(groups instanceof Map)) throw new Error("not a standard .prb: no channel_groups");
  const parts = [...groups.values()].map((g): Part => {
    const m = g as Map<Py, Py>, geometry = m.get("geometry") as Map<Py, Py> | Py[];
    const ch = m.get("channels") as number[];
    // geometry is a dict by channel, or rarely a list in channel order
    const xy = ch.map((c, i) => (geometry instanceof Map ? geometry.get(c) : geometry[i]) as number[]).map(([x, y]): XY => [x!, y!]);
    return { xy, ch: [...ch], shank: ch.map(() => "") };
  });
  return { source, parts };
}

/** (part, contact indices) per shank: a library probe names its shanks, a .prb's channel groups are its shanks. */
function shanks(g: Group): [Part, number[]][] {
  if (g.source === "probeinterface") {
    const p = g.parts[0]!;
    return [...new Set(p.shank)].map((s) => [p, p.shank.flatMap((t, i) => (t === s ? [i] : []))]);
  }
  return g.parts.map((p) => [p, p.xy.map((_, i) => i)]);
}

const xsOf = (g: Group) => shanks(g).map(([p, idx]) => idx.map((i) => p.xy[i]![0]));

export const stacked = (xs: number[][]) => xs.length > 1 && xs.slice(1).every((b, k) => min(xs[k]!) <= max(b) && min(b) <= max(xs[k]!));

function measured(g: Group, name: string): Dims {
  const sh = shanks(g);
  const steps = sh.flatMap(([p, idx]) => {
    const ys = idx.map((i) => p.xy[i]![1]).sort((a, b) => a - b);
    return ys.slice(1).map((y, k) => y - ys[k]!);
  }).filter((d) => d > 0);
  const xs = xsOf(g);
  const means = xs.map(mean);
  // shanks stacked end to end: only the name can tell their pitch
  const pitch = stacked(xs) ? pitchOf(name) : sh.length > 1 ? median(means.slice(1).map((m, k) => m - means[k]!)) : null;
  return { pitch, spacing: steps.length ? median(steps) : null, stagger: median(xs.map((x) => max(x) - min(x))), flip: false };
}

function shaped(g: Group, d: Dims): Group {
  const out: Group = { ...g, parts: g.parts.map((p) => ({ ...p, xy: p.xy.map((q): XY => [...q]) })) };
  shanks(out).forEach(([p, idx], s) => {
    const xy = idx.map((i) => p.xy[i]!);
    const down = xy.map((_, k) => k).sort((a, b) => xy[a]![1] - xy[b]![1] || a - b);
    if (d.spacing) down.forEach((k, r) => (xy[k]![1] = r * d.spacing!));
    if (d.stagger !== null) down.forEach((k, r) => (xy[k]![0] = (r % 2) * d.stagger!));
    if (d.flip) {
      const [lo, hi] = [min(xy.map((q) => q[0])), max(xy.map((q) => q[0]))];
      xy.forEach((q) => (q[0] = lo + hi - q[0]));
    }
    if (d.pitch) {
      const [lo, top] = [min(xy.map((q) => q[0])), min(xy.map((q) => q[1]))];
      xy.forEach((q) => ((q[0] += s * d.pitch! - lo), (q[1] -= top)));
    }
  });
  return out;
}

function wired(g: Group, wiring: string | null): Group {
  if (g.source !== "probeinterface") return g;
  // library probes carry no headstage wiring: without a pathway, channels follow contact order
  return { ...g, parts: g.parts.map((p) => ({ ...p, ch: wiring ? [...PATHWAYS[wiring]!] : p.xy.map((_, i) => i) })) };
}

function drawn(g: Group): Drawn {
  const sh = shanks(g);
  return {
    xy: sh.flatMap(([p, idx]) => idx.map((i) => p.xy[i]!)),
    shank: sh.flatMap(([, idx], s) => idx.map(() => String(s))),
    channel: sh.flatMap(([p, idx]) => idx.map((i) => p.ch[i]!)),
    stacked: stacked(xsOf(g)),
  };
}

/** A stacked .prb takes its named pitch unless told otherwise. */
const settled = (g: Group, name: string, d: Dims): Dims => (stacked(xsOf(g)) && d.pitch === null ? { ...d, pitch: pitchOf(name) } : d);

export function layout(g: Group, name: string, d: Dims, wiring: string | null): Layout {
  const guess = measured(g, name), applied = settled(g, name, d);
  const lib = g.source === "probeinterface";
  return {
    ...drawn(wired(shaped(g, applied), wiring)),
    contour: lib && isOwn(applied) ? ((g.parts[0]!.json!.probe_planar_contour as XY[] | undefined) ?? []) : [],
    wirings: lib ? Object.keys(PATHWAYS).filter((w) => name.includes(w.split(">")[0]!)) : [],
    guess, applied,
  };
}

/** probeinterface JSON: a library probe keeps its own fields; a .prb's sites become 5 µm circles, as probeinterface reads them. */
function json(g: Group, radius: number, contours: (XY[] | null)[]): string {
  const probes = g.parts.map(({ json: { probe_planar_contour: _, ...own } = {}, ...p }, k) => ({
    ...(Object.keys(own).length ? own : {
      ndim: 2, si_units: "um", annotations: {}, contact_annotations: {},
      contact_plane_axes: p.xy.map(() => [[1, 0], [0, 1]]), contact_shapes: p.xy.map(() => "circle"),
      contact_shape_params: p.xy.map(() => ({ radius })), contact_ids: p.xy.map((_, i) => String(i)),
    }),
    contact_positions: p.xy,
    ...(contours[k] ? { probe_planar_contour: contours[k] } : {}),
    device_channel_indices: p.ch,
  }));
  return JSON.stringify({ specification: "probeinterface", version: "0.5.0", probes, probe_ids: null }, null, 4) + "\n";
}

/** The probe as laid out: a .prb (by shank for a library probe, by channel group for a .prb) and probeinterface JSON. */
export function files(g: Group, name: string, d: Dims, wiring: string | null): { prb: Out; json: Out } {
  const out = wired(shaped(g, settled(g, name, d)), wiring);
  // write_prb's by_shank groups shanks in sorted id order, sites in contact order
  const groups = out.source === "probeinterface"
    ? [...new Set(out.parts[0]!.shank)].sort().map((s) => {
      const p = out.parts[0]!, idx = p.shank.flatMap((t, i) => (t === s ? [i] : []));
      return { ch: idx.map((i) => p.ch[i]!), xy: idx.map((i) => p.xy[i]!) };
    })
    : out.parts;
  // a library probe's outline fits it only as it came
  const own = out.source === "probeinterface" && isOwn(settled(g, name, d)) ? [(out.parts[0]!.json!.probe_planar_contour as XY[] | undefined) ?? null] : [];
  return { prb: { name: `${name}.prb`, text: writePrb(groups) }, json: { name: `${name}.json`, text: json(out, 5, own) } };
}

/** Each shank's sites (x, y, channel) beside its origin; a channel left out is dead; the outline goes only in the JSON, which the .prb cannot hold. */
export function custom(shankSites: [number, number, number][][], origins: number[], outline: XY[] | null, name: string): { prb: Out; json: Out } {
  const g: Group = {
    source: "file",
    parts: shankSites.map((sites, s) => ({ xy: sites.map(([x, y]): XY => [x + origins[s]!, y]), ch: sites.map((t) => t[2]), shank: sites.map(() => "") })),
  };
  const contours = origins.map((x0) => outline && outline.map(([x, y]): XY => [x + x0, y]));
  return { prb: { name: `${name}.prb`, text: writePrb(g.parts) }, json: { name: `${name}.json`, text: json(g, 6, contours) } };
}

/** A .prb as its file has it, to edit. */
export const opened = (text: string): Drawn => drawn(fromPrb(text, "file"));

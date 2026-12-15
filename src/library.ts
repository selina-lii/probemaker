// The probe catalogs on GitHub, fetched by the browser; the listing is kept, as GitHub's API allows few calls an hour.
import { fromLibrary, fromPrb, type Group, type Probe } from "./probe";

const LIB_TREE = "https://api.github.com/repos/SpikeInterface/probeinterface_library/git/trees/main?recursive=1";
const LIB_RAW = "https://raw.githubusercontent.com/SpikeInterface/probeinterface_library/main/";
const KWIK_TREE = "https://api.github.com/repos/kwikteam/probes/git/trees/master?recursive=1";
const KWIK_RAW = "https://raw.githubusercontent.com/kwikteam/probes/master/";
const CATALOG = "probemaker:catalog";
const FILES = "probemaker:files";
// probeinterface's library: <maker>/<name>/<name>.json, beside its apps and scripts
const LIB_PATH = /^([^./][^/]*)\/([^/]+)\/\2\.json$/;

async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} from ${url}${r.status === 403 ? ": GitHub's hourly limit, try again later" : ""}`);
  return r;
}

const tree = async (url: string): Promise<string[]> => ((await (await get(url)).json()).tree as { path: string }[]).map((t) => t.path);

export async function catalog(refresh = false): Promise<Probe[]> {
  const kept = localStorage.getItem(CATALOG);
  if (kept && !refresh) return JSON.parse(kept);
  const [lib, kwik] = await Promise.all([tree(LIB_TREE), tree(KWIK_TREE)]);
  const all: Probe[] = [
    ...lib.flatMap((p): Probe[] => {
      const m = LIB_PATH.exec(p);
      return m && !["apps", "scripts"].includes(m[1]!) ? [{ source: "probeinterface", maker: m[1]!, name: m[2]! }] : [];
    }),
    ...kwik.filter((p) => p.endsWith(".prb")).map((p): Probe => {
      const cut = p.lastIndexOf("/");
      return { source: "kwikteam", maker: p.slice(0, cut), name: p.slice(cut + 1, -4) };
    }),
  ];
  localStorage.setItem(CATALOG, JSON.stringify(all));
  return all;
}

/** .prb files of the user's own, by name: their text is all a browser keeps of them. */
export const ownFiles = (): Record<string, string> => JSON.parse(localStorage.getItem(FILES) ?? "{}");
export function keepFile(name: string, text: string): Probe {
  localStorage.setItem(FILES, JSON.stringify({ ...ownFiles(), [name]: text }));
  return { source: "file", maker: "your file", name };
}

const loaded = new Map<string, Promise<Group>>();

export function group(p: Probe): Promise<Group> {
  const id = `${p.source}/${p.maker}/${p.name}`;
  if (!loaded.has(id)) {
    const g = p.source === "probeinterface" ? get(`${LIB_RAW}${p.maker}/${p.name}/${p.name}.json`).then((r) => r.json()).then(fromLibrary)
      : p.source === "kwikteam" ? get(KWIK_RAW + encodeURI(`${p.maker}/${p.name}.prb`)).then((r) => r.text()).then((t) => fromPrb(t, "kwikteam"))
      : Promise.resolve(fromPrb(ownFiles()[p.name]!, "file"));
    loaded.set(id, g.catch((e) => (loaded.delete(id), Promise.reject(e))));
  }
  return loaded.get(id)!;
}

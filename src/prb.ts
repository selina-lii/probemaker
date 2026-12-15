// .prb files are Python: read as probeinterface does, literal assignments only, nothing run.
export type Py = number | string | boolean | null | Py[] | Map<Py, Py>;

type Tok = { k: "num" | "str" | "name" | "op" | "nl"; v: string };

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  let depth = 0, i = 0;
  const re = /[ \t\f]+|\\\r?\n|#[^\n]*|\r?\n|([rRbBuU]{0,2})("""|'''|"|')|(\d[\d_]*\.?[\d_]*(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)|(\*\*|\/\/|==|!=|<=|>=|->|[-+*/%()[\]{}:,=.;@<>~&|^])/y;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`unreadable character at ${i}`);
    i = re.lastIndex;
    if (m[2]) {
      const q = m[2];
      let j = i;
      // a backslash escapes the next character, the closing quote included
      while (q.length === 1 ? src[j] !== q : src.slice(j, j + 3) !== q) {
        if (j >= src.length) throw new Error("unterminated string");
        j += src[j] === "\\" ? 2 : 1;
      }
      out.push({ k: "str", v: src.slice(i, j).replace(/\\(.)/g, "$1") });
      i = j + q.length;
    } else if (m[3]) out.push({ k: "num", v: m[3].replace(/_/g, "") });
    else if (m[4]) out.push({ k: "name", v: m[4] });
    else if (m[5]) {
      if ("([{".includes(m[5])) depth++;
      if (")]}".includes(m[5])) depth--;
      out.push({ k: "op", v: m[5] });
    } else if (/\n/.test(m[0]) && !m[0].startsWith("\\") && depth === 0) out.push({ k: "nl", v: "" });
  }
  out.push({ k: "nl", v: "" });
  return out;
}

class Unsupported extends Error {}

/** Each top-level `name = literal`; an assignment of anything else is skipped, as probeinterface skips it. */
export function readPy(src: string): Map<string, Py> {
  const t = tokens(src);
  const found = new Map<string, Py>();
  let at = 0;
  const peek = (v: string) => t[at]?.k === "op" && t[at]!.v === v;
  const take = (v: string) => {
    if (!peek(v)) throw new Unsupported(v);
    at++;
  };
  const items = (close: string, one: () => void) => {
    while (!peek(close)) {
      one();
      if (!peek(",")) break;
      at++;
    }
    take(close);
  };
  const value = (): Py => {
    const tok = t[at++]!;
    if (tok.k === "num") return Number(tok.v);
    if (tok.k === "str") {
      let s = tok.v;
      while (t[at]?.k === "str") s += t[at++]!.v;
      return s;
    }
    if (tok.k === "op" && (tok.v === "-" || tok.v === "+")) {
      const v = value();
      if (typeof v !== "number") throw new Unsupported("sign");
      return tok.v === "-" ? -v : v;
    }
    if (tok.k === "op" && (tok.v === "[" || tok.v === "(")) {
      const list: Py[] = [];
      items(tok.v === "[" ? "]" : ")", () => list.push(value()));
      return list;
    }
    if (tok.k === "op" && tok.v === "{") {
      const map = new Map<Py, Py>(), set: Py[] = [];
      items("}", () => {
        const k = value();
        if (peek(":")) at++, map.set(key(k), value());
        else set.push(k);
      });
      return set.length ? set : map;
    }
    if (tok.k === "name") {
      if (tok.v === "True" || tok.v === "False") return tok.v === "True";
      if (tok.v === "None") return null;
      if (tok.v === "range" || tok.v === "list") {
        take("(");
        const args: Py[] = [];
        items(")", () => args.push(value()));
        if (tok.v === "list") return args[0] ?? [];
        if (!args.every((a) => Number.isInteger(a))) throw new Unsupported("range");
        const [a, b, s] = (args.length === 1 ? [0, args[0], 1] : [args[0], args[1], args[2] ?? 1]) as number[];
        const r: number[] = [];
        for (let x = a!; s! > 0 ? x < b! : x > b!; x += s!) r.push(x);
        return r;
      }
      // np.int64(0) and the like: the literal inside, never the call
      if ((tok.v === "np" || tok.v === "numpy") && peek(".")) {
        at += 2;
        take("(");
        const args: Py[] = [];
        items(")", () => args.push(value()));
        if (!args.length) throw new Unsupported("np");
        return args[0]!;
      }
    }
    throw new Unsupported(tok.v);
  };
  while (at < t.length) {
    const start = at;
    const names: string[] = [];
    while (t[at]?.k === "name" && t[at + 1]?.k === "op" && t[at + 1]!.v === "=") names.push(t[at]!.v), (at += 2);
    if (names.length) {
      try {
        const v = value();
        if (t[at]?.k !== "nl" && !peek(";")) throw new Unsupported("trailing");
        names.forEach((n) => found.set(n, v));
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
      }
    }
    // on to the next logical line
    at = Math.max(at, start + 1);
    while (at < t.length && t[at - 1]!.k !== "nl") at++;
  }
  return found;
}

// dict keys compare by value: 1 and 1.0 are one key, as in Python
const key = (k: Py): Py => (Array.isArray(k) ? JSON.stringify(k) : k);

/** Python's repr of a float, as write_prb prints one. */
export const pyFloat = (v: number) => (Object.is(v, -0) ? "-0.0" : Number.isInteger(v) && Math.abs(v) < 1e16 ? v.toFixed(1) : String(v).replace(/e([+-])(\d)$/, "e$10$2"));

/** probeinterface's write_prb, line for line: one group per entry, channels and their positions. */
export function writePrb(groups: { ch: number[]; xy: [number, number][] }[]): string {
  const body = groups.map((g, i) => [
    `    ${i}:`,
    "        {",
    `           'channels': [${g.ch.join(", ")}],`,
    "           'geometry':  {",
    ...g.ch.map((c, j) => `               ${c}: [${g.xy[j]!.map(pyFloat).join(", ")}],`),
    "           }",
    "       },",
  ]);
  return ["channel_groups = {", ...body.flat(), "}", ""].join("\n");
}

# probemaker

Probe geometry for spike sorting, in the browser: find a probe, re-lay or rewire it, or draw a new one, then save a
`.prb` or a probeinterface `.json`. Nothing to install for users and no server: the page fetches probe files from
GitHub as they are picked.

## Using it

- **Find:** search [probeinterface's library](https://github.com/SpikeInterface/probeinterface_library) and
  [kwikteam/probes](https://github.com/kwikteam/probes) by brand or name. **read .prb…** adds a file of your own.
- **Re-lay:** shank pitch, site spacing, column offset and flip. Empty boxes keep the probe's own values. kwikteam
  draws shanks on top of each other; a NeuroNexus name (`A4x8-5mm-100-200-177`) gives the pitch, else type one.
- **Wire:** a headstage pathway (probeinterface's), else contact order.
- **Draw:** **new geometry from this probe…** opens an editor:
  - sites: drag to move; **+ add** to add by clicking; right-click edits one shank alone;
  - order: click sites in channel order;
  - outline: click corners;
  - undo/redo: ⌘Z / ⇧⌘Z.
- **Save:** **download .prb** / **download .json** in any browser. Chrome and Edge can also **save** straight into a
  folder you choose.

The `.prb` matches probeinterface's `write_prb`: a library probe gets one channel group per shank, a `.prb` keeps its
groups. The `.json` is probeinterface's format, and the only one that keeps an outline.

## Develop

```
npm install
npm run dev      # the page at http://localhost:5173
npm run build    # dist/: static files, servable from anywhere (GitHub Pages included)
```

Inside [neuromap](../neuromap), probemaker is a module (`index.ts` exports `ProbeMaker`). neuromap's `plugins.json`
links this folder in from beside neuromap (or `PROBEMAKER_ROOT`). NeuroPy's spike sorting helper shows it as its
probe geometry branch.

## Check against probeinterface

`test/ref.py` lays out and writes every library and kwikteam probe with probeinterface (Python). `test/parity.mjs`
checks that this code gives the same sites, channels, shanks, dimensions and `.prb` text:

```
python test/ref.py ref.json                    # needs probeinterface; downloads every probe once
npx rolldown src/probe.ts --format esm --file dist-test/probe.mjs
node test/parity.mjs ref.json
```

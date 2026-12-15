// Files in and out through the browser: a file picker, a folder the user grants (Chrome, Edge), else downloads.
import type { Out } from "./probe";

type Dir = { name: string; getFileHandle(name: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(t: string): Promise<void>; close(): Promise<void> }> }> };
const picker = (window as unknown as { showDirectoryPicker?: (o: { mode: string }) => Promise<Dir> }).showDirectoryPicker;

/** Whether this browser can write into a folder; elsewhere saving downloads. */
export const canSaveToFolder = !!picker;

let dir: Dir | null = null;
export const folderName = () => dir?.name ?? null;

export async function chooseFolder(): Promise<string> {
  dir = await picker!({ mode: "readwrite" });
  return dir.name;
}

/** Into the chosen folder, asking for one the first time; the names written. */
export async function saveToFolder(outs: Out[]): Promise<string[]> {
  if (!dir) await chooseFolder();
  for (const o of outs) {
    const w = await (await dir!.getFileHandle(o.name, { create: true })).createWritable();
    await w.write(o.text), await w.close();
  }
  return outs.map((o) => `${dir!.name}/${o.name}`);
}

export function download(o: Out): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([o.text], { type: "text/plain" }));
  a.download = o.name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** A file the user picks, by name and text; null if they cancel. */
export function pickText(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((done) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept });
    input.onchange = async () => {
      const f = input.files?.[0];
      done(f ? { name: f.name, text: await f.text() } : null);
    };
    input.oncancel = () => done(null);
    input.click();
  });
}

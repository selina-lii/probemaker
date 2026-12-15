// A number box: typing is a draft, Enter or leaving the box applies it, Esc puts the value back.
import { useState, type CSSProperties } from "react";

type Props = { value: number | null; onCommit: (v: number | null) => void; min?: number; max?: number; step?: number; placeholder?: string; title?: string; style?: CSSProperties; className?: string };

/** An empty box commits null; a caller that needs a number ignores it and the box shows its value again. */
export function NumField({ value, onCommit, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (text: string) => {
    setDraft(null);
    const v = text.trim() === "" ? null : Number(text);
    if (v === null ? value !== null : Number.isFinite(v) && v !== value) onCommit(v);
  };
  return (
    <input type="number" {...rest} value={draft ?? value ?? ""} onChange={(e) => setDraft(e.target.value)} onBlur={(e) => apply(e.target.value)}
      onKeyDown={(e) => (e.key === "Enter" ? e.currentTarget.blur() : e.key === "Escape" && ((e.currentTarget.value = String(value ?? "")), e.currentTarget.blur()))} />
  );
}

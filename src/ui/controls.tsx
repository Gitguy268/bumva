import { useState, type ReactNode } from 'react';
import { commit, live } from './app.ts';

export function Section({ title, children, open = true, extra }: { title: string; children: ReactNode; open?: boolean; extra?: ReactNode }) {
  const [shown, setShown] = useState(open);
  return (
    <section className="section">
      <header>
        <button className="section-title" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <span className="chevron">{shown ? '▾' : '▸'}</span> {title}
        </button>
        {extra}
      </header>
      {shown && <div className="section-body">{children}</div>}
    </section>
  );
}

/** A slider whose whole drag is one undo step. */
export function Slider({ label, value, min, max, step = 0.01, reset = 0, format, onChange, extra }: {
  label: string; value: number; min: number; max: number; step?: number; reset?: number;
  format?: (v: number) => string; onChange: (v: number) => void; extra?: ReactNode;
}) {
  const change = (v: number) => live(label, () => onChange(v));
  return (
    <div className="row slider">
      <label title="Double-click to reset" onDoubleClick={() => { change(reset); commit(); }}>{label}</label>
      <input
        type="range" aria-label={label} min={min} max={max} step={step} value={value}
        onChange={(e) => change(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      />
      <output>{format ? format(value) : Number(value.toFixed(2))}</output>
      {extra}
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (T | [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="row">
      <label>{label}</label>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => {
          const [v, name] = Array.isArray(o) ? o : [o, o === '' ? 'None' : o];
          return <option key={v} value={v}>{name}</option>;
        })}
      </select>
    </div>
  );
}

export function Color({ label, value, onChange, optional }: { label: string; value: string; onChange: (v: string) => void; optional?: boolean }) {
  const hex = /^#[\da-f]{6}/i.test(value) ? value.slice(0, 7) : '#000000';
  return (
    <div className="row">
      <label>{label}</label>
      <input type="color" aria-label={label} value={hex} onChange={(e) => live(label, () => onChange(e.target.value))} onBlur={commit} />
      {optional && (
        <button className="small" disabled={!value || value === 'transparent'} onClick={() => { live(label, () => onChange('')); commit(); }}>None</button>
      )}
    </div>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="row">
      <label>{label}</label>
      <input type="checkbox" aria-label={label} checked={value} onChange={(e) => onChange(e.target.checked)} />
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

/* Swatches: pick one color from a short row. */
export function Swatches({ label, colors, value, onChange }: { label: string; colors: string[]; value: string; onChange: (color: string) => void }) {
  return (
    <div className="ds-swatches" role="radiogroup" aria-label={label}>
      {colors.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={c} className="ds-swatch" data-selected={c === value || undefined} style={{ ["--swatch" as string]: c }} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

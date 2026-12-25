export default function Slider(props: { id: string; label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; digits?: number; suffix?: string }) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <input id={props.id} type="range" min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <output className="num">{props.value.toFixed(props.digits ?? 2)}{props.suffix ?? ""}</output>
    </div>
  );
}

import { Checkbox, Radio, RadioGroup } from './genesis';

/**
 * The options of one question: a radio for one answer, a checkbox for many. Sits on the page surface.
 * @req FR:reactor/focus/path.options
 */
export function OptionList({ options, multi, value, onChange, label }: { options: string[]; multi: boolean; value: string[]; onChange: (v: string[]) => void; label: string }) {
  if (multi) {
    return (
      <div role="group" aria-label={label} className="rx-ol">
        {options.map((o) => <Checkbox key={o} label={o} checked={value.includes(o)} onChange={(_, d) => onChange(d.checked ? [...value, o] : value.filter((x) => x !== o))} />)}
      </div>
    );
  }
  return (
    <RadioGroup aria-label={label} className="rx-ol" value={value[0] ?? ''} onChange={(_, d) => onChange([d.value])}>
      {options.map((o) => <Radio key={o} value={o} label={o} />)}
    </RadioGroup>
  );
}

/**
 * Every shared component in each of its states, on one page at `#/states`, so a reviewer can look at them side by side in light and dark.
 * It reads no host and holds no state of the app.
 * @req FR:reactor/board-page/look.consistency
 */
import { useState, type ReactNode } from 'react';
import { Button, Checkbox, Input, ProgressBar, Radio, RadioGroup, Select, Spinner, Switch, Textarea, ToggleButton, Dismiss16Regular } from './genesis';
import { Callout, CalloutAction } from './callout';
import { Disclosure } from './disclosure';
import { StatusIcon } from './statusIcon';
import { PresenceDot } from './presence';
import { Avatar } from './chatParts';
import { RxSlider } from './RxSlider';

const Row = ({ name, children }: { name: string; children: ReactNode }) => <section className="rx-states-row" data-component={name}><h3>{name}</h3><div className="rx-states-cells">{children}</div></section>;
const Cell = ({ state, children }: { state: string; children: ReactNode }) => <figure className="rx-states-cell" data-state={state}>{children}<figcaption>{state}</figcaption></figure>;

export function StatesPage() {
  const [on, setOn] = useState(true);
  return (
    <main className="rx-states" aria-label="Component states">
      <h1>Component states</h1>
      {(['primary', 'secondary', 'subtle', 'transparent'] as const).map((a) => (
        <Row key={a} name={`Button ${a}`}>
          <Cell state="normal"><Button appearance={a}>Label</Button></Cell>
          <Cell state="disabled"><Button appearance={a} disabled>Label</Button></Cell>
          <Cell state="loading"><Button appearance={a} icon={<Spinner size="tiny" />} disabled>Working</Button></Cell>
          <Cell state="icon only"><Button appearance={a} className="rx-tbb" aria-label="Close" icon={<Dismiss16Regular />} /></Cell>
        </Row>
      ))}
      <Row name="Toggle button"><Cell state="off"><ToggleButton>Label</ToggleButton></Cell><Cell state="on"><ToggleButton checked>Label</ToggleButton></Cell><Cell state="disabled"><ToggleButton disabled>Label</ToggleButton></Cell></Row>
      <Row name="Callout">
        {(['info', 'warn', 'critical', 'success'] as const).map((t) => <Cell key={t} state={t}><Callout tone={t}><span>Something happened. Here is what is next.</span><CalloutAction onClick={() => undefined}>Act</CalloutAction></Callout></Cell>)}
      </Row>
      <Row name="Status icon">{(['info', 'warning', 'critical', 'success'] as const).map((t) => <Cell key={t} state={t}><StatusIcon tone={t} /></Cell>)}</Row>
      <Row name="Presence">{(['available', 'busy', 'away', 'offline', 'waiting'] as const).map((p) => <Cell key={p} state={p}><PresenceDot state={p as never} /></Cell>)}</Row>
      <Row name="Avatar">{([24, 28, 48] as const).map((n) => <Cell key={n} state={`${n}px`}><Avatar from="reactor" size={n} presence="available" /></Cell>)}</Row>
      <Row name="Input"><Cell state="empty"><Input placeholder="Placeholder" aria-label="Empty" /></Cell><Cell state="filled"><Input defaultValue="Value" aria-label="Filled" /></Cell><Cell state="disabled"><Input disabled defaultValue="Value" aria-label="Disabled" /></Cell><Cell state="error"><Input aria-invalid defaultValue="Bad" aria-label="Error" /></Cell></Row>
      <Row name="Textarea"><Cell state="empty"><Textarea placeholder="Placeholder" aria-label="Empty text" /></Cell></Row>
      <Row name="Select"><Cell state="normal"><Select aria-label="Normal"><option>One</option><option>Two</option></Select></Cell><Cell state="disabled"><Select disabled aria-label="Disabled select"><option>One</option></Select></Cell></Row>
      <Row name="Switch"><Cell state={on ? 'on' : 'off'}><Switch checked={on} onChange={(_, d) => setOn(d.checked)} aria-label="Switch" /></Cell><Cell state="disabled"><Switch disabled aria-label="Disabled switch" /></Cell></Row>
      <Row name="Checkbox and radio"><Cell state="unchecked"><Checkbox label="Option" /></Cell><Cell state="checked"><Checkbox label="Option" checked /></Cell><Cell state="radio"><RadioGroup defaultValue="a"><Radio value="a" label="A" /><Radio value="b" label="B" /></RadioGroup></Cell></Row>
      <Row name="Slider"><Cell state="normal"><RxSlider min={0} max={100} value={40} label="Slider" onChange={() => undefined} onCommit={() => undefined} /></Cell><Cell state="disabled"><RxSlider min={0} max={100} value={40} label="Disabled slider" disabled onChange={() => undefined} onCommit={() => undefined} /></Cell></Row>
      <Row name="Progress"><Cell state="half"><ProgressBar value={0.5} aria-label="Half" /></Cell><Cell state="working"><ProgressBar aria-label="Working" /></Cell></Row>
      <Row name="Disclosure"><Cell state="closed"><Disclosure label="Details">Body</Disclosure></Cell><Cell state="open"><Disclosure label="Details" defaultOpen>Body</Disclosure></Cell></Row>
      <Row name="Loading and empty"><Cell state="loading"><Spinner size="tiny" label="Loading" /></Cell><Cell state="empty"><p className="rx-note">Nothing here yet.</p></Cell><Cell state="error"><p className="rx-setup-fail">The request did not finish. Try again.</p></Cell></Row>
    </main>
  );
}

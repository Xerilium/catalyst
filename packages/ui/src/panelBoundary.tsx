/**
 * Keeps a render error inside its panel: the owner sees a plain card with a way to try again, never a blank window.
 * @req FR:reactor/board-page/state.crash
 */
import { Component, type ReactNode } from 'react';
import { Button, ErrorCircle24Regular } from './genesis';
import { S } from './strings';

interface Props { children: ReactNode; /** The whole page: offers a reload as well as a retry. */ page?: boolean }
interface State { failed: boolean; run: number }

export class PanelBoundary extends Component<Props, State> {
  override state: State = { failed: false, run: 0 };
  static getDerivedStateFromError(): Partial<State> { return { failed: true }; }
  override componentDidCatch(e: unknown): void { console.error('Reactor panel crashed', e); }
  private retry = () => this.setState((s) => ({ failed: false, run: s.run + 1 }));
  override render(): ReactNode {
    if (!this.state.failed) return <Retry key={this.state.run}>{this.props.children}</Retry>;
    return (
      <div className="rx-hero rx-herr rx-crash" role="alert" data-testid="panel-crash">
        <ErrorCircle24Regular className="rx-big" />
        <h2>{S.crashTitle}</h2>
        <p>{this.props.page ? S.crashPage : S.crashPanel}</p>
        <div className="rx-acts">
          <Button appearance="primary" onClick={this.retry}>{S.crashRetry}</Button>
          {this.props.page && <Button onClick={() => window.location.reload()}>{S.crashReload}</Button>}
        </div>
      </div>
    );
  }
}
/** A fresh mount after each retry, so a panel that broke on bad state starts clean. */
function Retry({ children }: { children: ReactNode }) { return <>{children}</>; }

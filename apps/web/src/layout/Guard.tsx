// A render error in one part of the screen replaces that part with a plain message instead of blanking the page.
// The plan is untouched: it stays saved and encrypted in this browser, and the other panels keep working.
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** What this part of the screen is, for the message: "The summary", "The topic list". */
  area: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class Guard extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[planner] ${this.props.area} failed to draw`, error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <section className="card guard" role="alert" data-testid="guard" data-area={this.props.area}>
        <h3>{this.props.area} could not be shown</h3>
        <p>
          Your plan is safe: it is still saved and encrypted in this browser, and the rest of the screen still
          works.
        </p>
        <p className="muted">
          Details: <code>{error.message}</code>
        </p>
        <button
          type="button"
          className="btn secondary"
          onClick={() => this.setState({ error: null })}
          data-action="guard-retry"
        >
          Try again
        </button>
      </section>
    );
  }
}

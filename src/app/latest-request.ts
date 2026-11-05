/** Tracks a single UI request so late responses cannot replace a newer product or quote. */
export class LatestRequest {
  private current: AbortController | null = null;

  begin() {
    this.cancel();
    const controller = new AbortController();
    this.current = controller;
    return {signal:controller.signal,isCurrent:()=>this.current===controller&&!controller.signal.aborted};
  }

  cancel() {
    this.current?.abort();
    this.current=null;
  }
}

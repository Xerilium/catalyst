/** Keeps the computer awake while Auto-sweep is on; the screen may still turn off. */
export interface AwakeOptions {
  blocker: { start(type: 'prevent-app-suspension'): number; stop(id: number): void };
  /** Auto-sweep is on and not paused. */
  want(): boolean;
  log(event: string): void;
}

/**
 * Holds one block on system sleep while it is wanted, on power or on battery.
 * @req FR:reactor/app/host.awake
 * @req FR:reactor/app/host.awake.release
 */
export function createAwake(o: AwakeOptions): { update(): void } {
  let id: number | undefined;
  return {
    update() {
      const on = o.want();
      if (on === (id !== undefined)) return;
      if (on) id = o.blocker.start('prevent-app-suspension');
      else { o.blocker.stop(id!); id = undefined; }
      o.log(on ? 'app.awake.on' : 'app.awake.off');
    },
  };
}

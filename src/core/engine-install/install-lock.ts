/**
 * The one lock of the tool installs and the model downloads: one download at a time. Eva's own
 * update also waits for it, as a restart would leave a tool half installed (#565).
 */
export class InstallLock {
  private held: boolean;

  constructor() {
    this.held = false;
  }

  get taken(): boolean {
    return this.held;
  }

  /** Takes the lock. False when another install or download holds it. */
  take(): boolean {
    if (this.held) return false;
    this.held = true;
    return true;
  }

  release(): void {
    this.held = false;
  }
}

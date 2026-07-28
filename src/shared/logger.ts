export type OperationalEvent = {
  event: string;
  durationMs?: number;
  provider?: string;
  pagesInspected?: number;
  cacheHit?: boolean;
  resultBytes?: number;
  errorCode?: string;
};

export class Logger {
  constructor(private readonly verbose: boolean) {}

  log(event: OperationalEvent): void {
    if (!this.verbose) return;
    process.stderr.write(
      `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`,
    );
  }
}

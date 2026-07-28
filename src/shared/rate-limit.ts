import { RadarError } from "./errors.js";

export class DomainRateLimiter {
  private readonly requests = new Map<string, number[]>();

  constructor(
    private readonly requestsPerMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  consume(hostname: string): void {
    const cutoff = this.now() - 60_000;
    const recent = (this.requests.get(hostname) ?? []).filter(
      (timestamp) => timestamp > cutoff,
    );
    if (recent.length >= this.requestsPerMinute) {
      throw new RadarError(
        "PROVIDER_FAILED",
        `Request limit reached for ${hostname}.`,
        {
          retryable: true,
          suggestions: ["Retry after one minute", "Use a smaller audit depth"],
        },
      );
    }
    recent.push(this.now());
    this.requests.set(hostname, recent);
  }
}

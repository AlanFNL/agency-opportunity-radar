import { describe, expect, it } from "vitest";

import { DomainRateLimiter } from "../../src/shared/rate-limit.js";

describe("DomainRateLimiter", () => {
  it("limits each domain independently within a rolling minute", () => {
    let now = 10_000;
    const limiter = new DomainRateLimiter(2, () => now);
    limiter.consume("a.example");
    limiter.consume("a.example");
    expect(() => limiter.consume("a.example")).toThrow(
      /Request limit reached/,
    );
    expect(() => limiter.consume("b.example")).not.toThrow();
    now += 60_001;
    expect(() => limiter.consume("a.example")).not.toThrow();
  });
});

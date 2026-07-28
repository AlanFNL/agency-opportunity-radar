import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SafeHttpClient } from "../../src/shared/http.js";
import { testConfig } from "../helpers/config.js";
import {
  startFixtureServer,
  type FixtureServer,
} from "../helpers/fixture-server.js";

describe("SafeHttpClient", () => {
  let site: FixtureServer;

  beforeAll(async () => {
    site = await startFixtureServer();
  });

  afterAll(async () => {
    await site.close();
  });

  it("follows and records bounded redirects", async () => {
    const client = new SafeHttpClient(testConfig());
    const response = await client.get(`${site.origin}/__redirect`);
    expect(response.status).toBe(200);
    expect(response.finalUrl).toBe(`${site.origin}/healthy/`);
    expect(response.redirects).toEqual([`${site.origin}/healthy/`]);
  });

  it("blocks local destinations by default", async () => {
    const client = new SafeHttpClient(
      testConfig({ allowPrivateNetwork: false }),
    );
    await expect(client.get(`${site.origin}/healthy/`)).rejects.toMatchObject({
      code: "PRIVATE_NETWORK_BLOCKED",
    });
  });

  it("enforces the response-size limit", async () => {
    const client = new SafeHttpClient(
      testConfig({ maxResponseBytes: 100 }),
    );
    await expect(client.get(`${site.origin}/__large`)).rejects.toMatchObject({
      code: "RESPONSE_TOO_LARGE",
    });
  });

  it("turns request timeouts into stable errors", async () => {
    const client = new SafeHttpClient(testConfig({ requestTimeoutMs: 30 }));
    await expect(client.get(`${site.origin}/__slow`)).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
      retryable: true,
    });
  });

  it("distinguishes caller cancellation from a timeout", async () => {
    const client = new SafeHttpClient(testConfig({ requestTimeoutMs: 1_000 }));
    const controller = new AbortController();
    const request = client.get(`${site.origin}/__slow`, {
      signal: controller.signal,
    });
    controller.abort();
    await expect(request).rejects.toMatchObject({
      code: "REQUEST_CANCELLED",
      retryable: false,
    });
  });
});

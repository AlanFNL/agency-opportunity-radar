import type { LookupFunction } from "node:net";

import { Agent, fetch } from "undici";

import type { RadarConfig } from "../config.js";
import { RadarError } from "./errors.js";
import type { AddressResolver } from "./urls.js";
import { redactUrl, resolveAndValidateUrl } from "./urls.js";

export type SafeHttpResponse = {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string;
  headers: Record<string, string>;
  body: Uint8Array;
  fetchedAt: string;
  redirects: string[];
};

export interface HttpClient {
  get(
    url: string,
    options?: { signal?: AbortSignal; accept?: string },
  ): Promise<SafeHttpResponse>;
}

function combineSignals(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return callerSignal
    ? AbortSignal.any([timeout, callerSignal])
    : timeout;
}

async function readBoundedBody(
  response: Awaited<ReturnType<typeof fetch>>,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > maxBytes) {
    await response.body?.cancel();
    throw new RadarError(
      "RESPONSE_TOO_LARGE",
      `Response declares ${declaredLength} bytes; the limit is ${maxBytes}.`,
    );
  }
  if (!response.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    const bytes =
      chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBuffer);
    total += bytes.byteLength;
    if (total > maxBytes) {
      throw new RadarError(
        "RESPONSE_TOO_LARGE",
        `Response exceeded the ${maxBytes}-byte limit.`,
      );
    }
    chunks.push(bytes);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export class SafeHttpClient implements HttpClient {
  constructor(
    private readonly config: RadarConfig,
    private readonly resolver?: AddressResolver,
  ) {}

  async get(
    rawUrl: string,
    options: { signal?: AbortSignal; accept?: string } = {},
  ): Promise<SafeHttpResponse> {
    let currentUrl = rawUrl;
    const redirects: string[] = [];
    for (let redirectCount = 0; ; redirectCount += 1) {
      if (redirectCount > this.config.maxRedirects) {
        throw new RadarError(
          "TOO_MANY_REDIRECTS",
          `The request exceeded ${this.config.maxRedirects} redirects.`,
        );
      }
      const { url, addresses } = await resolveAndValidateUrl(currentUrl, {
        allowPrivateNetwork: this.config.allowPrivateNetwork,
        ...(this.resolver ? { resolver: this.resolver } : {}),
      });
      const allowed = new Map(
        addresses.map((entry) => [entry.address, entry.family]),
      );
      const lookup: LookupFunction = ((
        _hostname: string,
        lookupOptions: { all?: boolean },
        callback: (
          error: NodeJS.ErrnoException | null,
          address:
            | string
            | Array<{ address: string; family: number }>,
          family?: number,
        ) => void,
      ) => {
        const entries = [...allowed].map(([address, family]) => ({
          address,
          family,
        }));
        if (lookupOptions.all) callback(null, entries);
        else {
          const first = entries[0];
          if (!first) {
            callback(
              Object.assign(new Error("No validated address"), {
                code: "ENOTFOUND",
              }),
              "",
              0,
            );
          } else {
            callback(null, first.address, first.family);
          }
        }
      }) as LookupFunction;
      const dispatcher = new Agent({ connect: { lookup } });
      try {
        const response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          dispatcher,
          signal: combineSignals(this.config.requestTimeoutMs, options.signal),
          headers: {
            "user-agent": this.config.userAgent,
            accept:
              options.accept ??
              "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.1",
          },
        });
        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.has("location")
        ) {
          await response.body?.cancel();
          currentUrl = new URL(
            response.headers.get("location")!,
            url,
          ).toString();
          redirects.push(redactUrl(currentUrl));
          continue;
        }
        const body = await readBoundedBody(
          response,
          this.config.maxResponseBytes,
        );
        return {
          requestedUrl: redactUrl(rawUrl),
          finalUrl: redactUrl(url.toString()),
          status: response.status,
          contentType: response.headers.get("content-type") ?? "",
          headers: Object.fromEntries(response.headers.entries()),
          body,
          fetchedAt: new Date().toISOString(),
          redirects,
        };
      } catch (error) {
        if (error instanceof RadarError) throw error;
        if (options.signal?.aborted) {
          throw new RadarError(
            "REQUEST_CANCELLED",
            `Request was cancelled for ${redactUrl(currentUrl)}.`,
            { retryable: false, cause: error },
          );
        }
        if (
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError")
        ) {
          throw new RadarError(
            "REQUEST_TIMEOUT",
            `Request timed out for ${redactUrl(currentUrl)}.`,
            { retryable: true, cause: error },
          );
        }
        throw new RadarError(
          "PAGE_BLOCKED",
          `Could not fetch ${redactUrl(currentUrl)}.`,
          {
            retryable: false,
            cause: error,
            suggestions: [
              "Audit a specific public page",
              "Continue with non-browser checks",
            ],
          },
        );
      } finally {
        await dispatcher.close();
      }
    }
  }
}

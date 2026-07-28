import { load, type CheerioAPI } from "cheerio";
import robotsParserPackage from "robots-parser";

import type { RadarConfig } from "../config.js";
import type { Evidence } from "../domain/evidence.js";
import type {
  CheckFailure,
  PageObservation,
} from "../domain/opportunity.js";
import { RadarError } from "../shared/errors.js";
import type { HttpClient, SafeHttpResponse } from "../shared/http.js";
import { createId } from "../shared/id.js";
import { DomainRateLimiter } from "../shared/rate-limit.js";
import {
  normalizeUrl,
  redactUrl,
  sameSite,
} from "../shared/urls.js";

type RobotsRules = {
  isAllowed(url: string, userAgent?: string): boolean | undefined;
  getSitemaps(): string[];
};

const parseRobots = robotsParserPackage as unknown as (
  url: string,
  contents: string,
) => RobotsRules;

export type CrawledPage = {
  observation: PageObservation;
  html: string;
  $: CheerioAPI;
};

export type CrawlResult = {
  pages: CrawledPage[];
  evidence: Evidence[];
  failures: CheckFailure[];
  limitations: string[];
};

function responseText(response: SafeHttpResponse): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(response.body);
}

function failureFromError(error: unknown, url: string): CheckFailure {
  if (error instanceof RadarError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      url: redactUrl(url),
    };
  }
  return {
    code: "PAGE_BLOCKED",
    message: "The page could not be inspected.",
    retryable: false,
    url: redactUrl(url),
  };
}

function isLikelyHtml(response: SafeHttpResponse): boolean {
  if (
    response.contentType.includes("text/html") ||
    response.contentType.includes("application/xhtml+xml")
  ) {
    return true;
  }
  const prefix = responseText(response).trimStart().slice(0, 100).toLowerCase();
  return prefix.startsWith("<!doctype html") || prefix.startsWith("<html");
}

function isSafeCrawlPath(url: URL): boolean {
  return !/(?:^|\/)(?:admin|cart|checkout|login|logout|signin|signout)(?:\/|$)/i.test(
    url.pathname,
  );
}

export class BoundedCrawler {
  private readonly limiter: DomainRateLimiter;

  constructor(
    private readonly http: HttpClient,
    private readonly config: RadarConfig,
  ) {
    this.limiter = new DomainRateLimiter(config.requestsPerMinute);
  }

  private async fetch(
    url: string,
    signal?: AbortSignal,
  ): Promise<SafeHttpResponse> {
    this.limiter.consume(new URL(url).hostname);
    return this.http.get(url, signal ? { signal } : {});
  }

  async crawl(
    startUrl: string,
    options: {
      maxPages: number;
      maxDepth?: number;
      signal?: AbortSignal;
    },
  ): Promise<CrawlResult> {
    const rootUrl = normalizeUrl(startUrl);
    const root = new URL(rootUrl);
    const robotsUrl = new URL("/robots.txt", root).toString();
    const evidence: Evidence[] = [];
    const failures: CheckFailure[] = [];
    const limitations: string[] = [];
    let robots = parseRobots(robotsUrl, "");

    try {
      const robotsResponse = await this.fetch(robotsUrl, options.signal);
      const robotsBody =
        robotsResponse.status < 400 ? responseText(robotsResponse) : "";
      robots = parseRobots(robotsUrl, robotsBody);
      evidence.push({
        id: createId("evidence"),
        kind: "http",
        sourceUrl: redactUrl(robotsUrl),
        observedAt: robotsResponse.fetchedAt,
        summary:
          robotsResponse.status < 400
            ? "robots.txt was available."
            : `robots.txt returned HTTP ${robotsResponse.status}.`,
        value: robotsResponse.status,
        unit: "HTTP status",
        status: "observed",
      });
    } catch (error) {
      failures.push(failureFromError(error, robotsUrl));
      limitations.push(
        "robots.txt could not be retrieved; crawling continued conservatively.",
      );
    }

    if (robots.isAllowed(rootUrl, this.config.userAgent) === false) {
      throw new RadarError(
        "ROBOTS_DISALLOWED",
        "robots.txt disallows crawling the supplied website.",
        { suggestions: ["Audit a page the site explicitly allows"] },
      );
    }

    const sitemapCandidates = [
      ...robots.getSitemaps(),
      new URL("/sitemap.xml", root).toString(),
    ];
    const sitemapUrl = [...new Set(sitemapCandidates)][0];
    if (sitemapUrl) {
      try {
        const sitemapResponse = await this.fetch(sitemapUrl, options.signal);
        evidence.push({
          id: createId("evidence"),
          kind: "http",
          sourceUrl: redactUrl(sitemapUrl),
          observedAt: sitemapResponse.fetchedAt,
          summary:
            sitemapResponse.status < 400
              ? "A sitemap endpoint was available."
              : `The sitemap endpoint returned HTTP ${sitemapResponse.status}.`,
          value: sitemapResponse.status,
          unit: "HTTP status",
          status: "observed",
        });
      } catch (error) {
        failures.push(failureFromError(error, sitemapUrl));
      }
    }

    const pages: CrawledPage[] = [];
    const queued = new Set<string>([rootUrl]);
    const queue = [{ url: rootUrl, depth: 0 }];
    const maxDepth = options.maxDepth ?? 2;
    let depthLimitReached = false;
    let effectiveRoot = rootUrl;

    while (queue.length > 0 && pages.length < options.maxPages) {
      if (options.signal?.aborted) break;
      const next = queue.shift();
      if (!next) break;
      const { url, depth } = next;
      if (robots.isAllowed(url, this.config.userAgent) === false) {
        evidence.push({
          id: createId("evidence"),
          kind: "http",
          sourceUrl: redactUrl(url),
          observedAt: new Date().toISOString(),
          summary: "robots.txt disallows this page.",
          value: false,
          status: "unavailable",
        });
        continue;
      }
      let response: SafeHttpResponse;
      try {
        response = await this.fetch(url, options.signal);
      } catch (error) {
        if (
          error instanceof RadarError &&
          (error.code === "PRIVATE_NETWORK_BLOCKED" ||
            error.code === "INVALID_URL")
        ) {
          throw error;
        }
        failures.push(failureFromError(error, url));
        continue;
      }

      evidence.push({
        id: createId("evidence"),
        kind: "http",
        sourceUrl: response.finalUrl,
        observedAt: response.fetchedAt,
        summary: `Page returned HTTP ${response.status}.`,
        value: response.status,
        unit: "HTTP status",
        status: "observed",
      });
      if (!isLikelyHtml(response)) {
        limitations.push(
          `${response.finalUrl} was not HTML and was not inspected for page signals.`,
        );
        continue;
      }
      const html = responseText(response);
      const $ = load(html);
      const observation: PageObservation = {
        url: response.finalUrl,
        statusCode: response.status,
        contentType: response.contentType,
        ...($("title").first().text().trim()
          ? { title: $("title").first().text().trim().slice(0, 500) }
          : {}),
        fetchedAt: response.fetchedAt,
        byteLength: response.body.byteLength,
      };
      pages.push({ observation, html, $ });
      if (pages.length === 1) effectiveRoot = response.finalUrl;

      if (response.status >= 400) continue;
      $("a[href]").each((_index, element) => {
        const href = $(element).attr("href");
        if (!href || /^(?:mailto|tel|javascript|data):/i.test(href)) return;
        try {
          const normalized = normalizeUrl(href, response.finalUrl);
          const parsed = new URL(normalized);
          if (
            sameSite(normalized, effectiveRoot) &&
            isSafeCrawlPath(parsed) &&
            !queued.has(normalized)
          ) {
            queued.add(normalized);
            if (depth < maxDepth) {
              queue.push({ url: normalized, depth: depth + 1 });
            } else {
              depthLimitReached = true;
            }
          }
        } catch {
          // Invalid links are handled by a detector using the original attribute.
        }
      });
    }

    if (queue.length > 0) {
      limitations.push(
        `The crawl stopped at the ${options.maxPages}-page audit limit.`,
      );
    }
    if (depthLimitReached) {
      limitations.push(
        `The crawl did not follow links beyond depth ${maxDepth}.`,
      );
    }
    if (pages.length <= 1) {
      limitations.push(
        "Only one HTML page was inspected; site-wide conclusions have lower confidence.",
      );
    }
    return { pages, evidence, failures, limitations };
  }
}

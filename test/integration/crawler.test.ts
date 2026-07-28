import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BoundedCrawler } from "../../src/audit/crawler.js";
import { detectSignals } from "../../src/audit/detectors.js";
import type { AgencyProfile } from "../../src/domain/agency.js";
import { SafeHttpClient } from "../../src/shared/http.js";
import { testConfig } from "../helpers/config.js";
import {
  startFixtureServer,
  type FixtureServer,
} from "../helpers/fixture-server.js";

const profile: AgencyProfile = {
  id: "agency_fixture",
  name: "Fixture Agency",
  services: [
    {
      id: "web",
      name: "Web optimization",
      description: "SEO, conversion, performance and web development",
      capabilities: ["technical SEO", "conversion UX", "performance"],
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("fixture-based crawling and detection", () => {
  let site: FixtureServer;
  let crawler: BoundedCrawler;

  beforeAll(async () => {
    site = await startFixtureServer();
    const config = testConfig();
    crawler = new BoundedCrawler(new SafeHttpClient(config), config);
  });

  afterAll(async () => {
    await site.close();
  });

  it("finds the initial metadata signals with evidence", async () => {
    const crawl = await crawler.crawl(`${site.origin}/missing-metadata/`, {
      maxPages: 2,
    });
    const detection = detectSignals({
      crawl,
      profile,
      requestedServiceIds: ["web"],
      now: "2026-07-27T12:00:00.000Z",
    });
    const titles = detection.signals.map((signal) => signal.title);
    expect(titles).toContain("Missing page title");
    expect(titles).toContain("Missing meta description");
    expect(titles).toContain("Missing canonical URL");
    const evidenceIds = new Set(
      [...crawl.evidence, ...detection.evidence].map((item) => item.id),
    );
    expect(
      detection.signals.every((signal) =>
        signal.evidenceIds.every((id) => evidenceIds.has(id)),
      ),
    ).toBe(true);
  });

  it("detects noindex, conversion, placeholder, mobile, and privacy issues", async () => {
    const fixtures = [
      ["noindex", "Page is marked noindex"],
      ["conversion-gap", "No clear primary action found"],
      ["placeholder", "Placeholder content is publicly visible"],
      ["mobile-issues", "Mobile viewport is not declared"],
      ["form-no-privacy", "Form found without visible privacy link"],
    ] as const;
    for (const [fixture, expectedTitle] of fixtures) {
      const crawl = await crawler.crawl(`${site.origin}/${fixture}/`, {
        maxPages: 1,
      });
      const detection = detectSignals({
        crawl,
        profile,
        requestedServiceIds: ["web"],
        now: "2026-07-27T12:00:00.000Z",
      });
      expect(
        detection.signals.map((signal) => signal.title),
        fixture,
      ).toContain(expectedTitle);
    }
  });

  it("observes broken internal destinations within the page bound", async () => {
    const crawl = await crawler.crawl(`${site.origin}/broken-link/`, {
      maxPages: 2,
    });
    const detection = detectSignals({
      crawl,
      profile,
      requestedServiceIds: ["web"],
      now: "2026-07-27T12:00:00.000Z",
    });
    expect(crawl.pages.map((page) => page.observation.statusCode)).toContain(
      404,
    );
    expect(detection.signals.map((signal) => signal.title)).toContain(
      "Crawled internal page is broken",
    );
  });

  it("respects robots.txt and does not inspect blocked content", async () => {
    await expect(
      crawler.crawl(`${site.origin}/blocked/`, { maxPages: 1 }),
    ).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
  });

  it("enforces crawl depth independently from the page-count bound", async () => {
    const crawl = await crawler.crawl(`${site.origin}/healthy/`, {
      maxPages: 10,
      maxDepth: 0,
    });
    expect(crawl.pages).toHaveLength(1);
    expect(crawl.limitations.join(" ")).toContain("beyond depth 0");
  });
});

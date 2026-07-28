import type { AgencyProfile } from "../domain/agency.js";
import type { Evidence } from "../domain/evidence.js";
import type { Signal, SignalCategory } from "../domain/opportunity.js";
import { createId } from "../shared/id.js";
import { normalizeUrl, redactUrl } from "../shared/urls.js";
import type { CrawlResult, CrawledPage } from "./crawler.js";

type DetectorContext = {
  crawl: CrawlResult;
  profile: AgencyProfile;
  requestedServiceIds: string[];
  now: string;
};

export type DetectionResult = {
  evidence: Evidence[];
  signals: Signal[];
};

const categoryTerms: Record<SignalCategory, string[]> = {
  performance: ["performance", "speed", "development", "web", "frontend"],
  technical_seo: ["seo", "search", "technical", "development", "web"],
  content: ["content", "copy", "seo", "search"],
  conversion: ["conversion", "cro", "ux", "copy", "web", "design"],
  accessibility: ["accessibility", "a11y", "ux", "development", "web"],
  maintenance: ["maintenance", "development", "web", "support", "engineering"],
};

export function matchingServiceIds(
  category: SignalCategory,
  profile: AgencyProfile,
  requestedServiceIds: string[],
): string[] {
  const requested = new Set(
    requestedServiceIds.length
      ? requestedServiceIds
      : profile.services.map((service) => service.id),
  );
  const terms = categoryTerms[category];
  return profile.services
    .filter((service) => requested.has(service.id))
    .filter((service) => {
      const text = [
        service.name,
        service.description,
        ...service.capabilities,
      ]
        .join(" ")
        .toLowerCase();
      return terms.some((term) => text.includes(term));
    })
    .map((service) => service.id);
}

function addFinding(
  result: DetectionResult,
  context: DetectorContext,
  finding: {
    page: CrawledPage;
    category: SignalCategory;
    title: string;
    description: string;
    evidenceSummary: string;
    evidenceValue: string | number | boolean;
    severity: Signal["severity"];
    confidence: number;
    selector?: string;
    remediationHint?: string;
  },
): void {
  const evidenceId = createId("evidence");
  result.evidence.push({
    id: evidenceId,
    kind: "html",
    sourceUrl: finding.page.observation.url,
    observedAt: finding.page.observation.fetchedAt,
    summary: finding.evidenceSummary,
    value: finding.evidenceValue,
    ...(finding.selector ? { selector: finding.selector } : {}),
    status: "observed",
  });
  result.signals.push({
    id: createId("signal"),
    category: finding.category,
    title: finding.title,
    description: finding.description,
    severity: finding.severity,
    confidence: finding.confidence,
    serviceIds: matchingServiceIds(
      finding.category,
      context.profile,
      context.requestedServiceIds,
    ),
    evidenceIds: [evidenceId],
    ...(finding.remediationHint
      ? { remediationHint: finding.remediationHint }
      : {}),
  });
}

function detectMetadata(
  page: CrawledPage,
  context: DetectorContext,
  result: DetectionResult,
): void {
  const { $ } = page;
  const title = $("title").first().text().trim();
  if (!title) {
    addFinding(result, context, {
      page,
      category: "technical_seo",
      title: "Missing page title",
      description: "The inspected page has no non-empty HTML title.",
      evidenceSummary: "No non-empty <title> element was found.",
      evidenceValue: false,
      selector: "title",
      severity: 4,
      confidence: 0.99,
      remediationHint: "Add a unique, descriptive title for this page.",
    });
  }
  const description = $('meta[name="description" i]').attr("content")?.trim();
  if (!description) {
    addFinding(result, context, {
      page,
      category: "technical_seo",
      title: "Missing meta description",
      description: "The inspected page has no non-empty meta description.",
      evidenceSummary: "No non-empty meta description was found.",
      evidenceValue: false,
      selector: 'meta[name="description"]',
      severity: 3,
      confidence: 0.99,
      remediationHint: "Add a page-specific meta description.",
    });
  }
  const canonical = $('link[rel~="canonical" i]').attr("href")?.trim();
  if (!canonical) {
    addFinding(result, context, {
      page,
      category: "technical_seo",
      title: "Missing canonical URL",
      description: "The inspected page does not declare a canonical URL.",
      evidenceSummary: "No canonical link element was found.",
      evidenceValue: false,
      selector: 'link[rel="canonical"]',
      severity: 2,
      confidence: 0.99,
      remediationHint: "Declare the preferred absolute URL with rel=canonical.",
    });
  }
  const robots = $('meta[name="robots" i]').attr("content")?.toLowerCase() ?? "";
  if (robots.split(/[,\s]+/).includes("noindex")) {
    addFinding(result, context, {
      page,
      category: "technical_seo",
      title: "Page is marked noindex",
      description:
        "A robots meta directive tells search engines not to index this public page.",
      evidenceSummary: `Robots meta content includes noindex: ${robots.slice(0, 200)}`,
      evidenceValue: "noindex",
      selector: 'meta[name="robots"]',
      severity: 5,
      confidence: 0.99,
      remediationHint:
        "Confirm this is intentional before removing the noindex directive.",
    });
  }
}

function detectStructure(
  page: CrawledPage,
  context: DetectorContext,
  result: DetectionResult,
): void {
  const h1Count = page.$("h1").length;
  if (h1Count !== 1) {
    addFinding(result, context, {
      page,
      category: "content",
      title: h1Count === 0 ? "Missing primary heading" : "Multiple primary headings",
      description:
        h1Count === 0
          ? "The page has no H1 heading."
          : `The page has ${h1Count} H1 headings, weakening structural clarity.`,
      evidenceSummary: `H1 element count: ${h1Count}.`,
      evidenceValue: h1Count,
      selector: "h1",
      severity: h1Count === 0 ? 3 : 2,
      confidence: 0.98,
      remediationHint: "Use one descriptive primary heading per page.",
    });
  }
}

function detectMobileAndPerformance(
  page: CrawledPage,
  context: DetectorContext,
  result: DetectionResult,
): void {
  if (!page.$('meta[name="viewport" i]').length) {
    addFinding(result, context, {
      page,
      category: "performance",
      title: "Mobile viewport is not declared",
      description:
        "The page does not declare a viewport, which can cause poor mobile scaling.",
      evidenceSummary: "No viewport meta element was found.",
      evidenceValue: false,
      selector: 'meta[name="viewport"]',
      severity: 4,
      confidence: 0.99,
      remediationHint:
        'Add a viewport declaration such as width=device-width, initial-scale=1.',
    });
  }
  const blockingScripts = page.$(
    "head script[src]:not([async]):not([defer]):not([type='module'])",
  ).length;
  if (blockingScripts >= 3) {
    addFinding(result, context, {
      page,
      category: "performance",
      title: "Multiple parser-blocking scripts",
      description: `${blockingScripts} external scripts in the document head lack async, defer, or module loading.`,
      evidenceSummary: `Parser-blocking head script count: ${blockingScripts}.`,
      evidenceValue: blockingScripts,
      selector: "head script[src]",
      severity: blockingScripts >= 6 ? 4 : 3,
      confidence: 0.92,
      remediationHint:
        "Measure their impact, then defer, split, or remove non-critical scripts.",
    });
  }
  page.$("img[src]").each((_index, element) => {
    const image = page.$(element);
    const width = Number(image.attr("width") ?? 0);
    const height = Number(image.attr("height") ?? 0);
    if (
      (width >= 1_600 || height >= 1_600) &&
      image.attr("loading")?.toLowerCase() !== "lazy"
    ) {
      const source = image.attr("src") ?? "";
      addFinding(result, context, {
        page,
        category: "performance",
        title: "Large declared image loads eagerly",
        description:
          "An image with large declared dimensions is not marked for lazy loading. Transfer size was not measured.",
        evidenceSummary: `Image declares ${width || "unknown"}×${height || "unknown"} pixels without loading=lazy.`,
        evidenceValue: `${width}x${height}`,
        selector: source ? `img[src="${source.slice(0, 200)}"]` : "img[src]",
        severity: 2,
        confidence: 0.75,
        remediationHint:
          "Measure the image transfer size and serve responsive, compressed variants.",
      });
      return false;
    }
    return;
  });
}

function detectConversion(
  page: CrawledPage,
  context: DetectorContext,
  result: DetectionResult,
  allPages: CrawledPage[],
): void {
  const actionText = page
    .$(
      "a, button, input[type='submit'], input[type='button'], [role='button']",
    )
    .map((_index, element) =>
      [
        page.$(element).text(),
        page.$(element).attr("value"),
        page.$(element).attr("aria-label"),
      ]
        .filter(Boolean)
        .join(" "),
    )
    .get()
    .join(" ")
    .toLowerCase();
  const hasAction =
    page.$("form").length > 0 ||
    /\b(book|buy|contact|demo|get started|quote|request|schedule|sign up|start|subscribe)\b/.test(
      actionText,
    );
  if (!hasAction) {
    addFinding(result, context, {
      page,
      category: "conversion",
      title: "No clear primary action found",
      description:
        "No form or common action-oriented control was found in the static homepage markup.",
      evidenceSummary:
        "Static markup contained no form or recognized primary-action label.",
      evidenceValue: false,
      selector: "a, button, form, [role='button']",
      severity: 3,
      confidence: 0.78,
      remediationHint:
        "Verify visually, then make the primary next step explicit and accessible.",
    });
  }
  const hasForm = allPages.some((candidate) => candidate.$("form").length > 0);
  const privacyLink = allPages.some((candidate) =>
    candidate
      .$(`a[href]`)
      .toArray()
      .some((element) => {
        const text = candidate.$(element).text().toLowerCase();
        const href = candidate.$(element).attr("href")?.toLowerCase() ?? "";
        return text.includes("privacy") || href.includes("privacy");
      }),
  );
  if (hasForm && !privacyLink) {
    addFinding(result, context, {
      page,
      category: "maintenance",
      title: "Form found without visible privacy link",
      description:
        "The inspected pages contain a form, but no privacy link was found in static markup.",
      evidenceSummary:
        "At least one form was found and no inspected link referenced privacy.",
      evidenceValue: false,
      selector: "form",
      severity: 3,
      confidence: 0.86,
      remediationHint:
        "Confirm what data is collected and provide an appropriate privacy notice.",
    });
  }
}

function detectTrustAndMaintenance(
  page: CrawledPage,
  context: DetectorContext,
  result: DetectionResult,
): void {
  const visibleText = (page.$("body").html() ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const placeholder = visibleText.match(
    /\b(lorem ipsum|coming soon|your company name|insert (?:text|copy) here)\b/i,
  );
  if (placeholder) {
    addFinding(result, context, {
      page,
      category: "maintenance",
      title: "Placeholder content is publicly visible",
      description: "The page contains text commonly used as unfinished placeholder copy.",
      evidenceSummary: `Placeholder phrase found: ${placeholder[0]}.`,
      evidenceValue: placeholder[0],
      selector: "body",
      severity: 4,
      confidence: 0.97,
      remediationHint: "Replace or remove unfinished public content.",
    });
  }
  const currentYear = new Date(context.now).getUTCFullYear();
  const years = [...visibleText.matchAll(/(?:©|copyright)\s*(\d{4})/gi)].map(
    (match) => Number(match[1]),
  );
  const newest = years.length ? Math.max(...years) : null;
  if (newest && newest < currentYear - 1) {
    addFinding(result, context, {
      page,
      category: "maintenance",
      title: "Copyright year may be stale",
      description:
        "The visible copyright year is old. This is only a low-confidence maintenance indicator.",
      evidenceSummary: `Newest visible copyright year: ${newest}.`,
      evidenceValue: newest,
      selector: "body",
      severity: 1,
      confidence: 0.55,
      remediationHint:
        "Check whether this reflects a real maintenance issue before acting.",
    });
  }
  page.$("form[action]").each((_index, element) => {
    const action = page.$(element).attr("action");
    if (!action || !page.observation.url.startsWith("https:")) return;
    try {
      const resolved = normalizeUrl(action, page.observation.url);
      if (resolved.startsWith("http:")) {
        addFinding(result, context, {
          page,
          category: "maintenance",
          title: "Secure page posts a form over HTTP",
          description:
            "A form on an HTTPS page declares an insecure HTTP action.",
          evidenceSummary: `Insecure form action: ${redactUrl(resolved)}.`,
          evidenceValue: false,
          selector: "form[action]",
          severity: 5,
          confidence: 0.99,
          remediationHint:
            "Change the form action to a validated HTTPS endpoint before accepting data.",
        });
        return false;
      }
    } catch {
      return;
    }
    return;
  });
}

function detectBrokenPages(
  context: DetectorContext,
  result: DetectionResult,
): void {
  for (const page of context.crawl.pages) {
    if (page.observation.statusCode < 400) continue;
    const supporting = context.crawl.evidence.find(
      (item) =>
        item.sourceUrl === page.observation.url &&
        item.kind === "http" &&
        item.value === page.observation.statusCode,
    );
    if (!supporting) continue;
    result.signals.push({
      id: createId("signal"),
      category: "maintenance",
      title: "Crawled internal page is broken",
      description: `An internal crawl destination returned HTTP ${page.observation.statusCode}.`,
      severity: page.observation.statusCode >= 500 ? 5 : 4,
      confidence: 0.99,
      serviceIds: matchingServiceIds(
        "maintenance",
        context.profile,
        context.requestedServiceIds,
      ),
      evidenceIds: [supporting.id],
      remediationHint:
        "Repair the destination or update internal links that point to it.",
    });
  }
}

export function detectSignals(context: DetectorContext): DetectionResult {
  const result: DetectionResult = { evidence: [], signals: [] };
  context.crawl.pages.forEach((page, index) => {
    detectMetadata(page, context, result);
    detectStructure(page, context, result);
    detectMobileAndPerformance(page, context, result);
    detectTrustAndMaintenance(page, context, result);
    if (index === 0) {
      detectConversion(page, context, result, context.crawl.pages);
    }
  });
  detectBrokenPages(context, result);
  return result;
}

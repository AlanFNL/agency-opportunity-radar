import type { Candidate, DiscoverInput } from "../domain/candidate.js";
import { createId } from "../shared/id.js";
import {
  canonicalWebsiteUrl,
  normalizeUrl,
  redactUrl,
} from "../shared/urls.js";
import type {
  DiscoveryProvider,
  ProviderDiscoveryResult,
} from "./provider.js";

function nameFromUrl(url: string): string {
  const hostname = new URL(url).hostname.replace(/^www\./, "");
  const first = hostname.split(".")[0] ?? hostname;
  return first
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

export class ManualDiscoveryProvider implements DiscoveryProvider {
  readonly name = "manual" as const;

  async discover(input: DiscoverInput): Promise<ProviderDiscoveryResult> {
    const observedAt = new Date().toISOString();
    const candidatesByUrl = new Map<string, Candidate>();
    for (const suppliedUrl of input.websites ?? []) {
      const canonicalUrl = canonicalWebsiteUrl(suppliedUrl);
      if (candidatesByUrl.has(canonicalUrl)) continue;
      const website = normalizeUrl(suppliedUrl);
      const safeUrl = redactUrl(website);
      candidatesByUrl.set(canonicalUrl, {
        id: createId("candidate"),
        name: nameFromUrl(website),
        website: safeUrl,
        canonicalUrl: redactUrl(canonicalUrl),
        provider: "manual",
        query: input.query,
        ...(input.location ? { location: input.location } : {}),
        discoveredAt: observedAt,
        evidence: [
          {
            id: createId("evidence"),
            kind: "search",
            sourceUrl: safeUrl,
            observedAt,
            summary: "Website supplied explicitly for manual discovery.",
            value: true,
            status: "observed",
          },
        ],
      });
      if (candidatesByUrl.size >= input.limit) break;
    }
    return {
      candidates: [...candidatesByUrl.values()],
      limitations: [
        "Manual discovery only evaluates URLs explicitly supplied by the user or client.",
        "Business identity is derived from the public hostname until the website is audited.",
      ],
    };
  }
}

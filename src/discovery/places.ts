import type { Candidate, DiscoverInput } from "../domain/candidate.js";
import { RadarError } from "../shared/errors.js";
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

type PlacesResponse = {
  places?: Array<{
    id?: string;
    displayName?: { text?: string };
    formattedAddress?: string;
    websiteUri?: string;
    googleMapsUri?: string;
    primaryType?: string;
  }>;
};

export class GooglePlacesDiscoveryProvider implements DiscoveryProvider {
  readonly name = "places" as const;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly timeoutMs: number,
  ) {}

  async discover(
    input: DiscoverInput,
    signal?: AbortSignal,
  ): Promise<ProviderDiscoveryResult> {
    if (!this.apiKey) {
      throw new RadarError(
        "PROVIDER_NOT_CONFIGURED",
        "Google Places discovery requires GOOGLE_PLACES_API_KEY.",
        {
          suggestions: [
            "Set GOOGLE_PLACES_API_KEY",
            "Use provider manual with explicit websites",
          ],
        },
      );
    }
    const endpoint = "https://places.googleapis.com/v1/places:searchText";
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        signal: combinedSignal,
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
          "x-goog-fieldmask":
            "places.id,places.displayName,places.formattedAddress,places.websiteUri,places.googleMapsUri,places.primaryType",
        },
        body: JSON.stringify({
          textQuery: input.location
            ? `${input.query} in ${input.location}`
            : input.query,
          pageSize: input.limit,
        }),
      });
    } catch (error) {
      throw new RadarError(
        "PROVIDER_FAILED",
        "Google Places discovery request failed.",
        { retryable: true, cause: error },
      );
    }
    if (!response.ok) {
      throw new RadarError(
        "PROVIDER_FAILED",
        `Google Places returned HTTP ${response.status}.`,
        {
          retryable: response.status === 429 || response.status >= 500,
          suggestions: [
            "Check the API key and Places API access",
            "Use manual discovery",
          ],
        },
      );
    }
    const payload = (await response.json()) as PlacesResponse;
    const observedAt = new Date().toISOString();
    const candidates = new Map<string, Candidate>();
    let skippedWithoutWebsite = 0;
    for (const place of payload.places ?? []) {
      if (!place.websiteUri) {
        skippedWithoutWebsite += 1;
        continue;
      }
      let website: string;
      let canonicalUrl: string;
      try {
        website = normalizeUrl(place.websiteUri);
        canonicalUrl = canonicalWebsiteUrl(place.websiteUri);
      } catch {
        continue;
      }
      if (candidates.has(canonicalUrl)) continue;
      const sourceUrl = place.googleMapsUri ?? endpoint;
      candidates.set(canonicalUrl, {
        id: createId("candidate"),
        name:
          place.displayName?.text ??
          new URL(website).hostname.replace(/^www\./, ""),
        website: redactUrl(website),
        canonicalUrl: redactUrl(canonicalUrl),
        provider: "places",
        ...(place.id ? { providerId: place.id } : {}),
        query: input.query,
        ...(input.location ? { location: input.location } : {}),
        discoveredAt: observedAt,
        evidence: [
          {
            id: createId("evidence"),
            kind: "business_directory",
            sourceUrl: redactUrl(sourceUrl),
            observedAt,
            summary: "Google Places listed this public business and website.",
            ...(place.primaryType ? { value: place.primaryType } : {}),
            status: "observed",
          },
        ],
      });
    }
    return {
      candidates: [...candidates.values()].slice(0, input.limit),
      limitations: [
        "Google Places coverage and website fields vary by market and category.",
        ...(skippedWithoutWebsite
          ? [`${skippedWithoutWebsite} result(s) without a public website were omitted.`]
          : []),
      ],
    };
  }
}

import { afterEach, describe, expect, it, vi } from "vitest";

import { GooglePlacesDiscoveryProvider } from "../../src/discovery/places.js";

describe("Google Places discovery provider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("explains how to recover when credentials are absent", async () => {
    const provider = new GooglePlacesDiscoveryProvider(undefined, 1_000);
    await expect(
      provider.discover({
        query: "fintech",
        provider: "places",
        limit: 5,
      }),
    ).rejects.toMatchObject({
      code: "PROVIDER_NOT_CONFIGURED",
      suggestions: expect.arrayContaining(["Use provider manual with explicit websites"]),
    });
  });

  it("normalizes and omits Places results without websites", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          places: [
            {
              id: "place_1",
              displayName: { text: "Example Finance" },
              websiteUri: "https://www.example.com/?utm_source=maps",
              googleMapsUri: "https://maps.google.com/?cid=1",
              primaryType: "financial_consultant",
            },
            {
              id: "place_2",
              displayName: { text: "No Website" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new GooglePlacesDiscoveryProvider("test-key", 1_000);
    const result = await provider.discover({
      query: "fintech",
      location: "Argentina",
      provider: "places",
      limit: 5,
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      name: "Example Finance",
      canonicalUrl: "https://www.example.com/",
      providerId: "place_1",
    });
    expect(result.limitations.join(" ")).toContain(
      "without a public website",
    );
    const request = fetchMock.mock.calls[0];
    expect(String(request?.[0])).toContain("places:searchText");
    expect(request?.[1]?.headers).toMatchObject({
      "x-goog-api-key": "test-key",
    });
    expect(JSON.stringify(result)).not.toContain("test-key");
  });
});

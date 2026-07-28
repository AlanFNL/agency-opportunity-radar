import type { Candidate, DiscoverInput } from "../domain/candidate.js";

export type ProviderDiscoveryResult = {
  candidates: Candidate[];
  limitations: string[];
};

export interface DiscoveryProvider {
  readonly name: "manual" | "places";
  discover(
    input: DiscoverInput,
    signal?: AbortSignal,
  ): Promise<ProviderDiscoveryResult>;
}

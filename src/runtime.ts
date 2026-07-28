import type { RadarConfig } from "./config.js";
import { loadConfig } from "./config.js";
import { BoundedCrawler } from "./audit/crawler.js";
import { ManualDiscoveryProvider } from "./discovery/manual.js";
import { GooglePlacesDiscoveryProvider } from "./discovery/places.js";
import type { DiscoveryProvider } from "./discovery/provider.js";
import { RadarService } from "./radar.js";
import { SafeHttpClient, type HttpClient } from "./shared/http.js";
import { RadarDatabase } from "./storage/database.js";
import { RadarRepository } from "./storage/repositories.js";

export type RadarRuntime = {
  config: RadarConfig;
  database: RadarDatabase;
  repository: RadarRepository;
  service: RadarService;
  close(): void;
};

export function createRuntime(options: {
  config?: RadarConfig;
  httpClient?: HttpClient;
  providers?: Map<"manual" | "places", DiscoveryProvider>;
  now?: () => Date;
} = {}): RadarRuntime {
  const config = options.config ?? loadConfig();
  const database = new RadarDatabase(config.databasePath);
  const repository = new RadarRepository(database);
  const http = options.httpClient ?? new SafeHttpClient(config);
  const crawler = new BoundedCrawler(http, config);
  const providers =
    options.providers ??
    new Map<"manual" | "places", DiscoveryProvider>([
      ["manual", new ManualDiscoveryProvider()],
      [
        "places",
        new GooglePlacesDiscoveryProvider(
          config.googlePlacesApiKey,
          config.requestTimeoutMs,
        ),
      ],
    ]);
  const service = new RadarService(
    config,
    repository,
    crawler,
    providers,
    options.now,
  );
  return {
    config,
    database,
    repository,
    service,
    close: () => database.close(),
  };
}

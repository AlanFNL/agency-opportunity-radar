# Agency Opportunity Radar — build plan

## Product summary

Agency Opportunity Radar is an MCP server that helps an AI find businesses with
observable marketing problems, evaluate whether an agency can realistically help,
and produce an evidence-backed path forward.

The intended interaction should feel natural inside an existing AI client:

> Find fintech websites in Argentina that our agency could optimize.

The server gathers candidates and evidence. The connected AI interprets that
evidence, asks follow-up questions, remembers previous conversations, and presents
the recommendation. The MCP should not try to replace the AI with its own chat UI.

## The problem it solves

Generic lead databases answer:

> Who might I contact?

This project should answer:

> Which companies show credible signs that they need a service we can deliver,
> what evidence supports that conclusion, and what should we investigate next?

The difference is important. A useful opportunity report must connect four things:

1. **Need** — an observable problem exists.
2. **Fit** — the problem maps to a service the agency offers.
3. **Doability** — the likely work is realistic for the agency.
4. **Evidence** — every important claim links back to a measurement or source.

## Product principles

- **Evidence before inference.** Return measurements, URLs, timestamps, and source
  excerpts. Let the AI reason from them.
- **Research, not spam.** Do not send messages, discover private contact details,
  or automate outreach.
- **Explain every score.** A score without its contributing signals is useless.
- **Keep uncertainty visible.** Distinguish observed facts from estimates.
- **Prefer public and authorized data.** Avoid brittle or prohibited scraping.
- **Use the user's agency profile.** A problem is only an opportunity if the
  agency can solve it.
- **Be composable.** Each MCP tool should do one bounded job so an AI can choose
  the depth and cost of a search.
- **Do not build a dashboard for the MVP.** ChatGPT, Claude, or another MCP client
  is the interface.

## MVP user journey

1. The user defines the agency once:
   - services
   - target industries and locations
   - preferred company size
   - deal-breakers
   - technical capabilities
   - minimum engagement size
2. The user asks their AI to find a type of opportunity.
3. The AI calls the MCP to discover candidate businesses.
4. The AI requests a lightweight audit for promising candidates.
5. The MCP collects website and search evidence.
6. The MCP scores need, fit, doability, confidence, and likely impact.
7. The AI compares candidates and explains the best paths.
8. The user records an outcome later, such as:
   - irrelevant
   - worth reviewing
   - contacted
   - meeting booked
   - proposal sent
   - won
   - lost
9. Future searches can retrieve that history and use it as context. Do not train
   an opaque ranking model in the MVP; expose past outcomes to the AI and keep any
   deterministic scoring adjustments inspectable.

## Initial scope

Start with website and SEO opportunities for public business websites. This is
large enough to prove business value without pretending to audit every marketing
channel.

### Include

- Candidate discovery by industry, keyword, and geography
- Website resolution and canonicalization
- Homepage and limited internal-page crawling
- Technical website checks
- Basic on-page SEO checks
- Performance and mobile checks
- Conversion-path checks
- Structured opportunity scoring
- Evidence-backed reports
- Search history and outcome recording
- JSON and CSV export

### Exclude from the MVP

- Automated email, social messages, or CRM sequences
- Personal email or phone enrichment
- LinkedIn scraping
- Paid-ad intelligence
- Full backlink indexes
- Social virality analysis
- Automatic proposals or pricing
- A standalone web application
- Claims about traffic, revenue, or conversion loss without supporting data

## Recommended stack

Use TypeScript on Node.js, matching the other agent tools in the portfolio.

- MCP TypeScript SDK
- Zod for input and output validation
- SQLite for local persistence
- Playwright for rendered-page inspection
- A conservative HTML parser for static checks
- Google Places API as the first optional discovery provider
- PageSpeed Insights API or local Lighthouse for performance data
- Vitest or Node's test runner
- ESLint and Prettier only if they add value; keep tooling small

Keep provider integrations behind interfaces. The core audit and scoring logic
must be testable without network access.

## Proposed repository structure

```text
agency-opportunity-radar/
├── src/
│   ├── server.ts
│   ├── config.ts
│   ├── tools/
│   │   ├── agency-profile.ts
│   │   ├── discover.ts
│   │   ├── audit.ts
│   │   ├── compare.ts
│   │   ├── history.ts
│   │   └── outcomes.ts
│   ├── discovery/
│   │   ├── provider.ts
│   │   ├── places.ts
│   │   └── manual.ts
│   ├── audit/
│   │   ├── crawler.ts
│   │   ├── performance.ts
│   │   ├── seo.ts
│   │   ├── conversion.ts
│   │   └── technology.ts
│   ├── scoring/
│   │   ├── score.ts
│   │   ├── signals.ts
│   │   └── explain.ts
│   ├── storage/
│   │   ├── database.ts
│   │   ├── migrations.ts
│   │   └── repositories.ts
│   ├── domain/
│   │   ├── agency.ts
│   │   ├── candidate.ts
│   │   ├── evidence.ts
│   │   └── opportunity.ts
│   └── shared/
│       ├── errors.ts
│       ├── rate-limit.ts
│       └── urls.ts
├── test/
│   ├── fixtures/
│   ├── unit/
│   └── integration/
├── examples/
│   ├── agency-profile.json
│   └── mcp-config.json
├── BUILD_PLAN.md
├── README.md
├── LICENSE
├── package.json
└── tsconfig.json
```

Do not create every module on day one. Introduce folders when the corresponding
feature is implemented.

## MCP tool design

Tool names should describe actions clearly and avoid brand-specific language.

### `agency_profile_set`

Creates or replaces the local agency profile.

```ts
{
  name: string;
  services: Array<{
    id: string;
    name: string;
    description: string;
    capabilities: string[];
    exclusions?: string[];
  }>;
  targetMarkets?: string[];
  targetLocations?: string[];
  preferredCompanySizes?: string[];
  minimumOpportunityScore?: number;
  notes?: string;
}
```

### `agency_profile_get`

Returns the current profile. This lets the AI confirm assumptions before running
an expensive search.

### `opportunity_discover`

Finds candidate organizations but does not deeply audit all of them.

```ts
{
  query: string;
  location?: string;
  serviceIds?: string[];
  limit?: number;
  provider?: "places" | "manual";
  websites?: string[];
}
```

Return normalized candidates with discovery evidence. The manual provider accepts
URLs supplied by the user or another tool, making the server useful without paid
API credentials.

### `opportunity_audit`

Runs a bounded audit of one candidate.

```ts
{
  candidateId?: string;
  url?: string;
  serviceIds?: string[];
  depth?: "quick" | "standard" | "deep";
  maxPages?: number;
  refresh?: boolean;
}
```

The response should contain:

- candidate identity
- audit timestamp
- pages inspected
- evidence records
- detected signals
- score breakdown
- recommended next investigations
- limitations and failed checks

### `opportunity_compare`

Returns a compact, consistently shaped comparison of previously audited
candidates. It should not generate sales copy.

```ts
{
  opportunityIds: string[];
  serviceIds?: string[];
}
```

### `opportunity_search_history`

Retrieves past searches, audits, and recorded outcomes using filters. This gives
the connected AI durable business context without hiding it in an internal model.

### `opportunity_record_outcome`

Records what happened after human review.

```ts
{
  opportunityId: string;
  status:
    | "irrelevant"
    | "reviewing"
    | "contacted"
    | "meeting_booked"
    | "proposal_sent"
    | "won"
    | "lost";
  notes?: string;
  value?: number;
  currency?: string;
  reasons?: string[];
}
```

### `opportunity_export`

Exports selected results as JSON or CSV to a user-approved path. Never write to an
arbitrary path without validating it.

## Domain model

### Evidence

Every signal must refer to one or more evidence records.

```ts
type Evidence = {
  id: string;
  kind:
    | "http"
    | "html"
    | "browser"
    | "performance"
    | "search"
    | "business_directory";
  sourceUrl: string;
  observedAt: string;
  summary: string;
  value?: string | number | boolean;
  unit?: string;
  selector?: string;
  status: "observed" | "inferred" | "unavailable";
};
```

Avoid storing entire pages by default. Store the minimum excerpt or measurement
needed to support the finding.

### Signal

```ts
type Signal = {
  id: string;
  category:
    | "performance"
    | "technical_seo"
    | "content"
    | "conversion"
    | "accessibility"
    | "maintenance";
  title: string;
  description: string;
  severity: 1 | 2 | 3 | 4 | 5;
  confidence: number;
  serviceIds: string[];
  evidenceIds: string[];
  remediationHint?: string;
};
```

### Opportunity score

Keep separate dimensions instead of collapsing everything immediately:

```ts
type OpportunityScore = {
  need: number;
  agencyFit: number;
  doability: number;
  likelyImpact: number;
  confidence: number;
  overall: number;
  reasons: Array<{
    dimension: string;
    contribution: number;
    explanation: string;
    signalIds: string[];
  }>;
};
```

All values use a 0–100 scale.

## Scoring model

Begin with deterministic weighted rules:

```text
overall =
  30% need
  25% agency fit
  20% doability
  15% likely impact
  10% confidence
```

Treat this as an initial default, not objective truth. Store scoring configuration
with each audit so old results remain explainable after weights change.

### Need

How strongly do observed issues suggest meaningful work?

- Count and severity of independently supported signals
- Whether issues affect important pages or conversion paths
- Whether multiple checks corroborate the same problem

### Agency fit

How directly do the signals map to declared services and capabilities?

- Exact service match
- Capability match
- Exclusion or deal-breaker penalties

### Doability

Can the agency plausibly execute the work?

- Site size and complexity
- Detectable platform or CMS
- Number of affected templates
- Whether remediation needs content, development, access, or specialist expertise
- Explicit capability or exclusion matches

Do not infer budget, willingness to buy, or internal resources without evidence.

### Likely impact

Estimate direction and relative magnitude, not fake revenue:

- Conversion path affected
- Search-critical template affected
- Mobile impact
- Breadth across the site
- Severity of performance or indexing issue

### Confidence

Confidence should fall when:

- pages were blocked
- evidence is stale
- only one page was inspected
- a provider failed
- a conclusion depends on inference
- contradictory evidence exists

## First signal detectors

Implement a small set well before adding dozens.

### Performance

- Slow LCP, INP, or CLS when data is available
- Oversized images
- Excessive render-blocking resources
- Poor mobile viewport behavior

### Technical SEO

- Missing or duplicate title and meta description
- Missing canonical
- Accidental `noindex`
- Broken internal links
- Missing sitemap or robots file
- Weak or inconsistent heading structure
- Missing relevant structured data

### Conversion

- Primary form cannot be found
- Form submission fails in a safe, non-destructive test mode
- Missing clear primary action
- Broken booking or contact link
- Important interaction fails on mobile

Never submit a real lead form without explicit authorization. Prefer validation and
non-submitting interaction checks.

### Maintenance and trust

- Broken navigation destinations
- Mixed-content or certificate problems
- Obvious placeholder content
- Stale copyright year only as low-confidence supporting evidence
- Missing privacy information when forms collect personal data

Avoid subjective visual judgments in the first version. “This design looks old” is
not defensible evidence.

## Discovery providers

### Manual provider

Build this first. It accepts explicit websites and proves the audit pipeline
without API keys, quotas, or discovery ambiguity.

### Google Places provider

Use it to find public businesses by query and geography and resolve their website
URLs. Keep raw provider identifiers for deduplication and attribution.

### Future providers

- Search engine APIs
- Public business registries
- User-provided CSV files
- CRM exports with authorization
- Existing agency data sources

Do not make LinkedIn scraping a provider.

## Persistence and history

Use SQLite locally for the MVP.

Suggested tables:

- `agency_profiles`
- `services`
- `searches`
- `candidates`
- `audits`
- `evidence`
- `signals`
- `score_snapshots`
- `outcomes`

Store timestamps on every external observation. A later audit should create a new
snapshot rather than silently replacing history.

The AI client may retain conversation history, but the MCP must keep canonical
research history independently. Chat history is not a database and may be pruned,
summarized, or unavailable in another client.

## Security, privacy, and responsible use

- Block private, loopback, link-local, and cloud metadata addresses to prevent
  SSRF unless the user explicitly enables local-site auditing.
- Resolve DNS and re-check redirects before every request.
- Limit crawl depth, page count, response size, redirects, and concurrency.
- Identify the crawler with a clear user agent.
- Respect robots rules for discovery crawling.
- Encrypt or avoid storing API keys; use environment variables initially.
- Redact secrets, query tokens, and personal data from stored evidence.
- Do not bypass authentication, CAPTCHAs, paywalls, or access controls.
- Do not collect personal contact information in the MVP.
- Require explicit confirmation before any action that changes an external system.
- Rate-limit requests per domain and cache recent results.
- Return partial results with clear errors instead of hiding failed checks.

## Error design

Errors should help the AI recover:

```ts
{
  code: "PAGE_BLOCKED";
  message: "The site blocked automated browser access.",
  retryable: false,
  partialResultId: "audit_...",
  suggestions: [
    "Audit a specific public page",
    "Provide a saved HTML export",
    "Continue with non-browser checks"
  ]
}
```

Use stable machine-readable codes. Do not return raw stack traces through MCP.

## Implementation phases

### Phase 0 — decisions and fixtures

- Write three realistic agency profiles.
- Create ten website fixtures representing good, bad, ambiguous, and blocked sites.
- Define the first five signals and expected evidence.
- Define one complete example response before implementing tools.

Exit condition: the expected product behavior can be reviewed without running code.

### Phase 1 — audit one supplied website

- Scaffold the TypeScript MCP server.
- Add configuration and structured errors.
- Implement `agency_profile_set` and `agency_profile_get`.
- Implement the manual discovery provider.
- Crawl one supplied public URL with strict limits.
- Implement five deterministic signal detectors.
- Return evidence and an explainable score.
- Store the result in SQLite.

Exit condition: an AI can audit a user-provided site and explain every score using
returned evidence.

### Phase 2 — discover and compare

- Add Google Places discovery.
- Normalize and deduplicate candidates.
- Add quick audits with controlled concurrency.
- Implement `opportunity_compare`.
- Cache provider results and add rate limits.

Exit condition: an AI can find a small candidate set and compare it without
auditing the entire internet.

### Phase 3 — durable business learning

- Implement history search.
- Implement outcome recording.
- Surface past outcomes relevant to the current industry, service, or signal.
- Add score configuration and snapshots.
- Export selected opportunities.

Exit condition: a later conversation can retrieve what the agency previously
considered, rejected, won, or lost.

### Phase 4 — deeper capability

- Add safe rendered interaction checks.
- Add more service-specific detector packs.
- Support hosted MCP transport and authentication if there is real demand.
- Add optional integrations with agency-owned systems.

Do not start this phase until real users identify repeated missing evidence.

## Testing strategy

### Unit tests

- URL normalization and deduplication
- SSRF and redirect protection
- Individual signal detectors
- Score calculation and explanation
- Schema validation
- Evidence-to-signal referential integrity

### Fixture-based audit tests

Serve deterministic local fixture sites containing:

- missing metadata
- broken links
- slow or oversized resources
- inaccessible controls
- misleading redirects
- blocked pages
- contradictory signals

Assert on evidence and signals, not brittle prose.

### Integration tests

- MCP tool discovery and invocation
- SQLite migrations and snapshot history
- Partial provider failures
- Cancellation and timeout behavior
- Rate limiting
- Export path validation

Network-dependent tests should be optional and clearly marked.

### Evaluation set

Maintain a small, human-reviewed set of real public sites. For each one, record:

- expected high-confidence findings
- known false positives
- findings requiring human judgment
- checks that should remain inconclusive

The goal is not maximizing the number of issues. It is minimizing unsupported
business claims.

## Observability

Log operational events locally:

- tool name
- duration
- provider requests
- pages inspected
- cache hits
- detector failures
- token-free result sizes

Never log API keys or full page bodies. Add a verbose diagnostic mode for
development, disabled by default.

## README requirements

The public README should quickly show:

1. The natural-language request.
2. The evidence-backed result.
3. Why this differs from a lead database.
4. A local installation example.
5. An MCP client configuration example.
6. Supported checks and current limitations.
7. Data, privacy, and anti-spam principles.

Use a real-looking but synthetic example. Avoid inflated claims such as “find your
next million-dollar client.”

Suggested one-line description:

> MCP server that finds evidence-backed opportunities for digital agencies.

## Definition of MVP done

- A user can configure an agency and its services.
- An AI can request candidates from explicit URLs.
- The MCP can audit a candidate with bounded network behavior.
- Every finding includes evidence, source, and timestamp.
- Every score has a visible breakdown.
- Failed checks reduce confidence and remain visible.
- Results persist across AI conversations.
- A user can record and retrieve outcomes.
- Tests cover scoring, security boundaries, and the initial detectors.
- The README demonstrates the workflow end to end.
- The project performs no outreach and collects no private contact data.

## Questions to answer through real use

- Which observable signals actually lead to useful agency conversations?
- Which services need specialized detector packs?
- What does “doable” mean for different agency sizes?
- Which outcomes should influence later searches, and how explicitly?
- How fresh must each evidence type be?
- Which discovery providers are worth their cost and restrictions?
- Do users need shared team storage, or is a local database enough?
- Would agencies trust a hosted MCP with their history, or prefer local operation?

Do not answer these with speculative features. Run searches for the real agency,
record outcomes, and let repeated friction determine the next phase.

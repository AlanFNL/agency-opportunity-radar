# Initial fixture expectations

The first five required deterministic signals are deliberately observable in
static HTML:

| Fixture | Expected high-confidence signal | Supporting observation |
| --- | --- | --- |
| `missing-metadata` | Missing page title | No non-empty `<title>` |
| `missing-metadata` | Missing meta description | No non-empty description meta |
| `missing-metadata` | Missing canonical URL | No canonical link |
| `noindex` | Page is marked noindex | Robots meta contains `noindex` |
| `conversion-gap` | No clear primary action found | No form or recognized action control |

Additional fixtures exercise parser-blocking resources, missing mobile viewport,
large declared images, placeholder content, a form without a privacy link, broken
internal destinations, contradictory evidence, a healthy baseline, and a
robots-blocked path. Assertions target evidence and signal identifiers/titles,
not prose formatting.

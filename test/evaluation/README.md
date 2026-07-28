# Real-site evaluation set

Live-site evaluation is intentionally optional and is not part of the deterministic
test command. A record can enter the evaluation set only after a human reviews the
site and records:

- the review timestamp and exact starting URL;
- high-confidence findings with their observable evidence;
- known false positives;
- findings that require human judgment;
- checks that must remain inconclusive.

Do not convert an automated run directly into ground truth. Public websites change,
geographic responses differ, and anti-bot controls can make an old expectation
invalid. `seed.json` provides the review shape without claiming unperformed human
validation.

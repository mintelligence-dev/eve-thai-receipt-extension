# Changelog

Changes that matter to people who install the packages. Versions follow [Semantic Versioning](https://semver.org).

## New package names (unreleased)

The packages move to M Intelligence's npm scope, `@mintelligence`, like the company's other open-source packages:

| Before | Now |
|---|---|
| `@eve-thai-receipt-extension/eve` | `@mintelligence/eve-thai-receipt` |
| `@eve-thai-receipt-extension/extractor` | `@mintelligence/eve-thai-receipt-extractor` |

The first release under the new names is 0.1.1 for both, the same code as the old 0.1.1. The old packages stay on npm, deprecated, with a pointer to the new names. To move, replace the package names in `package.json` and in your imports; nothing else changes.

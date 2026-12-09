# Changelog

Changes that matter to people who install the packages. Versions follow [Semantic Versioning](https://semver.org).

## 0.2.2

`@mintelligence/eve-thai-receipt` only.

- **`eve build` works without the optional text-recognition packages.** 0.2.0 and 0.2.1 imported `tesseract.js` with a literal import, which eve's bundler resolves when the agent is built, so an agent that had not installed `tesseract.js` failed to build even with the default `reader: "model"`. The package is now looked for only when `reader: "ocr"` reads a document.
- Known limit: in a deployed agent, `reader: "ocr"` may not find `tesseract.js`, since the bundler no longer sees the import. Reading with the model is unaffected.

## 0.2.1

`@mintelligence/eve-thai-receipt` only; the extractor stays at 0.2.0.

- **`eve add`**: the package now ships an eve registry item, so `eve add https://cdn.jsdelivr.net/npm/@mintelligence/eve-thai-receipt/r/receipt.json` installs it and writes `agent/extensions/receipt.ts` in one step. The item is built from `packages/eve/registry/` by `scripts/build-registry.mjs`, and it pins the package to the same version.

## 0.2.0

Both packages, `@mintelligence/eve-thai-receipt-extractor` and `@mintelligence/eve-thai-receipt`, go to 0.2.0. It holds everything in the three sections below.

### eve: reading without AI

- New config option **`reader: "ocr"`** (default `"model"`): `read_document` reads with tesseract.js in the agent's process and `parseReceiptText`, without any model. One photo at a time. It needs the optional peer dependencies `tesseract.js`, `@tesseract.js-data/tha` and `@tesseract.js-data/eng`; without them the tool says what to install. The language data is read from those packages, never downloaded.

### Reading without AI

- **`parseReceiptText(lines, options)`** (also in `/core`, browser-safe) turns the text of a receipt, quotation or slip, from on-device OCR or pasted, into the same raw fields the model returns, by their printed labels. Give it `{ text, confidence }` lines to mark low-confidence fields as uncertain. A page that is not a receipt, quotation or slip gives an empty `unknown` result, as with the model. `tidyOcrText` is exported too.
- `normalizeExtraction(raw, { reader: "ocr" })` adds a new warning flag, **`read_without_ai`**, kept through edits. Code that lists flag codes should handle it.
- The example app can read on the device with tesseract.js (choose "This device (no AI)"). Its files are served from `/ocr/`, copied by `scripts/copy-ocr-assets.mjs`. `pnpm bench:ocr` measures it.
- The "not confident" flag texts in the app now say "the reader" instead of "the AI".

### Quotations, printed order and line breaks

- **Price quotations (ใบเสนอราคา)** are read as a new document type, `documentType: "quotation"`. They get the same checks as a receipt (items against the total, VAT, tax IDs, the total in words); `documentSubtype`, `paymentMethod` and `hasSignature` are always null on a quotation. Code that switches on `documentType` should handle the new value.
- **Line items keep the printed order.** The model is told never to sort, group or merge lines, and that a printed row number (ลำดับ / No.) is neither a quantity nor a code. In the eve extension, `correct_document` can place a missed line where it is printed (`addLineItems[].before`). The web review screen can move a line up or down.
- **Line breaks are kept** in item descriptions and in the seller's and buyer's addresses (as `\n`; CRLF becomes LF, blank lines are dropped). Names (`merchant`, `payer`, `recipientName`, `buyerName`) and `branch` are kept on one line. `cleanMultiline` is exported.
- A quotation sample: `/?sample=quotation`.

## 0.1.1: new package names

The packages move to M Intelligence's npm scope, `@mintelligence`, like the company's other open-source packages:

| Before | Now |
|---|---|
| `@eve-thai-receipt-extension/eve` | `@mintelligence/eve-thai-receipt` |
| `@eve-thai-receipt-extension/extractor` | `@mintelligence/eve-thai-receipt-extractor` |

The first release under the new names is 0.1.1 for both, the same code as the old 0.1.1. The old packages stay on npm, deprecated, with a pointer to the new names. To move, replace the package names in `package.json` and in your imports; nothing else changes.

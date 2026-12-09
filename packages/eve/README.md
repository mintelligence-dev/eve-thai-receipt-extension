# @mintelligence/eve-thai-receipt

[eve](https://www.npmjs.com/package/eve) extension that reads **printed** Thai receipts, tax invoices and bank transfer slips from photos attached in a chat, lets the person correct the result in their own words, and exports CSV or JSON. The reading, parsing and checks are [`@mintelligence/eve-thai-receipt-extractor`](../extractor), the same code as the web app in this repository.

```bash
eve add https://cdn.jsdelivr.net/npm/@mintelligence/eve-thai-receipt/r/receipt.json
```

That installs the package and writes `agent/extensions/receipt.ts` below. By hand: `npm install @mintelligence/eve-thai-receipt`, then add the file.

```ts
// agent/extensions/receipt.ts
import receipt from "@mintelligence/eve-thai-receipt";

export default receipt({
  model: "google/gemini-2.5-flash", // optional: the model that reads documents, via AI Gateway
  maxBytes: 10 * 1024 * 1024,       // optional: all photos of one document together
  // reader: "ocr",                  // optional: read without any model (see below)
});
```

**Without AI:** `reader: "ocr"` reads with text recognition ([tesseract.js](https://github.com/naptha/tesseract.js)) in the agent's own process and finds the values by their printed labels; no model is called and the image goes nowhere else. It is much less accurate than a model (small Thai digits are often misread), reads one photo at a time, and every result carries a `read_without_ai` warning. It needs three optional packages in the agent:

```bash
npm install tesseract.js @tesseract.js-data/tha @tesseract.js-data/eng
```

Tools (prefixed with the mount name, e.g. `receipt__read_document`):

- `read_document`: one document from up to 4 attached photos (JPEG, PNG, WebP), in order from top to bottom. PDF and HEIC are refused with what to send instead.
- `correct_document`: changes as the person typed them; amounts, dates and times are parsed by code and every check runs again.
- `export_document`: CSV or JSON, refused while anything must still be fixed.

Not in this version: reading PDFs and checking a slip with the bank. Price quotations (ใบเสนอราคา) are read as their own document type. See the [repository README](https://github.com/mintelligence-dev/eve-thai-receipt-extension#use-with-eve) for privacy notes: photos are not shrunk or stripped of EXIF data, and the image reaches both the agent's model and the reading model.

Report security issues through [GitHub private vulnerability reporting](https://github.com/mintelligence-dev/eve-thai-receipt-extension/security/advisories/new), not in a public issue.

[MIT](LICENSE)

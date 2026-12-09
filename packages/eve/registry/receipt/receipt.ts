import receipt from "@mintelligence/eve-thai-receipt";

// Mounts the extension as "receipt": its tools become receipt__read_document,
// receipt__correct_document and receipt__export_document, and its instructions are added.
export default receipt({
  // The vision model that reads documents, as "provider/model" on Vercel AI Gateway. It uses
  // the agent's AI Gateway credentials.
  // model: "google/gemini-2.5-flash",

  // Read without any model: text recognition runs in the agent's own process. Much less
  // accurate. Needs: npm install tesseract.js @tesseract.js-data/tha @tesseract.js-data/eng
  // reader: "ocr",

  // Largest size of all the photos of one document together, in bytes.
  // maxBytes: 10 * 1024 * 1024,
});

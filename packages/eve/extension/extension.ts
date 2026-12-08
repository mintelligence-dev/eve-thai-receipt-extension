import { DEFAULT_MODEL } from "@mintelligence/eve-thai-receipt-extractor";
import { defineExtension } from "eve/extension";
import { z } from "zod";

import { DEFAULT_MAX_BYTES } from "./lib/documents";

export default defineExtension({
  config: z
    .object({
      /**
       * The vision model that reads the document, as "provider/model" on Vercel AI Gateway. It
       * uses the agent's AI Gateway credentials. This is separate from the agent's own model.
       */
      model: z.string().min(1).default(DEFAULT_MODEL),
      /**
       * "model" (default): the vision model reads the document. "ocr": text recognition
       * (tesseract.js) reads it in the agent's own process, without any model, and the values
       * are found by their printed labels. Much less accurate, one photo at a time, and it needs
       * the optional packages tesseract.js, @tesseract.js-data/tha and @tesseract.js-data/eng.
       */
      reader: z.enum(["model", "ocr"]).default("model"),
      /** Largest size of all the photos of one document together, in bytes. */
      maxBytes: z.number().int().positive().default(DEFAULT_MAX_BYTES),
    })
    .default({ model: DEFAULT_MODEL, maxBytes: DEFAULT_MAX_BYTES, reader: "model" }),
});

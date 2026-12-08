/**
 * Reading without AI: text recognition (tesseract.js) runs in this browser, and
 * `parseReceiptText` turns the text into the same fields the model returns. Nothing
 * is uploaded. The engine, its WebAssembly core and the Thai and English language
 * data are served by this site from /ocr/ (see scripts/copy-ocr-assets.mjs), never
 * from a CDN. They are large (about 8 MB on first use; the browser keeps the
 * language data), so they are only loaded when this mode is used.
 */
import { normalizeExtraction, parseReceiptText, type Receipt, type TextLine } from "@mintelligence/eve-thai-receipt-extractor/core";

export interface OcrProgress {
  /** "loading" while the engine and language data load, "reading" while a page is read. */
  stage: "loading" | "reading";
  /** 1-based page being read, and how many there are. */
  page: number;
  pages: number;
  /** 0..1 within the current stage. */
  progress: number;
}

/** Read photos or pages of ONE document, in order, on this device. */
export async function readWithoutAi(files: File[], onProgress?: (p: OcrProgress) => void): Promise<Receipt> {
  const { createWorker, OEM } = await import("tesseract.js");
  let page = 1;
  const worker = await createWorker(["tha", "eng"], OEM.LSTM_ONLY, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr/core",
    langPath: "/ocr/lang",
    gzip: true,
    logger: (m: { status: string; progress: number }) =>
      onProgress?.({ stage: m.status === "recognizing text" ? "reading" : "loading", page, pages: files.length, progress: m.progress }),
  });
  try {
    // Keep the wide gaps between columns, so a label and its value printed side by side stay apart.
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const lines: TextLine[] = [];
    for (const [i, file] of files.entries()) {
      page = i + 1;
      const { data } = await worker.recognize(file, {}, { blocks: true });
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) lines.push({ text: line.text, confidence: line.confidence });
        }
      }
    }
    return normalizeExtraction(parseReceiptText(lines), { reader: "ocr" });
  } finally {
    await worker.terminate();
  }
}

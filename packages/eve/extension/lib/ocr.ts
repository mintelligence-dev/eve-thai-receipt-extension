import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { normalizeExtraction, parseReceiptText, type Receipt, type TextLine } from "@mintelligence/eve-thai-receipt-extractor";

/**
 * Reading without a model (`reader: "ocr"`): text recognition with tesseract.js in the
 * agent's own process, then `parseReceiptText` and the usual checks. No image leaves the
 * runtime and no model is called. tesseract.js and the Thai and English language data are
 * optional dependencies, installed only by agents that use this reader; the language data
 * is read from those packages, never downloaded from a CDN.
 */

/** The packages this reader needs, as the person has to install them. */
export const OCR_PACKAGES = "tesseract.js @tesseract.js-data/tha @tesseract.js-data/eng";

export class OcrUnavailableError extends Error {
  override name = "OcrUnavailableError";
}

type Tesseract = typeof import("tesseract.js");

// Not a string literal on purpose: eve's bundler resolves a literal import when the agent is
// built, so `eve build` failed in every agent without these optional packages, even with the
// default reader. Built this way, the package is only looked for when reader is "ocr".
const TESSERACT = ["tesseract", "js"].join(".");

async function loadTesseract(): Promise<Tesseract> {
  try {
    // CommonJS package: depending on the bundler, its exports arrive as the module or as `default`.
    const mod = (await import(TESSERACT)) as Partial<Tesseract> & { default?: Tesseract };
    return (typeof mod.createWorker === "function" ? mod : mod.default!) as Tesseract;
  } catch {
    throw new OcrUnavailableError(`Reading without AI needs these packages in the agent: npm install ${OCR_PACKAGES}`);
  }
}

let langDir: Promise<string> | undefined;

/**
 * tesseract.js reads every language from one folder, and the two languages come in two
 * packages, so their files are copied into one folder under the system temp directory once.
 */
function languageFolder(): Promise<string> {
  langDir ??= (async () => {
    const require = createRequire(import.meta.url);
    const dir = join(tmpdir(), "eve-thai-receipt-ocr");
    await mkdir(dir, { recursive: true });
    for (const lang of ["tha", "eng"]) {
      let pkg: string;
      try {
        pkg = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
      } catch {
        throw new OcrUnavailableError(`Reading without AI needs these packages in the agent: npm install ${OCR_PACKAGES}`);
      }
      await copyFile(join(pkg, "4.0.0_best_int", `${lang}.traineddata.gz`), join(dir, `${lang}.traineddata.gz`));
    }
    return dir;
  })().catch((e) => {
    langDir = undefined;
    throw e;
  });
  return langDir;
}

export interface OcrOptions {
  today?: Date;
  /** Test seam: replaces text recognition with the given lines. */
  recognize?: (image: Uint8Array) => Promise<TextLine[]>;
}

/** The lines of text in one image, top to bottom, with tesseract's confidence. */
async function recognize(image: Uint8Array): Promise<TextLine[]> {
  const { createWorker, OEM } = await loadTesseract();
  const worker = await createWorker(["tha", "eng"], OEM.LSTM_ONLY, { langPath: await languageFolder(), gzip: true, cacheMethod: "none" });
  try {
    // Keep the wide gaps between columns, so a label and its value printed side by side stay apart.
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(Buffer.from(image), {}, { blocks: true });
    return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({ text: l.text, confidence: l.confidence }));
  } finally {
    await worker.terminate();
  }
}

/** Read one image of a document without a model. */
export async function readWithoutModel(image: Uint8Array, options: OcrOptions = {}): Promise<Receipt> {
  const lines = await (options.recognize ?? recognize)(image);
  return normalizeExtraction(parseReceiptText(lines, { today: options.today }), { today: options.today, reader: "ocr" });
}

#!/usr/bin/env node
// Measure the no-AI reading (on-device OCR + parseReceiptText) on the same cases as the model
// comparison. Nothing leaves this machine and nothing is billed.
//   pnpm bench:ocr                      bench/cases and bench/private
//   pnpm bench:ocr -- --cases bench/cases
//   pnpm bench:ocr -- --only quotation --show   print what was read
//
// A case photographed in several parts is skipped: the no-AI reading takes one photo.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { normalizeExtraction, parseReceiptText, scoreReceipt } from "../packages/extractor/dist/index.js";

const root = path.dirname(fileURLToPath(import.meta.url));
// tesseract.js and the language data are dependencies of the example app, which uses them in the browser.
const require = createRequire(path.join(root, "../examples/thai-receipt-agent/package.json"));
const { createWorker, OEM } = require("tesseract.js");

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const casesDirs = opt("cases") ? [path.resolve(opt("cases"))] : [path.join(root, "cases"), path.join(root, "private")];
const only = (opt("only") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const show = argv.includes("--show");

const MIME = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const cases = casesDirs.filter((d) => fs.existsSync(d)).flatMap((dir) =>
  fs.readdirSync(dir).sort().flatMap((f) => {
    const ext = path.extname(f).toLowerCase();
    const name = f.slice(0, -ext.length);
    const expected = path.join(dir, `${name}.expected.json`);
    if (!MIME.has(ext) || !fs.existsSync(expected)) return [];
    if (only.length && !only.some((o) => name.includes(o))) return [];
    return [{ name, file: path.join(dir, f), expected: JSON.parse(fs.readFileSync(expected, "utf8")) }];
  }),
);

// The same language data and engine mode as the web app (see examples/thai-receipt-agent/lib/ocr.ts).
const langPath = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "ocr-lang-"));
for (const lang of ["tha", "eng"]) {
  const dir = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
  fs.copyFileSync(path.join(dir, "4.0.0_best_int", `${lang}.traineddata.gz`), path.join(langPath, `${lang}.traineddata.gz`));
}
const worker = await createWorker(["tha", "eng"], OEM.LSTM_ONLY, { langPath, gzip: true, cacheMethod: "none" });
await worker.setParameters({ preserve_interword_spaces: "1" });

const rows = [];
for (const c of cases) {
  const started = Date.now();
  const { data } = await worker.recognize(c.file, {}, { blocks: true });
  const lines = data.blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({ text: l.text, confidence: l.confidence }));
  const receipt = normalizeExtraction(parseReceiptText(lines), { reader: "ocr" });
  const score = c.expected.different || c.expected.handwritten ? null : scoreReceipt(receipt, c.expected);
  rows.push({ name: c.name, ms: Date.now() - started, score, receipt });
  if (show) {
    console.log(`\n== ${c.name}`);
    console.log(lines.map((l) => `${String(Math.round(l.confidence)).padStart(3)} | ${l.text.trimEnd()}`).join("\n"));
    const { flags, ...rest } = receipt;
    console.log(JSON.stringify(rest, null, 1));
    console.log(flags.map((f) => `${f.severity} ${f.code} ${f.path}`).join("\n"));
    for (const ch of score?.checks.filter((x) => !x.pass) ?? []) console.log("FAIL", ch.field, JSON.stringify(ch.expected), "→", JSON.stringify(ch.actual));
  }
}
await worker.terminate();
fs.rmSync(langPath, { recursive: true, force: true });

console.log("\ncase                         checks   ms   errors flagged");
for (const r of rows) {
  const checks = r.score ? `${r.score.passed}/${r.score.total}` : "skip";
  const errors = r.receipt.flags.filter((f) => f.severity === "error").length;
  console.log(`${r.name.padEnd(28)} ${checks.padStart(6)} ${String(r.ms).padStart(5)} ${String(errors).padStart(6)}`);
}
const scored = rows.filter((r) => r.score);
const passed = scored.reduce((s, r) => s + r.score.passed, 0);
const total = scored.reduce((s, r) => s + r.score.total, 0);
console.log(`\naccuracy ${total ? ((100 * passed) / total).toFixed(0) : "-"}% (${passed}/${total} checks on ${scored.length} cases)`);

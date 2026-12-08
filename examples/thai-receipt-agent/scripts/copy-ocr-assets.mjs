#!/usr/bin/env node
// Copy what the no-AI reading needs into public/ocr/, so the browser loads it from this site and
// not from a CDN: the tesseract.js worker, its WebAssembly core (the LSTM-only builds; tesseract.js
// picks one by what the browser supports), and the Thai and English language data.
// Run before `next dev` and `next build`; public/ocr/ is not committed.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(app, "package.json"));
const pkg = (name, from) => path.dirname(require.resolve(`${name}/package.json`, from ? { paths: [from] } : undefined));

const tesseract = pkg("tesseract.js");
const core = pkg("tesseract.js-core", tesseract);
const out = path.join(app, "public", "ocr");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "core"), { recursive: true });
fs.mkdirSync(path.join(out, "lang"), { recursive: true });

fs.copyFileSync(path.join(tesseract, "dist", "worker.min.js"), path.join(out, "worker.min.js"));
for (const build of ["tesseract-core-lstm", "tesseract-core-simd-lstm", "tesseract-core-relaxedsimd-lstm"]) {
  fs.copyFileSync(path.join(core, `${build}.wasm.js`), path.join(out, "core", `${build}.wasm.js`));
}
for (const lang of ["tha", "eng"]) {
  fs.copyFileSync(path.join(pkg(`@tesseract.js-data/${lang}`), "4.0.0_best_int", `${lang}.traineddata.gz`), path.join(out, "lang", `${lang}.traineddata.gz`));
}
const size = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(`public/ocr: ${(size(out) / 1024 / 1024).toFixed(1)} MB`);

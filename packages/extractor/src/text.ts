import type { RawExtraction } from "./schema.js";
import { isValidThaiTaxId } from "./taxid.js";
import { parseThaiDate, thaiDigitsToArabic } from "./thai.js";

/**
 * Reading a document without a model: the text of a receipt, quotation or slip, line by line
 * (from on-device OCR, or pasted), turned into the same raw fields the model returns. The
 * result goes through `normalizeExtraction`, so every check, flag and the export lock apply
 * unchanged. This is pattern matching on printed labels ("รวมทั้งสิ้น", "VAT", "เลขที่"...), so it
 * reads clean, typical layouts and leaves a field empty rather than guess when it finds no
 * label. Nothing here judges whether a document is genuine.
 */

/** One line of text, top to bottom, with the OCR engine's confidence (0–100) when known. */
export interface TextLine {
  text: string;
  confidence?: number;
}

export interface ParseTextOptions {
  /** Lines read with less confidence than this (0–100) mark their fields as uncertain. Default 80. */
  minConfidence?: number;
  /** For reading dates (a two-digit year is resolved against it). */
  today?: Date;
}

const DIGIT = "[0-9๐-๙]";
/** An amount: thousands separators optional, exactly two decimals (prices on receipts always have them). */
const AMOUNT = new RegExp(`(?<![0-9๐-๙.,])[-−]?\\s?(?:฿\\s?)?(?:${DIGIT}{1,3}(?:,${DIGIT}{3})+|${DIGIT}+)\\.${DIGIT}{2}(?!${DIGIT})`, "g");
const TAX_ID = new RegExp(`(?<![0-9๐-๙])${DIGIT}(?:[\\s-]?${DIGIT}){12}(?![0-9๐-๙])`, "g");

/** Words that title a document rather than name the shop. */
const TITLE = /ใบเสร็จ|ใบกำกับ|ใบเสนอราคา|ใบแจ้งหนี้|ใบส่งของ|receipt|quotation|invoice|tax\s*invoice|สำเนา|ต้นฉบับ|copy|original/i;
const ADDRESS = /\d+\/\d+|ถนน|ถ\.|ซอย|ซ\.|แขวง|เขต|ตำบล|ต\.|อำเภอ|อ\.|จังหวัด|จ\.|กรุงเทพ|หมู่|ม\.\s?\d|(?<!\d)\d{5}(?!\d)|road|rd\.|soi|district|bangkok|thailand/i;
// OCR often drops a tone mark ("ลูกคา"), so the Thai labels allow for it.
const BUYER = /ลูกค้?า|ผู้?ซื้?อ|customer|bill\s*to|sold\s*to|เรียน|attn/i;
const TAX_LABEL = /เลข(?:ประจำตัว)?ผู้เสียภาษี|tax\s*id|เลขประจำตัว/i;
const ITEM_HEADER = /รายการ|description|item|สินค้า/i;
const ROW_NUMBER_HEADER = /ลำดับ|^\s*no\.?\b|^\s*#/i;

const LABELS = {
  // Checked in this order: the first label a line matches is the one it belongs to.
  totalDiscount: /ส่วนลดรวม|ส่วนลดท้ายบิล|ส่วนลดการค้า|total\s*discount/i,
  taxable: /มูลค่า(?:สินค้า)?ที่เสียภาษี|ฐานภาษี|มูลค่าก่อนภาษี/i,
  exempt: /ยกเว้นภาษี|ภาษี\s*0\s*%|vat\s*exempt|non[-\s]?vat/i,
  subtotal: /รวมเป็นเงิน|รวมก่อน|ราคาก่อนภาษี|ยอดก่อนภาษี|sub\s*-?\s*total|รวมเงิน(?!ทั้ง)/i,
  total: /จำนวนเงินรวมทั้งสิ้น|รวมทั้งสิ้น|ยอดรวมสุทธิ|ยอดสุทธิ|รวมสุทธิ|ยอดชำระ|grand\s*total|net\s*total|total\s*amount|ยอดรวม|\btotal\b|^\s*รวม(?!\s*\d)/i,
  vat: /ภาษีมูลค่าเพิ่ม|\bvat\b|ภาษี\s*7/i,
  fee: /ค่าธรรมเนียม|\bfee\b/i,
} as const;
type AmountLabel = keyof typeof LABELS;

const REFERENCE = /(เลขที่ใบเสร็จ(?:รับเงิน)?|เลขที่ใบกำกับ(?:ภาษี)?|เลขที่เอกสาร|เลขที่รายการ|เลขที่อ้างอิง|รหัสอ้างอิง|เลขที่ใบเสนอราคา|เลขที่|receipt\s*no\.?|invoice\s*no\.?|quotation\s*no\.?|doc(?:ument)?\.?\s*no\.?|ref(?:erence)?\.?\s*(?:no\.?)?|transaction\s*(?:id|ref(?:erence)?)|\bno\.)\s*[:#.]?\s*([A-Za-z0-9๐-๙][A-Za-z0-9๐-๙\-/]*)/i;

/** Fix what Thai OCR commonly writes differently from the printed text, without changing its meaning. */
export function tidyOcrText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/ํา/g, "ำ") // ํ + า is how OCR often writes ำ
    .replace(/เเ/g, "แ") // two เ for แ
    .replace(/\t/g, "    ")
    .replace(/\s+$/, "");
}

interface Line {
  text: string;
  /** Pieces of the line separated by a wide gap: columns printed side by side. */
  segments: string[];
  confidence: number | null;
}

const amountsIn = (text: string) => [...text.matchAll(AMOUNT)].map((m) => ({ text: m[0].replace(/\s/g, "").replace("−", "-"), index: m.index! }));
const lastAmount = (text: string) => amountsIn(text).at(-1)?.text ?? null;

/** The first date found anywhere in the text, as printed. */
function dateIn(text: string, today?: Date): string | null {
  for (let i = 0; i < text.length; i++) {
    if (!/[0-9๐-๙]/.test(text[i]!) || (i > 0 && /[0-9๐-๙]/.test(text[i - 1]!))) continue;
    const rest = text.slice(i);
    if (parseThaiDate(rest, { today })) {
      const m = /^[0-9๐-๙]{1,4}\s*(?:[/.\-]\s*[0-9๐-๙]{1,2}\s*[/.\-]\s*[0-9๐-๙]{2,4}|[^\d\s๐-๙]+\.?\s*[0-9๐-๙]{2,4}|-[0-9]{1,2}-[0-9]{1,2})/.exec(rest);
      return (m ? m[0] : rest).trim();
    }
  }
  return null;
}

/** A time printed with a colon, or with a dot when "เวลา", "time" or "น." says it is one. */
function timeIn(text: string): string | null {
  const s = text;
  const colon = /(?<![0-9๐-๙])([0-9๐-๙]{1,2}:[0-9๐-๙]{2}(?::[0-9๐-๙]{2})?)(?![0-9๐-๙])/.exec(s);
  if (colon) return colon[1]!;
  const labelled = /(?:เวลา|time)\s*[:.]?\s*([0-9๐-๙]{1,2}[.:][0-9๐-๙]{2})/i.exec(s) ?? /([0-9๐-๙]{1,2}\.[0-9๐-๙]{2})\s*น\.?/.exec(s);
  return labelled ? labelled[1]! : null;
}

/** The text that follows a label in the same column, without separators. */
function afterLabel(segment: string, label: RegExp): string {
  const m = label.exec(segment);
  if (!m) return "";
  return segment.slice(m.index + m[0].length).replace(/^[\s:：.\-]+/, "").trim();
}

/**
 * What the document says it is. A receipt is told by its title, or else by a total printed next
 * to an amount (decided later): a page that only mentions "total" or money is not one.
 */
function documentTypeOf(all: string): RawExtraction["documentType"] {
  if (/ใบเสนอราคา|quotation/i.test(all)) return "quotation";
  if (/โอนเงิน|transfer|เลขที่รายการ|รหัสอ้างอิง|พร้อมเพย์|promptpay/i.test(all) && !ITEM_HEADER.test(all)) return "transfer_slip";
  if (/ใบเสร็จ|ใบกำกับ|receipt|invoice/i.test(all)) return "receipt";
  return "unknown";
}

function subtypeOf(all: string): RawExtraction["documentSubtype"] {
  if (/ใบเสร็จรับเงิน\s*\/?\s*ใบกำกับภาษี|ใบกำกับภาษี\s*\/?\s*ใบเสร็จรับเงิน|receipt\s*\/\s*tax\s*invoice/i.test(all)) return "receipt_tax_invoice";
  if (/ใบกำกับภาษี|tax\s*invoice/i.test(all) && !/ไม่ใช่ใบกำกับภาษี|not\s+a\s+tax\s+invoice/i.test(all)) return "tax_invoice";
  if (/ใบเสร็จรับเงิน|official\s*receipt/i.test(all)) return "receipt";
  return null;
}

const empty = (): RawExtraction => ({
  documentType: "unknown",
  handwritten: false,
  sameDocument: true,
  imageFacts: [],
  merchant: null,
  recipientName: null,
  payer: null,
  referenceText: null,
  referenceLabel: null,
  taxIdText: null,
  feeText: null,
  dateText: null,
  timeText: null,
  currency: null,
  subtotalText: null,
  vatText: null,
  totalText: null,
  documentSubtype: null,
  bookNumber: null,
  merchantAddress: null,
  branch: null,
  buyerName: null,
  buyerAddress: null,
  buyerTaxIdText: null,
  referenceDocument: null,
  paymentMethod: null,
  totalDiscountText: null,
  taxableAmountText: null,
  exemptAmountText: null,
  totalInWords: null,
  hasSignature: null,
  lineItems: [],
  uncertainFields: [],
});

type Item = RawExtraction["lineItems"][number];

/** One item line: "[no.] description [qty [unit] [x]] [unit price] amount". */
function parseItemLine(text: string, rowNumbers: boolean): Item | null {
  const amounts = amountsIn(text);
  if (amounts.length === 0) return null;
  const last = amounts.at(-1)!;
  const unitPrice = amounts.length >= 2 ? amounts.at(-2)! : null;
  let head = text.slice(0, (unitPrice ?? last).index);
  if (rowNumbers) head = head.replace(/^\s*[0-9๐-๙]{1,3}[.)]?\s+/, "");

  let quantityText: string | null = null;
  let unit: string | null = null;
  // "2 x 60.00", "2 * 60.00", and "2 % 60.00" (OCR often reads the x as %)
  const times = /([0-9๐-๙]+(?:\.[0-9๐-๙]+)?)\s*([ก-๙A-Za-z]{1,8})?\s*[x×*%@]\s*$/.exec(head);
  // "1 ชุด", "8ตัว", "3 kg" just before the prices
  const counted = /(?:^|\s)([0-9๐-๙]+(?:\.[0-9๐-๙]+)?)\s*([ก-๙A-Za-z.]{1,8})?\s*$/.exec(head);
  const q = times ?? (unitPrice || counted?.[2] ? counted : null);
  if (q && q.index > 0) {
    quantityText = q[1]!;
    unit = q[2] && !/^[x×*%@]$/i.test(q[2]) && !/บาท|baht|thb/i.test(q[2]) ? q[2] : null;
    head = head.slice(0, q.index);
  }
  const description = head.replace(/[\s.:\-–—_|]+$/, "").replace(/^[\s.:\-–—_|]+/, "").trim();
  if (!description) return null;
  return {
    description,
    quantityText,
    unitPriceText: unitPrice?.text ?? null,
    amountText: last.text,
    unit,
    productCode: null,
    discountText: null,
  };
}

/**
 * Turn the text of one document into the raw fields `normalizeExtraction` takes. Give the
 * lines top to bottom; a string is split on its line breaks. The line items come back in
 * the order they are printed, and a description that continues on the next line (with no
 * price of its own) stays one item, its lines joined with "\n".
 */
export function parseReceiptText(input: string | TextLine[], options: ParseTextOptions = {}): RawExtraction {
  const minConfidence = options.minConfidence ?? 80;
  const lines: Line[] = (typeof input === "string" ? input.split(/\r\n|\r|\n/).map((text) => ({ text })) : input)
    .map((l) => {
      const text = tidyOcrText(l.text);
      return {
        text: text.trim(),
        segments: text.split(/\s{4,}/).map((s) => s.trim()).filter(Boolean),
        confidence: (l as TextLine).confidence ?? null,
      };
    })
    .filter((l) => l.text !== "");

  const raw = empty();
  if (lines.length === 0) return raw;
  const uncertain = new Set<string>();
  const low = (line: Line) => line.confidence !== null && line.confidence < minConfidence;
  const mark = (field: string, line: Line) => {
    if (low(line)) uncertain.add(field);
  };

  const all = lines.map((l) => l.text).join("\n");
  raw.documentType = documentTypeOf(all);
  const slip = raw.documentType === "transfer_slip";
  if (raw.documentType === "receipt") raw.documentSubtype = subtypeOf(all);
  if (/\bUSD\b|\$/.test(all)) raw.currency = "USD";

  const used = new Set<number>(); // lines that hold a header field or a total, so they are not items

  // Amount lines: subtotal, VAT, total... The first label a line matches is the one it is.
  const amountField: Record<AmountLabel, keyof RawExtraction> = {
    totalDiscount: "totalDiscountText",
    taxable: "taxableAmountText",
    exempt: "exemptAmountText",
    subtotal: "subtotalText",
    total: "totalText",
    vat: "vatText",
    fee: "feeText",
  };
  const fieldPath: Record<AmountLabel, string> = { totalDiscount: "totalDiscount", taxable: "taxableAmount", exempt: "exemptAmount", subtotal: "subtotal", total: "total", vat: "vat", fee: "fee" };
  let totalsStart = lines.length;
  lines.forEach((line, i) => {
    for (const seg of line.segments) {
      const label = (Object.keys(LABELS) as AmountLabel[]).find((k) => LABELS[k].test(seg));
      if (!label) continue;
      // the amount after the label, in the same column or the next one
      const own = lastAmount(afterLabel(seg, LABELS[label]));
      const next = line.segments[line.segments.indexOf(seg) + 1];
      const amount = own ?? (next ? lastAmount(next) : null);
      if (!amount) continue;
      const key = amountField[label];
      // a later "total" line wins over "ยอดรวม" in a header; keep the first of the others
      if (raw[key] === null || label === "total") {
        // a discount is kept as a positive number, as the model is asked to
        (raw as Record<string, unknown>)[key] = label === "totalDiscount" ? amount.replace(/^-/, "") : amount;
        mark(fieldPath[label], line);
      }
      used.add(i);
      if (!slip && label !== "fee") totalsStart = Math.min(totalsStart, i);
    }
  });

  // Untitled, but with a labelled total: a till receipt. Otherwise this is not a document we read,
  // and, as the model is told to, nothing is taken from it: values from a random page would look real.
  if (raw.documentType === "unknown") {
    if (raw.totalText === null) return empty();
    raw.documentType = "receipt";
  }

  // A slip prints the amount as "จำนวนเงิน 1,500.00" or "Amount".
  if (slip && raw.totalText === null) {
    const i = lines.findIndex((l) => /จำนวน(?:เงิน)?|amount/i.test(l.text) && lastAmount(l.text));
    if (i >= 0) {
      raw.totalText = lastAmount(lines[i]!.text);
      mark("total", lines[i]!);
      used.add(i);
    } else {
      // the largest amount on the slip
      const found = lines.flatMap((l, k) => amountsIn(l.text).map((a) => ({ a, k })));
      const best = found.sort((x, y) => Number(thaiDigitsToArabic(y.a.text).replace(/[^\d.]/g, "")) - Number(thaiDigitsToArabic(x.a.text).replace(/[^\d.]/g, "")))[0];
      if (best) (raw.totalText = best.a.text), mark("total", lines[best.k]!);
    }
  }

  // Tax IDs: 13 digits with a valid check digit. The first is the seller's, a later one the buyer's.
  const taxIds = lines.flatMap((l, i) =>
    [...l.text.matchAll(TAX_ID)].map((m) => ({ text: m[0], i })).filter((t) => isValidThaiTaxId(thaiDigitsToArabic(t.text).replace(/\D/g, ""))),
  );
  if (!slip && taxIds[0]) {
    raw.taxIdText = taxIds[0].text;
    mark("taxId", lines[taxIds[0].i]!);
    used.add(taxIds[0].i);
    const buyer = taxIds.find((t) => t.text.replace(/\D/g, "") !== taxIds[0]!.text.replace(/\D/g, ""));
    if (buyer) (raw.buyerTaxIdText = buyer.text), used.add(buyer.i);
  }

  // Date, time and the document's number: the first that is printed.
  for (const [i, line] of lines.entries()) {
    if (raw.dateText === null) {
      const d = dateIn(line.text, options.today);
      if (d) (raw.dateText = d), mark("date", line), used.add(i);
    }
    if (raw.timeText === null) {
      const t = timeIn(line.text);
      if (t) (raw.timeText = t), mark("time", line), used.add(i);
    }
    if (raw.referenceText === null) {
      for (const seg of line.segments) {
        const m = REFERENCE.exec(seg);
        if (m && /[0-9๐-๙]/.test(m[2]!)) {
          raw.referenceLabel = m[1]!.trim();
          raw.referenceText = m[2]!;
          mark("reference", line);
          used.add(i);
          break;
        }
      }
    }
  }

  // Total in words: "(สี่หมื่นสองพันบาทถ้วน)".
  const words = lines.findIndex((l) => /บาท\s*(?:ถ้วน|.*สตางค์)/.test(l.text) && !/[0-9๐-๙]/.test(l.text));
  if (words >= 0 && !slip) {
    raw.totalInWords = lines[words]!.text.replace(/^[\s(]+|[\s)]+$/g, "");
    used.add(words);
  }

  if (slip) {
    // "จาก / From" is the payer, "ไปยัง / To" the payee: on the same line after the label, or on the next.
    const party = (label: RegExp) => {
      const i = lines.findIndex((l) => label.test(l.segments[0] ?? ""));
      if (i < 0) return null;
      const own = afterLabel(lines[i]!.segments[0]!, label);
      return own && !/^[0-9xX\-*]+$/.test(own) ? own : (lines[i + 1]?.segments[0] ?? null);
    };
    // (\b does not work after Thai letters, which are not "word" characters to a regex)
    raw.payer = party(/^(?:จาก|from|ผู้โอน)(?=[\s:]|$)/i);
    raw.merchant = party(/^(?:ไปยัง|ถึง|to|ผู้รับ(?:เงิน)?)(?=[\s:]|$)/i);
  } else {
    // The shop: the first line, in its first column, that is not a document title, a date or a number.
    const name = lines.findIndex(
      (l) => !TITLE.test(l.segments[0] ?? "") && /\p{L}{2}/u.test(l.segments[0] ?? "") && !dateIn(l.segments[0]!, options.today) && !amountsIn(l.segments[0]!).length,
    );
    if (name >= 0 && name < totalsStart) {
      const first = lines[name]!.segments[0]!;
      const branch = /\(?\s*(สำนักงานใหญ่|head\s*office|สาขา(?:ที่)?\s*[:.]?\s*[\p{L}\p{N}]+)\s*\)?/iu.exec(first);
      if (branch) raw.branch = branch[1]!.trim();
      raw.merchant = (branch ? first.replace(branch[0], "") : first).trim() || null;
      mark("merchant", lines[name]!);
      used.add(name);
      // The address: the lines right below, in the first column, that look like one.
      const address: string[] = [];
      for (let k = name + 1; k < totalsStart && address.length < 4; k++) {
        const seg = lines[k]!.segments[0] ?? "";
        if (TAX_LABEL.test(seg) || BUYER.test(seg) || REFERENCE.test(seg)) break;
        if (!/\p{L}{2}/u.test(seg)) continue; // OCR noise between the lines (a stray mark, a box)
        if (!ADDRESS.test(seg)) break;
        address.push(seg);
        used.add(k);
      }
      raw.merchantAddress = address.length ? address.join("\n") : null;
    }

    // The buyer: the name after "ลูกค้า / Customer", then the address lines below it.
    const buyerLine = lines.findIndex((l, i) => i < totalsStart && BUYER.test(l.segments[0] ?? ""));
    if (buyerLine >= 0) {
      const seg = lines[buyerLine]!.segments[0]!;
      const label = BUYER.exec(seg)!;
      const nameText = seg.slice(label.index + label[0].length).replace(/^[\s:：.\-]+/, "").trim();
      raw.buyerName = nameText || null;
      used.add(buyerLine);
      const address: string[] = [];
      for (let k = buyerLine + 1; k < totalsStart && address.length < 4; k++) {
        const s = lines[k]!.segments[0] ?? "";
        if (TAX_LABEL.test(s) || REFERENCE.test(s)) break;
        if (!/\p{L}{2}/u.test(s)) continue; // OCR noise between the lines (a stray mark, a box)
        if (!ADDRESS.test(s)) break;
        address.push(s);
        used.add(k);
      }
      raw.buyerAddress = address.length ? address.join("\n") : null;
    }
  }

  // Line items: between the item table's header (when there is one) and the first total line.
  if (!slip) {
    const header = lines.findIndex((l, i) => i < totalsStart && ITEM_HEADER.test(l.text) && !amountsIn(l.text).length);
    const rowNumbers = header >= 0 && ROW_NUMBER_HEADER.test(lines[header]!.text);
    const from = header >= 0 ? header + 1 : 0;
    const items: { item: Item; line: Line }[] = [];
    for (let i = from; i < totalsStart; i++) {
      const line = lines[i]!;
      if (used.has(i) || TAX_LABEL.test(line.text)) continue;
      const item = parseItemLine(line.text, rowNumbers);
      if (item) {
        items.push({ item, line });
      } else if (items.length > 0 && !amountsIn(line.text).length && /\p{L}/u.test(line.text)) {
        // a description that continues on the next line, with no price of its own
        const prev = items.at(-1)!.item;
        prev.description += "\n" + line.text.replace(/\s{2,}/g, " ");
      }
    }
    raw.lineItems = items.map((x) => x.item);
    items.forEach((x, k) => {
      if (low(x.line)) uncertain.add(`lineItems.${k}.amount`);
    });
  }

  raw.uncertainFields = [...uncertain];
  return raw;
}

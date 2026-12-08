import { describe, expect, it } from "vitest";
import { toCSV } from "../src/export.js";
import { cleanMultiline, normalizeExtraction, revalidate } from "../src/normalize.js";
import { SAMPLES } from "../src/samples.js";
import { RawExtractionSchema, ReceiptSchema, type RawExtraction } from "../src/schema.js";

const today = new Date("2026-12-09T00:00:00Z");
const quotation = SAMPLES.find((s) => s.id === "quotation")!.raw;

/** A receipt with only the given fields set. */
const raw = (patch: Partial<RawExtraction>): RawExtraction => ({ ...quotation, ...patch });

/** Split CSV text into rows of cells, honouring quoted cells that hold commas, quotes or line breaks. */
function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\r" && s[i + 1] === "\n") {
      row.push(cell), rows.push(row), (row = []), (cell = ""), i++;
    } else cell += c;
  }
  return rows;
}

describe("quotations", () => {
  it("is a document type the model may return", () => {
    expect(RawExtractionSchema.parse(quotation).documentType).toBe("quotation");
  });

  it("reads the sample quotation with nothing to fix", () => {
    const r = normalizeExtraction(quotation, { today });
    expect(ReceiptSchema.parse(r).documentType).toBe("quotation");
    expect(r.reference).toBe("QT-2569-0042");
    expect(r.total).toBe(42372);
    expect(r.flags.filter((f) => f.severity === "error")).toEqual([]);
    // the add-up and VAT checks run as on a receipt
    expect(r.flags.map((f) => f.code)).not.toContain("items_total_mismatch");
    expect(r.flags.map((f) => f.code)).not.toContain("vat_mismatch");
  });

  it("drops what only a receipt has: its title, the payment and the receiver's signature", () => {
    const r = normalizeExtraction(raw({ documentSubtype: "receipt", paymentMethod: "cash", hasSignature: true }), { today });
    expect(r.documentSubtype).toBeNull();
    expect(r.paymentMethod).toBeNull();
    expect(r.hasSignature).toBeNull();
    // the buyer and the seller's address stay
    expect(r.buyerName).toBe("บริษัท ลูกค้าสมมติ จำกัด");
    expect(r.buyerTaxId).toBe("0105555000340");
  });
});

describe("line breaks", () => {
  it("keeps the lines of a wrapped item description and of an address", () => {
    const r = normalizeExtraction(quotation, { today });
    expect(r.lineItems[0]!.description).toBe("ชุดโต๊ะประชุม\nขนาด 240 x 120 ซม.\nสีโอ๊ค");
    expect(r.merchantAddress).toBe("99/9 ถนนสมมติ แขวงตัวอย่าง\nเขตทดสอบ กรุงเทพฯ 10000");
    expect(r.buyerAddress).toBe("1 ซอยตัวอย่าง ถนนทดลอง\nอำเภอเมือง จังหวัดนนทบุรี 11000");
  });

  it("tidies line breaks: CRLF to LF, each line trimmed, blank lines dropped", () => {
    expect(cleanMultiline("  ชุดโต๊ะ \r\n\r\n ขนาด 240 ซม.\rสีโอ๊ค  ")).toBe("ชุดโต๊ะ\nขนาด 240 ซม.\nสีโอ๊ค");
    expect(cleanMultiline(" \n ")).toBeNull();
    expect(cleanMultiline(null)).toBeNull();
  });

  it("keeps names on one line, so they still compare with the bank's record", () => {
    const r = normalizeExtraction(raw({ merchant: "บริษัท ตัวอย่าง\nเฟอร์นิเจอร์ จำกัด", buyerName: "คุณสมมติ\r\nตัวอย่าง" }), { today });
    expect(r.merchant).toBe("บริษัท ตัวอย่าง เฟอร์นิเจอร์ จำกัด");
    expect(r.buyerName).toBe("คุณสมมติ ตัวอย่าง");
  });

  it("writes line breaks into the CSV inside quoted cells, and reads back the same text", () => {
    const r = normalizeExtraction(
      raw({ lineItems: [{ ...quotation.lineItems[0]!, description: 'ชุดโต๊ะ "Oak"\nขนาด 240, 120 ซม.' }], subtotalText: "18,500.00", vatText: null, totalText: "18,500.00", taxableAmountText: null, totalInWords: null }),
      { today },
    );
    const rows = parseCSV(toCSV(r));
    const header = rows[0]!;
    expect(rows).toHaveLength(2);
    expect(rows[1]![header.indexOf("item_description")]).toBe('ชุดโต๊ะ "Oak"\nขนาด 240, 120 ซม.');
    expect(rows[1]![header.indexOf("merchant_address")]).toBe("99/9 ถนนสมมติ แขวงตัวอย่าง\nเขตทดสอบ กรุงเทพฯ 10000");
    expect(rows[1]![header.indexOf("document_type")]).toBe("quotation");
  });
});

describe("line item order", () => {
  it("keeps the printed order through add-on splitting and filled-in quantities", () => {
    const items: RawExtraction["lineItems"] = [
      { description: "ชาไทย", quantityText: "1", unitPriceText: "50.00", amountText: "65.00", unit: null, productCode: null, discountText: null },
      { description: "+ ไข่มุก", quantityText: null, unitPriceText: null, amountText: "15.00", unit: null, productCode: null, discountText: null },
      { description: "ขนมปัง", quantityText: null, unitPriceText: null, amountText: "30.00", unit: null, productCode: null, discountText: null },
      { description: "ชาไทย", quantityText: null, unitPriceText: null, amountText: "50.00", unit: null, productCode: null, discountText: null },
      { description: "ส่วนลด", quantityText: null, unitPriceText: null, amountText: "-10.00", unit: null, productCode: null, discountText: null },
    ];
    const r = normalizeExtraction(
      raw({ documentType: "receipt", lineItems: items, subtotalText: null, vatText: null, taxableAmountText: null, totalInWords: null, totalText: "135.00" }),
      { today },
    );
    expect(r.lineItems.map((i) => i.description)).toEqual(["ชาไทย", "+ ไข่มุก", "ขนมปัง", "ชาไทย", "ส่วนลด"]);
    expect(r.lineItems.map((i) => i.amount)).toEqual([50, 15, 30, 50, -10]);
  });

  it("keeps an order the person changed when the checks run again", () => {
    const r = normalizeExtraction(quotation, { today });
    const swapped = { ...r, lineItems: [r.lineItems[1]!, r.lineItems[0]!, r.lineItems[2]!] };
    expect(revalidate(swapped, { previous: r, today }).lineItems.map((i) => i.description)).toEqual(
      swapped.lineItems.map((i) => i.description),
    );
  });
});

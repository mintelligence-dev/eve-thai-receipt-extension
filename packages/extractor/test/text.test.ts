import { describe, expect, it } from "vitest";
import { normalizeExtraction, revalidate } from "../src/normalize.js";
import { parseReceiptText, tidyOcrText } from "../src/text.js";

const today = new Date("2026-12-09T00:00:00Z");

// What on-device OCR returned for bench/cases/quotation-thai.png (columns kept apart by wide gaps).
const QUOTATION = `บริษัท ตัวอย่างเฟอร์นิเจอร์ จํากัด (สํานักงานใหญ่)            ใบเสนอราคา
99/9 ถนนสมมติ แขวงตัวอย่าง                                                        QUOTATION
เขตทดสอบ กรุงเทพฯ 10000
เลขประจําตัวผู้เสียภาษี 0105555000129                  เลขที่ QT-2569-0042
0                          วันที่ 01/12/2569
ลูกคา บริษัท ลูกคาสมมติ จํากัด                            a            x
©     oo.                                       ยืนราคา 30 วัน
1 ซอยตัวอยาง ถนนทดลอง
อําเภอเมือง จังหวัดนนทบุรี 11000
เลขประจําตัวผู้เสียภาษี 0105555000340
ลําดับ รายการ                             จํานวน      ราคา/หน่วย     จํานวนเงิน
1      ชุดโต๊ะประชุม                         1 ชุด       18,500.00 18,500.00
ขนาด 240 x 120 ซม.
สีโอ๊ค
2       เก้าอี้สํานักงาน รุ่นตัวอย่าง-01              8ตัว         2,450.00 19,600.00
3 ค่าขนส่งและติดตั้ง                   1งาน       1,500.00 1,500.00
รวมเป็นเงิน               39,600.00
ภาษีมูลค่าเพิ่ม 7%           2,772.00
จํานวนเงินรวมทั้งสิ้น       42,372.00
(สี่หมื่นสองพันสามร้อยเจ็ดสิบสองบาทถ้วน)`;

const TILL = `RICE HOUSE
TAX ID 1234567890121
Date 12/05/2026  10:21
Receipt No: 000017
----------------------------------------
Pad kra pao                    60.00
Iced tea                       25.00
Fried egg                      10.00
Discount                      -10.00
----------------------------------------
TOTAL                          85.00
VAT 7% included                 5.56
Thank you`;

describe("tidyOcrText", () => {
  it("writes sara am as one letter and แ as one vowel", () => {
    expect(tidyOcrText("จํากัด เเขวง")).toBe("จำกัด แขวง");
  });
});

describe("parseReceiptText", () => {
  it("reads a quotation: seller, buyer, number, date, totals and the total in words", () => {
    const raw = parseReceiptText(QUOTATION, { today });
    expect(raw).toMatchObject({
      documentType: "quotation",
      merchant: "บริษัท ตัวอย่างเฟอร์นิเจอร์ จำกัด",
      branch: "สำนักงานใหญ่",
      merchantAddress: "99/9 ถนนสมมติ แขวงตัวอย่าง\nเขตทดสอบ กรุงเทพฯ 10000",
      taxIdText: "0105555000129",
      referenceText: "QT-2569-0042",
      dateText: "01/12/2569",
      buyerName: "บริษัท ลูกคาสมมติ จำกัด",
      buyerAddress: "1 ซอยตัวอยาง ถนนทดลอง\nอำเภอเมือง จังหวัดนนทบุรี 11000",
      buyerTaxIdText: "0105555000340",
      subtotalText: "39,600.00",
      vatText: "2,772.00",
      totalText: "42,372.00",
      totalInWords: "สี่หมื่นสองพันสามร้อยเจ็ดสิบสองบาทถ้วน",
    });
  });

  it("keeps the items in the printed order, drops the row numbers, and keeps a wrapped description as one item", () => {
    const items = parseReceiptText(QUOTATION, { today }).lineItems;
    expect(items.map((i) => [i.description, i.quantityText, i.unit, i.unitPriceText, i.amountText])).toEqual([
      ["ชุดโต๊ะประชุม\nขนาด 240 x 120 ซม.\nสีโอ๊ค", "1", "ชุด", "18,500.00", "18,500.00"],
      ["เก้าอี้สำนักงาน รุ่นตัวอย่าง-01", "8", "ตัว", "2,450.00", "19,600.00"],
      ["ค่าขนส่งและติดตั้ง", "1", "งาน", "1,500.00", "1,500.00"],
    ]);
  });

  it("gives a quotation that adds up and has nothing to fix, with the no-AI warning", () => {
    const r = normalizeExtraction(parseReceiptText(QUOTATION, { today }), { today, reader: "ocr" });
    expect(r.flags.filter((f) => f.severity === "error")).toEqual([]);
    expect(r.flags.map((f) => f.code)).toEqual(["read_without_ai"]);
    expect(r.total).toBe(42372);
  });

  it("reads an untitled till receipt by its labelled total", () => {
    const raw = parseReceiptText(TILL, { today });
    expect(raw).toMatchObject({
      documentType: "receipt",
      merchant: "RICE HOUSE",
      taxIdText: "1234567890121",
      dateText: "12/05/2026",
      timeText: "10:21",
      referenceText: "000017",
      totalText: "85.00",
      vatText: "5.56",
    });
    expect(raw.lineItems.map((i) => [i.description, i.amountText])).toEqual([
      ["Pad kra pao", "60.00"],
      ["Iced tea", "25.00"],
      ["Fried egg", "10.00"],
      ["Discount", "-10.00"],
    ]);
    const r = normalizeExtraction(raw, { today, reader: "ocr" });
    expect(r.flags.map((f) => f.code)).toEqual(["read_without_ai"]);
  });

  it("reads quantity × unit price, also when OCR wrote the x as %", () => {
    const raw = parseReceiptText("ใบเสร็จรับเงิน\nข้าวมันไก่ต้ม ๒ % ๖๐.๐๐ ๑๒๐.๐๐\nน้ำเปล่า 2 x 10.00 20.00\nรวมทั้งสิ้น 140.00", { today });
    expect(raw.documentSubtype).toBe("receipt");
    expect(raw.lineItems.map((i) => [i.description, i.quantityText, i.unitPriceText, i.amountText])).toEqual([
      ["ข้าวมันไก่ต้ม", "๒", "๖๐.๐๐", "๑๒๐.๐๐"],
      ["น้ำเปล่า", "2", "10.00", "20.00"],
    ]);
  });

  it("reads a transfer slip: payer, payee, amount, fee and reference", () => {
    const raw = parseReceiptText(
      `โอนเงินสำเร็จ
12 ต.ค. 69 14:05 น.
จาก นาย สมมติ ตัวอย่าง
ธ.ตัวอย่าง xxx-x-x1234-x
ไปยัง
ร้านตัวอย่าง
จำนวนเงิน 1,250.00 บาท
ค่าธรรมเนียม 0.00 บาท
รหัสอ้างอิง 202610121405ABC123`,
      { today },
    );
    expect(raw).toMatchObject({
      documentType: "transfer_slip",
      payer: "นาย สมมติ ตัวอย่าง",
      merchant: "ร้านตัวอย่าง",
      totalText: "1,250.00",
      feeText: "0.00",
      referenceText: "202610121405ABC123",
      dateText: "12 ต.ค. 69",
      timeText: "14:05",
      lineItems: [],
      taxIdText: null,
    });
  });

  it("takes nothing from a page that is not a receipt, quotation or slip", () => {
    const raw = parseReceiptText("Meeting notes / บันทึกการประชุม\n1. Marketing budget for Q3: 12,000 baht\nAction: ask finance to confirm the total.");
    expect(raw.documentType).toBe("unknown");
    expect(raw.merchant).toBeNull();
    expect(raw.lineItems).toEqual([]);
    expect(normalizeExtraction(raw, { reader: "ocr" }).flags.map((f) => f.code)).toContain("not_a_receipt");
    expect(parseReceiptText("").documentType).toBe("unknown");
  });

  it("marks the fields of lines read with low confidence as uncertain", () => {
    const lines = TILL.split("\n").map((text) => ({ text, confidence: /TOTAL|Iced/.test(text) ? 40 : 95 }));
    const raw = parseReceiptText(lines, { today });
    expect(raw.uncertainFields.sort()).toEqual(["lineItems.1.amount", "total"]);
    expect(parseReceiptText(lines, { today, minConfidence: 30 }).uncertainFields).toEqual([]);
  });

  it("keeps the no-AI warning when the person edits the result", () => {
    const r = normalizeExtraction(parseReceiptText(TILL, { today }), { today, reader: "ocr" });
    const edited = revalidate({ ...r, merchant: "RICE HOUSE 2" }, { previous: r, today });
    expect(edited.flags.map((f) => f.code)).toContain("read_without_ai");
  });
});

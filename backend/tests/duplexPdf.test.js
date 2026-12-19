const { PDFDocument } = require('pdf-lib');
const { calculateDuplexLayout, prepareDuplexPdf } = require('../src/utils/duplexPdf');

describe('Duplex Printing for Multiple PDF Files', () => {
  // Helper to create synthetic PDFs with a specific number of pages
  async function createTestPdf(pageCount, label = 'Test') {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pageCount; i++) {
      const page = doc.addPage([595.28, 841.89]); // Standard A4 dimensions
      // Note: we could add text or annotations if needed
    }
    return await doc.save();
  }

  describe('calculateDuplexLayout logic', () => {
    it('Scenario 1: PDF 1 (3 pages) + PDF 2 (4 pages) with duplex=true', () => {
      // PDF 1 has 3 pages (odd) -> needs blank page on Sheet 2 Back
      // PDF 2 starts on Sheet 3 Front
      const layout = calculateDuplexLayout([3, 4], true);

      expect(layout.totalPages).toBe(8);
      expect(layout.blankPagesInserted).toBe(1);
      expect(layout.physicalSheets).toBe(4);

      // Verify sheet sequence:
      // Sheet 1: Front = PDF 1 page 1, Back = PDF 1 page 2
      expect(layout.sheetLayout[0].front).toEqual({ docIndex: 0, docPage: 1, isBlank: false });
      expect(layout.sheetLayout[0].back).toEqual({ docIndex: 0, docPage: 2, isBlank: false });

      // Sheet 2: Front = PDF 1 page 3, Back = BLANK PAGE
      expect(layout.sheetLayout[1].front).toEqual({ docIndex: 0, docPage: 3, isBlank: false });
      expect(layout.sheetLayout[1].back.isBlank).toBe(true);

      // Sheet 3: Front = PDF 2 page 1 (STARTS ON NEW SHEET!), Back = PDF 2 page 2
      expect(layout.sheetLayout[2].front).toEqual({ docIndex: 1, docPage: 1, isBlank: false });
      expect(layout.sheetLayout[2].back).toEqual({ docIndex: 1, docPage: 2, isBlank: false });

      // Sheet 4: Front = PDF 2 page 3, Back = PDF 2 page 4
      expect(layout.sheetLayout[3].front).toEqual({ docIndex: 1, docPage: 3, isBlank: false });
      expect(layout.sheetLayout[3].back).toEqual({ docIndex: 1, docPage: 4, isBlank: false });

      // Crucial assertion: Verify no physical sheet has pages from both PDF 1 and PDF 2!
      for (const sheet of layout.sheetLayout) {
        if (!sheet.front.isBlank && !sheet.back.isBlank) {
          expect(sheet.front.docIndex).toBe(sheet.back.docIndex);
        }
      }
    });

    it('Scenario 2: PDF 1 (4 pages - even) + PDF 2 (4 pages - even) with duplex=true', () => {
      // Both are even -> no blank pages needed!
      const layout = calculateDuplexLayout([4, 4], true);

      expect(layout.totalPages).toBe(8);
      expect(layout.blankPagesInserted).toBe(0);
      expect(layout.physicalSheets).toBe(4);

      // Sheet 1 & 2: PDF 1
      expect(layout.sheetLayout[0].front.docIndex).toBe(0);
      expect(layout.sheetLayout[0].back.docIndex).toBe(0);
      expect(layout.sheetLayout[1].front.docIndex).toBe(0);
      expect(layout.sheetLayout[1].back.docIndex).toBe(0);

      // Sheet 3 & 4: PDF 2 starts cleanly on Sheet 3 Front
      expect(layout.sheetLayout[2].front).toEqual({ docIndex: 1, docPage: 1, isBlank: false });
      expect(layout.sheetLayout[2].back).toEqual({ docIndex: 1, docPage: 2, isBlank: false });
      expect(layout.sheetLayout[3].front).toEqual({ docIndex: 1, docPage: 3, isBlank: false });
      expect(layout.sheetLayout[3].back).toEqual({ docIndex: 1, docPage: 4, isBlank: false });
    });

    it('Scenario 3: PDF 1 (3 pages - odd) + PDF 2 (3 pages - odd) with duplex=true', () => {
      // PDF 1 has 3 pages -> gets 1 blank page (Sheet 2 Back).
      // PDF 2 starts on Sheet 3 Front.
      // PDF 2 has 3 pages -> Sheet 3 Front (p1), Sheet 3 Back (p2), Sheet 4 Front (p3).
      // Sheet 4 Back is left blank by the printer naturally. No trailing blank page inserted.
      const layout = calculateDuplexLayout([3, 3], true);

      expect(layout.totalPages).toBe(7);
      expect(layout.blankPagesInserted).toBe(1);
      expect(layout.physicalSheets).toBe(4);

      // Sheet 2 back must be blank
      expect(layout.sheetLayout[1].front).toEqual({ docIndex: 0, docPage: 3, isBlank: false });
      expect(layout.sheetLayout[1].back.isBlank).toBe(true);

      // Sheet 3 front must be PDF 2 page 1
      expect(layout.sheetLayout[2].front).toEqual({ docIndex: 1, docPage: 1, isBlank: false });
    });

    it('Scenario 4: 3 files with mixed odd/even counts [1, 3, 2] with duplex=true', () => {
      // Doc 0: 1 page (odd) -> Sheet 1 Front, Back is blank.
      // Doc 1: 3 pages (odd) -> Starts on Sheet 2 Front! Sheet 2 Back = p2, Sheet 3 Front = p3, Sheet 3 Back = blank.
      // Doc 2: 2 pages (even) -> Starts on Sheet 4 Front! Sheet 4 Back = p2.
      const layout = calculateDuplexLayout([1, 3, 2], true);

      expect(layout.totalPages).toBe(8); // (1+1) + (3+1) + 2 = 8
      expect(layout.blankPagesInserted).toBe(2);
      expect(layout.physicalSheets).toBe(4);

      // Sheet 1: Doc 0 (p1) + blank
      expect(layout.sheetLayout[0].front.docIndex).toBe(0);
      expect(layout.sheetLayout[0].back.isBlank).toBe(true);

      // Sheet 2: Doc 1 starts on new sheet!
      expect(layout.sheetLayout[1].front).toEqual({ docIndex: 1, docPage: 1, isBlank: false });
      expect(layout.sheetLayout[1].back).toEqual({ docIndex: 1, docPage: 2, isBlank: false });

      // Sheet 3: Doc 1 (p3) + blank
      expect(layout.sheetLayout[2].front).toEqual({ docIndex: 1, docPage: 3, isBlank: false });
      expect(layout.sheetLayout[2].back.isBlank).toBe(true);

      // Sheet 4: Doc 2 starts on new sheet!
      expect(layout.sheetLayout[3].front).toEqual({ docIndex: 2, docPage: 1, isBlank: false });
      expect(layout.sheetLayout[3].back).toEqual({ docIndex: 2, docPage: 2, isBlank: false });
    });

    it('Scenario 5: Single-sided printing (duplex=false) keeps original behavior unchanged', () => {
      // PDF 1 (3 pages) + PDF 2 (4 pages) with duplex = false
      const layout = calculateDuplexLayout([3, 4], false);

      expect(layout.totalPages).toBe(7);
      expect(layout.blankPagesInserted).toBe(0);
      expect(layout.physicalSheets).toBe(7);

      // All pages are strictly preserved in sequential order without blank pages
      for (let i = 0; i < 7; i++) {
        expect(layout.sheetLayout[i].front.isBlank).toBe(false);
        expect(layout.sheetLayout[i].back).toBeNull();
      }
    });

    it('Scenario 6: Single PDF file with odd pages does not insert blank page', () => {
      const layout = calculateDuplexLayout([3], true);

      expect(layout.totalPages).toBe(3);
      expect(layout.blankPagesInserted).toBe(0);
      expect(layout.physicalSheets).toBe(2);
    });
  });

  describe('prepareDuplexPdf with real PDF binaries', () => {
    it('should generate a valid PDF with correct page count and blank pages for duplex', async () => {
      const pdf1Bytes = await createTestPdf(3);
      const pdf2Bytes = await createTestPdf(4);

      // Execute duplex preparation
      const result = await prepareDuplexPdf([pdf1Bytes, pdf2Bytes], true);

      expect(result.pageCount).toBe(8);
      expect(result.layout.blankPagesInserted).toBe(1);
      expect(result.layout.physicalSheets).toBe(4);

      // Load back the generated PDF binary to verify structural integrity
      const loadedPdf = await PDFDocument.load(result.mergedPdfBytes);
      expect(loadedPdf.getPageCount()).toBe(8);

      // Verify page dimensions of all pages match A4
      for (let i = 0; i < 8; i++) {
        const page = loadedPdf.getPage(i);
        const { width, height } = page.getSize();
        expect(Math.round(width)).toBe(595);
        expect(Math.round(height)).toBe(842);
      }
    });

    it('should generate a valid PDF with untouched page count when duplex=false', async () => {
      const pdf1Bytes = await createTestPdf(3);
      const pdf2Bytes = await createTestPdf(4);

      const result = await prepareDuplexPdf([pdf1Bytes, pdf2Bytes], false);

      expect(result.pageCount).toBe(7);
      expect(result.layout.blankPagesInserted).toBe(0);

      const loadedPdf = await PDFDocument.load(result.mergedPdfBytes);
      expect(loadedPdf.getPageCount()).toBe(7);
    });
  });
});

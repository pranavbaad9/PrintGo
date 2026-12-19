const { PDFDocument } = require('pdf-lib');

/**
 * Calculates page counts, blank page insertions, and sheet layout for multiple documents.
 * 
 * Rules:
 * 1. Preserves the original order of all uploaded files and their pages.
 * 2. When duplex (double-sided) is active:
 *    - For each document except the last one:
 *      - If document has an odd number of pages, exactly 1 blank page is inserted
 *        so that the next document begins on the front side of a new physical sheet.
 *      - If document has an even number of pages, no blank page is inserted.
 *    - The last document does not receive an extra blank page between documents.
 * 3. When single-sided is active:
 *    - No blank pages are inserted. All pages are printed sequentially.
 * 
 * @param {number[]} documentPageCounts - Array of page counts for each uploaded file
 * @param {boolean} isDuplex - Whether duplex (double-sided) printing is selected
 * @returns {Object} { totalPages, blankPagesInserted, pageMapping, sheetLayout, physicalSheets }
 */
function calculateDuplexLayout(documentPageCounts, isDuplex) {
  if (!documentPageCounts || documentPageCounts.length === 0) {
    return {
      totalPages: 0,
      blankPagesInserted: 0,
      pageMapping: [],
      sheetLayout: [],
      physicalSheets: 0
    };
  }

  const pageMapping = [];
  let blankPagesInserted = 0;

  for (let docIdx = 0; docIdx < documentPageCounts.length; docIdx++) {
    const pageCount = documentPageCounts[docIdx];
    const isLastDoc = docIdx === documentPageCounts.length - 1;

    // Add all original pages of the document
    for (let p = 1; p <= pageCount; p++) {
      pageMapping.push({
        docIndex: docIdx,
        docPage: p,
        isBlank: false
      });
    }

    // Insert a blank page if duplex, not the last document, and page count is odd
    if (isDuplex && !isLastDoc && (pageCount % 2 !== 0)) {
      pageMapping.push({
        docIndex: docIdx,
        docPage: null,
        isBlank: true
      });
      blankPagesInserted++;
    }
  }

  // Generate physical sheet-by-sheet mapping to verify front/back alignment
  const sheetLayout = [];
  if (isDuplex) {
    for (let i = 0; i < pageMapping.length; i += 2) {
      const front = pageMapping[i];
      const back = (i + 1 < pageMapping.length)
        ? pageMapping[i + 1]
        : { isBlank: true, docIndex: null, docPage: null, autoTrailing: true };

      sheetLayout.push({
        sheetNumber: Math.floor(i / 2) + 1,
        front,
        back
      });
    }
  } else {
    for (let i = 0; i < pageMapping.length; i++) {
      sheetLayout.push({
        sheetNumber: i + 1,
        front: pageMapping[i],
        back: null // Single-sided: back of physical sheet is left unprinted
      });
    }
  }

  return {
    totalPages: pageMapping.length,
    blankPagesInserted,
    pageMapping,
    sheetLayout,
    physicalSheets: sheetLayout.length
  };
}

/**
 * Merges multiple PDF buffers/Uint8Arrays into a single PDF document.
 * If isDuplex is true, inserts blank pages after odd-page documents (except the last).
 * 
 * @param {Array<Uint8Array|ArrayBuffer>} pdfBuffers - List of PDF byte buffers
 * @param {boolean} isDuplex - Whether duplex printing is active
 * @returns {Promise<{ mergedPdf: PDFDocument, mergedPdfBytes: Uint8Array, pageCount: number, layout: Object }>}
 */
async function prepareDuplexPdf(pdfBuffers, isDuplex) {
  const mergedPdf = await PDFDocument.create();
  const documentPageCounts = [];

  for (let i = 0; i < pdfBuffers.length; i++) {
    const buffer = pdfBuffers[i];
    const pdf = await PDFDocument.load(buffer);
    const pageCount = pdf.getPageCount();
    documentPageCounts.push(pageCount);

    const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
    copiedPages.forEach((page) => mergedPdf.addPage(page));

    // If duplex and not last doc and page count is odd, append a blank page
    if (isDuplex && i < pdfBuffers.length - 1 && (pageCount % 2 !== 0)) {
      const lastPage = mergedPdf.getPage(mergedPdf.getPageCount() - 1);
      const { width, height } = lastPage.getSize();
      mergedPdf.addPage([width, height]);
    }
  }

  const layout = calculateDuplexLayout(documentPageCounts, isDuplex);
  const mergedPdfBytes = await mergedPdf.save();

  return {
    mergedPdf,
    mergedPdfBytes,
    pageCount: mergedPdf.getPageCount(),
    documentPageCounts,
    layout
  };
}

module.exports = {
  calculateDuplexLayout,
  prepareDuplexPdf
};

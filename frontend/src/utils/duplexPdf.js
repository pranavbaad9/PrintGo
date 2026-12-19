import { PDFDocument } from 'pdf-lib';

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
export function calculateDuplexLayout(documentPageCounts, isDuplex) {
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

    for (let p = 1; p <= pageCount; p++) {
      pageMapping.push({
        docIndex: docIdx,
        docPage: p,
        isBlank: false
      });
    }

    if (isDuplex && !isLastDoc && (pageCount % 2 !== 0)) {
      pageMapping.push({
        docIndex: docIdx,
        docPage: null,
        isBlank: true
      });
      blankPagesInserted++;
    }
  }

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
        back: null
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
 * Inspects a list of files and extracts their individual page counts.
 * 
 * @param {File[]} files - List of uploaded files
 * @returns {Promise<number[]>} Array of page counts
 */
export async function getDocumentPageCounts(files) {
  const counts = [];
  for (const file of files) {
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await PDFDocument.load(arrayBuffer);
      counts.push(pdf.getPageCount());
    } else if (file.type.startsWith('image/')) {
      counts.push(1);
    } else {
      counts.push(1);
    }
  }
  return counts;
}

/**
 * Merges multiple files (PDFs and images) into a single PDF with duplex awareness.
 * 
 * @param {File[]} files - List of File objects
 * @param {boolean} isDuplex - Whether duplex printing is active
 * @returns {Promise<{ mergedPdfBytes: Uint8Array, pageCount: number, documentPageCounts: number[], layout: Object }>}
 */
export async function mergeFilesForPrint(files, isDuplex) {
  const mergedPdf = await PDFDocument.create();
  const documentPageCounts = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const arrayBuffer = await file.arrayBuffer();
    let pageCount = 0;

    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const pdf = await PDFDocument.load(arrayBuffer);
      pageCount = pdf.getPageCount();
      const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
      copiedPages.forEach((page) => mergedPdf.addPage(page));
    } else if (file.type.startsWith('image/')) {
      pageCount = 1;
      let image;
      if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
        image = await mergedPdf.embedPng(arrayBuffer);
      } else {
        image = await mergedPdf.embedJpg(arrayBuffer);
      }
      const page = mergedPdf.addPage([image.width, image.height]);
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
    } else {
      throw new Error(`Cannot merge ${file.name}. Only PDFs and Images can be merged together.`);
    }

    documentPageCounts.push(pageCount);

    // If duplex printing, not the last file, and pageCount is odd:
    // insert a blank page so that the next file starts on the front side of a new sheet of paper.
    if (isDuplex && i < files.length - 1 && (pageCount % 2 !== 0)) {
      const lastPage = mergedPdf.getPage(mergedPdf.getPageCount() - 1);
      const { width, height } = lastPage.getSize();
      mergedPdf.addPage([width, height]);
    }
  }

  const layout = calculateDuplexLayout(documentPageCounts, isDuplex);
  const mergedPdfBytes = await mergedPdf.save();

  return {
    mergedPdfBytes,
    pageCount: mergedPdf.getPageCount(),
    documentPageCounts,
    layout
  };
}

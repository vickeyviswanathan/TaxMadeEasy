export class PdfPasswordRequiredError extends Error {
  readonly code = 'PDF_PASSWORD_REQUIRED';
  readonly incorrectPassword: boolean;
  constructor(incorrectPassword = false) {
    super(incorrectPassword ? 'Incorrect PDF password. Try again.' : 'This PDF is password-protected.');
    this.name = 'PdfPasswordRequiredError';
    this.incorrectPassword = incorrectPassword;
  }
}

export interface ExtractedDocumentText {
  text: string;
  pageCount: number;
  usedOcr: boolean;
}

async function runBrowserOcr(imageSource: Blob | HTMLCanvasElement | File, onProgress?: (msg: string) => void): Promise<string> {
  onProgress?.('Loading local OCR engine (first time only)...');
  const Tesseract = await import('tesseract.js');
  const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
  const worker = await Tesseract.createWorker('eng', 1, {
    workerPath: new URL('./ocr/worker.min.js', base).href,
    corePath: new URL('./ocr/tesseract-core-lstm.wasm.js', base).href,
    langPath: new URL('./ocr/lang-data', base).href,
    workerBlobURL: false,
    logger: info => {
      if (info.status === 'recognizing text' && typeof info.progress === 'number') {
        onProgress?.(`Running local OCR (${Math.round(info.progress * 100)}%)...`);
      }
    },
  });
  try {
    const result = await worker.recognize(imageSource);
    return result.data.text || '';
  } finally {
    await worker.terminate();
  }
}

export async function extractTextFromImageFile(file: File, onProgress?: (msg: string) => void): Promise<ExtractedDocumentText> {
  const text = await runBrowserOcr(file, onProgress);
  return { text, pageCount: 1, usedOcr: true };
}

export async function extractTextFromPdfBuffer(
  buffer: ArrayBuffer,
  password?: string,
  onProgress?: (msg: string) => void
): Promise<ExtractedDocumentText> {
  const pdfjs = await import('pdfjs-dist');
  // Configure bundled worker URL for Vite browser builds
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  }

  let doc;
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer.slice(0)),
      password: password || undefined,
    });
    doc = await loadingTask.promise;
  } catch (err: unknown) {
    const e = err as { name?: string; code?: number };
    if (e?.name === 'PasswordException') {
      throw new PdfPasswordRequiredError(e.code === 2);
    }
    throw err;
  }

  const maxPages = Math.min(doc.numPages, 25);
  const chunks: string[] = [];
  for (let i = 1; i <= maxPages; i++) {
    onProgress?.(`Reading PDF page ${i} of ${maxPages}...`);
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map(item => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (line) chunks.push(line);
  }

  const nativeText = chunks.join('\n');
  if (nativeText.replace(/\s/g, '').length >= 40) {
    return { text: nativeText, pageCount: doc.numPages, usedOcr: false };
  }

  // Fallback: scanned/image-only PDF -> render up to 3 pages locally & run Tesseract OCR
  if (typeof document === 'undefined') {
    return { text: nativeText, pageCount: doc.numPages, usedOcr: false };
  }

  const ocrPages = Math.min(doc.numPages, 3);
  const ocrChunks: string[] = [];
  for (let i = 1; i <= ocrPages; i++) {
    onProgress?.(`Scanned PDF detected — OCR page ${i} of ${ocrPages}...`);
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.8 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    const pageText = await runBrowserOcr(canvas, onProgress);
    if (pageText.trim()) ocrChunks.push(pageText.trim());
  }

  return { text: ocrChunks.join('\n'), pageCount: doc.numPages, usedOcr: true };
}

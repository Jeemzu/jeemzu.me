import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { read, utils } from 'xlsx';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface StatementInput {
  text: string;
  images: string[];
}

const MAX_FILE_BYTES = 10_000_000;
const MAX_IMAGE_BYTES = 6_000_000;
const MAX_TEXT = 100_000;
const MAX_PAGES = 12;

async function jpegBase64(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Could not render a PDF page.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export async function prepareStatements(files: File[]): Promise<StatementInput> {
  if (!files.length) throw new Error('Select at least one statement.');
  if (files.length > 20 || files.reduce((total, file) => total + file.size, 0) > 30_000_000)
    throw new Error('Select at most 20 files totaling 30 MB.');
  const result: StatementInput = { text: '', images: [] };
  let imageBytes = 0;
  for (const file of files) {
    if (file.size === 0 || file.size > MAX_FILE_BYTES)
      throw new Error('Each statement must be nonempty and no larger than 10 MB.');
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (extension === 'pdf') {
      const task = getDocument({ data: await file.arrayBuffer() });
      try {
        const pdf = await task.promise;
        if (result.images.length + pdf.numPages > MAX_PAGES)
          throw new Error('Select no more than 12 PDF pages at a time.');
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const original = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(1500 / original.width, 2200 / original.height) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not render a PDF page.');
          await page.render({ canvasContext: context, viewport }).promise;
          const image = await jpegBase64(canvas);
          imageBytes += Math.ceil(image.length * 3 / 4);
          if (imageBytes > MAX_IMAGE_BYTES) throw new Error('PDF pages are too large to analyze together.');
          result.images.push(image);
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
        }
      } finally {
        await task.destroy();
      }
    } else if (extension === 'csv' || extension === 'xlsx') {
      const workbook = read(await file.arrayBuffer(), { type: 'array', cellFormula: false });
      for (const sheet of workbook.SheetNames) {
        const text = utils.sheet_to_csv(workbook.Sheets[sheet]);
        if (!text.trim()) continue;
        result.text += `\nStatement table:\n${text}\n`;
        if (result.text.length > MAX_TEXT)
          throw new Error('Statement tables exceed 100,000 characters. Select fewer files.');
      }
    } else {
      throw new Error('Choose PDF, CSV, or XLSX statements.');
    }
  }
  if (!result.text.trim() && result.images.length === 0) throw new Error('The selected statements are empty.');
  return result;
}

import { JecCrypto } from "./jecc.js";

const PDFJS_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const PDFJS_WORKER_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
const DRAFT_DB_NAME = "jec_book_builder_db";
const DRAFT_STORE_NAME = "draft_pages";
const DRAFT_RECORD_KEY = "active_builder_pages";

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base"
});

function compareNaturalStrings(a, b) {
  return naturalCollator.compare(String(a || ""), String(b || ""));
}

function uint8ToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

function openBuilderDraftDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB tidak didukung browser."));
      return;
    }
    const req = window.indexedDB.open(DRAFT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE_NAME)) {
        db.createObjectStore(DRAFT_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeDraftPagesToIdb(pages) {
  try {
    const db = await openBuilderDraftDb();
    const serializable = pages.map((p) => ({
      id: p.id,
      fileName: p.fileName,
      label: p.label,
      webpBlob: p.webpBlob
    }));
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readwrite");
      tx.objectStore(DRAFT_STORE_NAME).put(serializable, DRAFT_RECORD_KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Abaikan jika mode private browser membatasi kuota IndexedDB
  }
}

async function readDraftPagesFromIdb() {
  try {
    const db = await openBuilderDraftDb();
    const rows = await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readonly");
      const req = tx.objectStore(DRAFT_STORE_NAME).get(DRAFT_RECORD_KEY);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function deleteDraftPagesFromIdb() {
  try {
    const db = await openBuilderDraftDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readwrite");
      tx.objectStore(DRAFT_STORE_NAME).delete(DRAFT_RECORD_KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Abaikan error storage
  }
}

async function ensurePdfJsLoaded() {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
    return window.pdfjsLib;
  }
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PDFJS_CDN;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Gagal memuat library PDF.js dari CDN."));
    document.head.appendChild(script);
  });
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
  return window.pdfjsLib;
}

async function convertImageFileToWebpBlob(file, maxWidth = 1440, quality = 0.86) {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Gagal membaca gambar ${file.name}`));
      el.src = bitmapUrl;
    });

    let targetW = img.naturalWidth || img.width || 1000;
    let targetH = img.naturalHeight || img.height || 1400;
    if (targetW > maxWidth) {
      const ratio = maxWidth / targetW;
      targetW = Math.round(targetW * ratio);
      targetH = Math.round(targetH * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webpBlob = await new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/webp", quality);
    });
    if (!webpBlob) throw new Error(`Gagal konversi WebP untuk ${file.name}`);
    return webpBlob;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export class BookBuilderManager {
  constructor() {
    this.pages = [];
  }

  getPages() {
    return this.pages;
  }

  async persistDraft() {
    await writeDraftPagesToIdb(this.pages);
  }

  async restoreDraft() {
    const saved = await readDraftPagesFromIdb();
    if (!saved.length) return 0;

    this.pages.forEach((p) => {
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });

    this.pages = saved
      .filter((item) => item && item.webpBlob)
      .map((item, idx) => ({
        id: item.id || `restored_${idx}`,
        fileName: item.fileName || `page_${idx + 1}.webp`,
        label: item.label || `Halaman ${idx + 1}`,
        webpBlob: item.webpBlob,
        previewUrl: URL.createObjectURL(item.webpBlob)
      }));

    return this.pages.length;
  }

  sortPagesNatural(order = "asc") {
    const dir = order === "desc" ? -1 : 1;
    this.pages.sort((a, b) => {
      const keyA = a.fileName || a.label || "";
      const keyB = b.fileName || b.label || "";
      return compareNaturalStrings(keyA, keyB) * dir;
    });
    this.persistDraft();
  }

  reorderPage(fromIndex, toIndex) {
    const from = Number(fromIndex);
    const to = Number(toIndex);
    if (
      Number.isNaN(from) ||
      Number.isNaN(to) ||
      from < 0 ||
      to < 0 ||
      from >= this.pages.length ||
      to >= this.pages.length ||
      from === to
    ) {
      return false;
    }
    const [movedItem] = this.pages.splice(from, 1);
    this.pages.splice(to, 0, movedItem);
    this.persistDraft();
    return true;
  }

  movePage(index, delta) {
    return this.reorderPage(index, index + delta);
  }

  movePageToNumber(fromIndex, targetPageNumber) {
    const toIndex = Math.max(0, Math.min(this.pages.length - 1, Number(targetPageNumber) - 1));
    return this.reorderPage(fromIndex, toIndex);
  }

  removePage(index) {
    const item = this.pages[index];
    if (!item) return;
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    this.pages.splice(index, 1);
    this.persistDraft();
  }

  async clearAll() {
    this.pages.forEach((p) => {
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });
    this.pages = [];
    await deleteDraftPagesFromIdb();
  }

  async addImageFiles(fileList, onProgress = () => {}) {
    const files = Array.from(fileList || []).sort((a, b) =>
      compareNaturalStrings(a.name, b.name)
    );
    if (!files.length) return;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const pct = Math.round(((i + 1) / files.length) * 100);
      onProgress(pct, `Mengonversi (${i + 1}/${files.length}): ${f.name}`);

      const webpBlob = await convertImageFileToWebpBlob(f);
      const previewUrl = URL.createObjectURL(webpBlob);
      this.pages.push({
        id: `pg_${Date.now().toString(36)}_${i}`,
        fileName: f.name,
        label: f.name.replace(/\.[^.]+$/, ""),
        webpBlob,
        previewUrl
      });
    }
    await this.persistDraft();
  }

  async addPdfFile(pdfFile, onProgress = () => {}) {
    if (!pdfFile) return;
    onProgress(5, "Memuat mesin pembaca PDF...");
    const pdfjsLib = await ensurePdfJsLoaded();
    const arrayBuf = await pdfFile.arrayBuffer();
    const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
    const total = pdfDoc.numPages;

    for (let p = 1; p <= total; p++) {
      const pct = Math.round((p / total) * 100);
      onProgress(pct, `Merender halaman PDF ${p} / ${total}...`);

      const page = await pdfDoc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.2, Math.max(1.4, 1300 / baseViewport.width));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;

      const webpBlob = await new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/webp", 0.86);
      });
      const previewUrl = URL.createObjectURL(webpBlob);
      const padNum = String(p).padStart(4, "0");

      this.pages.push({
        id: `pdf_${Date.now().toString(36)}_${p}`,
        fileName: `${pdfFile.name}_page_${padNum}.webp`,
        label: `PDF Hal. ${p}`,
        webpBlob,
        previewUrl
      });
    }
    await this.persistDraft();
  }

  async addCustomTemplatePage({
    title = "ENGLISH MODULE",
    subtitle = "Jagat Education Center",
    badge = "UNIT 01",
    bgColor = "#1e3a8a",
    accentColor = "#f59e0b",
    insertAtTop = true
  }) {
    const W = 1200;
    const H = 1600;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
    ctx.beginPath();
    ctx.arc(W * 0.88, H * 0.14, 340, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = accentColor;
    ctx.fillRect(96, 130, 14, 1340);

    ctx.fillStyle = accentColor;
    ctx.font = "bold 36px system-ui, sans-serif";
    ctx.fillText(String(badge).toUpperCase(), 150, 240);

    ctx.fillStyle = "#ffffff";
    ctx.font = "800 84px system-ui, sans-serif";
    const words = String(title).split(/\s+/);
    let line = "";
    let y = 390;
    for (const word of words) {
      const testLine = line ? `${line} ${word}` : word;
      if (ctx.measureText(testLine).width > 920 && line) {
        ctx.fillText(line, 150, y);
        line = word;
        y += 104;
      } else {
        line = testLine;
      }
    }
    if (line) ctx.fillText(line, 150, y);

    ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
    ctx.font = "500 42px system-ui, sans-serif";
    ctx.fillText(String(subtitle), 150, y + 110);

    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.font = "bold 32px system-ui, sans-serif";
    ctx.fillText("JAGAT EDUCATION CENTER • INTERACTIVE EDITION", 150, H - 150);

    const webpBlob = await new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/webp", 0.9);
    });
    const previewUrl = URL.createObjectURL(webpBlob);

    const pageObj = {
      id: `cov_${Date.now().toString(36)}`,
      fileName: insertAtTop ? "0000_cover.webp" : `9999_page_${this.pages.length + 1}.webp`,
      label: insertAtTop ? `Sampul: ${badge}` : `Bab: ${badge}`,
      webpBlob,
      previewUrl
    };

    if (insertAtTop) {
      this.pages.unshift(pageObj);
    } else {
      this.pages.push(pageObj);
    }
    await this.persistDraft();
  }

  async buildStandardProjectZip(folderCode, meta = {}, onProgress = () => {}) {
    const cleanCode = String(folderCode || "").trim();
    if (!cleanCode) throw new Error("Kode folder rilis wajib diisi.");
    if (this.pages.length === 0) throw new Error("Tambahkan minimal 1 halaman terlebih dahulu.");
    if (!window.JSZip) throw new Error("Library JSZip tidak ditemukan.");

    const zip = new window.JSZip();
    const folder = zip.folder(`f/${cleanCode}`);

    for (let i = 0; i < this.pages.length; i++) {
      const pageNum = i + 1;
      const pct = Math.round((pageNum / this.pages.length) * 90);
      onProgress(pct, `Mengemas halaman ${pageNum} / ${this.pages.length}...`);
      folder.file(`${pageNum}.webp`, this.pages[i].webpBlob);
    }

    zip.file(
      "book_meta.json",
      JSON.stringify(
        {
          folderCode: cleanCode,
          title: meta.title || cleanCode,
          subtitle: meta.subtitle || "",
          category: meta.category || "Umum",
          totalPages: this.pages.length,
          exportedAt: new Date().toISOString()
        },
        null,
        2
      )
    );

    onProgress(96, "Menyusun arsip ZIP...");
    const blob = await zip.generateAsync({ type: "blob" });
    onProgress(100, "ZIP selesai dibuat!");
    return blob;
  }

  async directEncryptAndPublish(folderCode, secretKey, ghPublisher, onProgress = () => {}) {
    const cleanCode = String(folderCode || "").trim();
    if (!cleanCode) throw new Error("Kode folder rilis wajib diisi.");
    if (this.pages.length === 0) throw new Error("Tambahkan minimal 1 halaman terlebih dahulu.");

    if (typeof ghPublisher.processAndUploadBookZip === "function") {
      const zipBlob = await this.buildStandardProjectZip(
        cleanCode,
        {},
        (pct, msg) => onProgress(Math.round(pct * 0.25), msg)
      );

      const res = await ghPublisher.processAndUploadBookZip(
        zipBlob,
        cleanCode,
        secretKey,
        (pct, msg) => onProgress(25 + Math.round(pct * 0.75), msg)
      );

      return {
        folderCode: cleanCode,
        totalPages: res?.totalPages || this.pages.length
      };
    }

    const total = this.pages.length;
    for (let i = 0; i < total; i++) {
      const pageNum = i + 1;
      const pct = Math.round((pageNum / total) * 100);
      onProgress(pct, `Enkripsi & upload hal. ${pageNum} / ${total} ke GitHub...`);

      const plainBuf = await this.pages[i].webpBlob.arrayBuffer();
      const plainBytes = new Uint8Array(plainBuf);
      const encryptedBytes =
        typeof JecCrypto.encryptBytesToJec === "function"
          ? await JecCrypto.encryptBytesToJec(plainBytes, secretKey)
          : await JecCrypto.encryptBytes(plainBytes, secretKey);

      const targetPath = `f/${cleanCode}/${pageNum}.jec`;
      const commitMsg = `Publish ${cleanCode} page ${pageNum}/${total}`;

      if (typeof ghPublisher.uploadBinaryFile === "function") {
        await ghPublisher.uploadBinaryFile(targetPath, encryptedBytes, commitMsg);
      } else if (typeof ghPublisher.uploadFileBase64 === "function") {
        await ghPublisher.uploadFileBase64(targetPath, uint8ToBase64(encryptedBytes), commitMsg);
      } else if (typeof ghPublisher.putFile === "function") {
        await ghPublisher.putFile(targetPath, uint8ToBase64(encryptedBytes), commitMsg);
      } else {
        throw new Error("Metode upload pada GitHubPublisher tidak dikenali.");
      }
    }

    onProgress(100, `Selesai! ${total} halaman terbit di f/${cleanCode}/`);
    return {
      folderCode: cleanCode,
      totalPages: total
    };
  }
}

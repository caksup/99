import { JecCrypto } from "./jecc.js";

function uint8ToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class GitHubPublisher {
  constructor({ owner, repo, branch = "main", token }) {
    this.owner = owner.trim();
    this.repo = repo.trim();
    this.branch = branch.trim() || "main";
    this.token = token.trim();
    this.apiBase = `https://api.github.com/repos/${this.owner}/${this.repo}`;
  }

  async _ghFetch(endpoint, options = {}) {
    const res = await fetch(`${this.apiBase}${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.message || `GitHub API Error (${res.status})`);
    }
    return res.json();
  }

  /**
   * Proses ZIP FlipHTML5 -> Enkripsi .webp ke .jec -> Upload 1 Commit ke GitHub
   */
  async processAndUploadBookZip(zipFile, folderCode, secretKey, onProgress = () => {}) {
    if (!window.JSZip) throw new Error("Library JSZip belum dimuat.");
    const cleanCode = String(folderCode || "").trim();
    if (!cleanCode) throw new Error("Kode folder rilis wajib diisi (contoh: 2178).");

    onProgress(5, "Membaca arsip ZIP...");
    const zip = await window.JSZip.loadAsync(zipFile);
    const entries = Object.values(zip.files).filter((f) => !f.dir);

    const filesToEncrypt = [];
    let detectedPages = 0;

    for (const entry of entries) {
      const normPath = entry.name.replace(/\\/g, "/");
      // Cari gambar halaman & thumbnail di dalam folder f/<kode>/ atau root gambar
      const imgMatch = normPath.match(/(?:^|\/)f\/[^/]+\/(.+)\.(webp|png|jpe?g)$/i) ||
                       normPath.match(/^([^/]+)\.(webp|png|jpe?g)$/i);

      if (imgMatch) {
        const relSubPath = imgMatch[1]; // misal: "1", "a", atau "order/1"
        if (/^\d+$/.test(relSubPath)) {
          const pageNum = parseInt(relSubPath, 10);
          if (pageNum > detectedPages) detectedPages = pageNum;
        }
        filesToEncrypt.push({
          entry,
          targetPath: `f/${cleanCode}/${relSubPath}.jec`
        });
      }
    }

    if (filesToEncrypt.length === 0) {
      throw new Error("Tidak ditemukan file gambar (.webp/.png/.jpg) di dalam ZIP.");
    }

    const encryptedFiles = [];
    for (let i = 0; i < filesToEncrypt.length; i++) {
      const item = filesToEncrypt[i];
      const pct = 10 + Math.round(((i + 1) / filesToEncrypt.length) * 35);
      onProgress(pct, `Enkripsi ${item.targetPath} (${i + 1}/${filesToEncrypt.length})...`);

      const rawBuf = await item.entry.async("arraybuffer");
      const jecBytes = await JecCrypto.encryptBytesToJec(rawBuf, secretKey);
      encryptedFiles.push({
        path: item.targetPath,
        base64: uint8ToBase64(jecBytes)
      });
    }

    await this._commitFilesAtomic(
      encryptedFiles,
      `Publish encrypted .jec book: ${cleanCode}`,
      (pct, msg) => onProgress(45 + Math.round(pct * 0.55), msg)
    );

    return {
      folderCode: cleanCode,
      totalPages: detectedPages || encryptedFiles.length,
      uploadedCount: encryptedFiles.length
    };
  }

  /**
   * Upload 1 file media tambahan (Audio/GIF/Gambar/PDF) terenkripsi ke f/<kode>/media/
   */
  async uploadEncryptedMediaAsset(file, folderCode, secretKey, onProgress = () => {}) {
    const cleanCode = String(folderCode || "").trim();
    if (!cleanCode) throw new Error("Pilih buku terlebih dahulu.");

    onProgress(20, `Mengenkripsi ${file.name}...`);
    const rawBuf = await file.arrayBuffer();
    const jecBytes = await JecCrypto.encryptBytesToJec(rawBuf, secretKey);

    const safeName = file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .toLowerCase();
    const targetPath = `f/${cleanCode}/media/${safeName}_${Date.now().toString(36)}.jec`;

    await this._commitFilesAtomic(
      [{ path: targetPath, base64: uint8ToBase64(jecBytes) }],
      `Add encrypted media asset: ${targetPath}`,
      onProgress
    );

    return targetPath;
  }

  /**
   * GitHub Git Data API: Membuat semua Blob + 1 Tree + 1 Commit atomik
   */
  async _commitFilesAtomic(files, commitMessage, onProgress) {
    onProgress(10, "Mengambil referensi branch GitHub...");
    const refData = await this._ghFetch(`/git/ref/heads/${this.branch}`);
    const latestCommitSha = refData.object.sha;

    const commitData = await this._ghFetch(`/git/commits/${latestCommitSha}`);
    const baseTreeSha = commitData.tree.sha;

    const treeItems = [];
    const batchSize = 4;

    for (let i = 0; i < files.length; i += batchSize) {
      const slice = files.slice(i, i + batchSize);
      const pct = 15 + Math.round(((i + slice.length) / files.length) * 65);
      onProgress(pct, `Mengunggah aset ke GitHub (${Math.min(i + batchSize, files.length)}/${files.length})...`);

      const results = await Promise.all(
        slice.map(async (f) => {
          const blob = await this._ghFetch("/git/blobs", {
            method: "POST",
            body: JSON.stringify({ content: f.base64, encoding: "base64" })
          });
          return {
            path: f.path,
            mode: "100644",
            type: "blob",
            sha: blob.sha
          };
        })
      );
      treeItems.push(...results);
    }

    onProgress(85, "Menyusun struktur tree commit...");
    const newTree = await this._ghFetch("/git/trees", {
      method: "POST",
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems })
    });

    onProgress(93, "Menyimpan commit tunggal...");
    const newCommit = await this._ghFetch("/git/commits", {
      method: "POST",
      body: JSON.stringify({
        message: commitMessage,
        tree: newTree.sha,
        parents: [latestCommitSha]
      })
    });

    await this._ghFetch(`/git/refs/heads/${this.branch}`, {
      method: "PATCH",
      body: JSON.stringify({ sha: newCommit.sha })
    });

    onProgress(100, "Selesai diunggah ke GitHub!");
  }
}

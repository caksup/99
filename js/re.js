import { JecCrypto } from "./jecc.js";

const GITHUB_RAW_BASE = "https://raw.githubusercontent.com/caksup/jbook/main";

export class JecFlipbookReader {
  constructor({
    stageEl,
    book,
    config = {},
    embeds = [],
    onPageChange = () => {},
    onBoundaryHit = () => {},
    onStageTap = () => {},
    onZoomChange = () => {}
  }) {
    this.stageEl = stageEl;
    this.book = book;
    this.config = config;
    this.embeds = Array.isArray(embeds) ? embeds : [];

    this.onPageChange = onPageChange;
    this.onBoundaryHit = onBoundaryHit;
    this.onStageTap = onStageTap;
    this.onZoomChange = onZoomChange;

    this.totalPages = Math.max(1, Number(book?.totalPages) || 1);
    this.currentPage = 1;
    this.soundEnabled = config.flipSound !== false;

    // Cache dekripsi & offscreen canvas ter-decode (mencegah kedip putih)
    this.blobUrlCache = new Map();
    this.pageCanvasCache = new Map();
    this.pageDecodePromises = new Map();

    // State geometri & animasi 2178
    this.pageW = 360;
    this.pageH = 510;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.zoomScale = 1;
    this.panX = 0;
    this.panY = 0;

    this.isDragging = false;
    this.hasMoved = false;
    this.isAnimating = false;
    this.activeCorner = null; // "tr" | "br" | "tl" | "bl"
    this.flipDir = 0; // 1 = maju, -1 = mundur
    this.targetPageOverride = null;
    this.pointerStart = null;
    this.pointerPos = null;
    this.hoverCorner = null;
    this.hoverPeekPos = null;
    this.animFrameId = null;
    this.autoFlipTimer = null;

    this._audioCtx = null;
    this._setupDOM();
    this._bindEvents();
  }

  _isDoublePage() {
    if (this.totalPages <= 1) return false;
    if (window.innerWidth >= 860) {
      return Boolean(this.config.doublePageDesktop);
    }
    return !this.config.singlePageMobile;
  }

  _getVisiblePages(anchorPage = this.currentPage) {
    const p = Math.max(1, Math.min(this.totalPages, Number(anchorPage) || 1));
    if (!this._isDoublePage()) return [p];

    if (this.config.hardCover) {
      if (p === 1) return [1];
      const left = p % 2 === 0 ? p : p - 1;
      const right = left + 1;
      return right <= this.totalPages ? [left, right] : [left];
    } else {
      const left = p % 2 === 1 ? p : p - 1;
      const right = left + 1;
      return right <= this.totalPages ? [left, right] : [left];
    }
  }

  _normalizeAnchorPage(pageNum) {
    const vis = this._getVisiblePages(pageNum);
    return vis[0] || 1;
  }

  _setupDOM() {
    this.stageEl.innerHTML = "";
    this.stageEl.style.touchAction = "none";
    this.stageEl.style.userSelect = "none";
    this.stageEl.style.overflow = "hidden";

    this.viewportEl = document.createElement("div");
    this.viewportEl.style.position = "relative";
    this.viewportEl.style.display = "flex";
    this.viewportEl.style.alignItems = "center";
    this.viewportEl.style.justifyContent = "center";
    this.viewportEl.style.transformOrigin = "center center";
    this.viewportEl.style.transition = "transform 0.22s ease-out";

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.borderRadius = "6px";
    this.canvas.style.boxShadow = "0 18px 44px rgba(0, 0, 0, 0.52)";
    this.viewportEl.appendChild(this.canvas);

    this.embedLayer = document.createElement("div");
    this.embedLayer.style.position = "absolute";
    this.embedLayer.style.inset = "0";
    this.embedLayer.style.pointerEvents = "none";
    this.viewportEl.appendChild(this.embedLayer);

    this.stageEl.appendChild(this.viewportEl);

    this.ctx = this.canvas.getContext("2d");
    this.flapCanvas = document.createElement("canvas");
    this.flapCtx = this.flapCanvas.getContext("2d");

    this._resizeCanvas();
  }

  _resizeCanvas() {
    const rect = this.stageEl.getBoundingClientRect();
    const availW = Math.max(260, (rect.width || window.innerWidth) - 24);
    const availH = Math.max(320, (rect.height || window.innerHeight - 104) - 16);

    const isSpread = this._isDoublePage() && this._getVisiblePages(this.currentPage).length === 2;
    const cols = isSpread ? 2 : 1;
    const aspect = 0.707;

    let pH = availH;
    let pW = Math.round(pH * aspect);
    if (pW * cols > availW) {
      pW = Math.floor(availW / cols);
      pH = Math.round(pW / aspect);
    }

    this.pageW = pW;
    this.pageH = pH;
    const totalW = pW * cols;

    this.canvas.width = Math.round(totalW * this.dpr);
    this.canvas.height = Math.round(pH * this.dpr);
    this.canvas.style.width = `${totalW}px`;
    this.canvas.style.height = `${pH}px`;

    this.viewportEl.style.width = `${totalW}px`;
    this.viewportEl.style.height = `${pH}px`;

    this.flapCanvas.width = Math.round(pW * this.dpr);
    this.flapCanvas.height = Math.round(pH * this.dpr);

    this._renderFrame();
  }

  /**
   * Mendekripsi file .jec dari host lokal atau fallback otomatis ke repo jbook
   */
  async _getDecryptedBlobUrl(relPath) {
    if (this.blobUrlCache.has(relPath)) {
      return this.blobUrlCache.get(relPath);
    }

    let encBuffer = null;
    const candidates = [relPath, `${GITHUB_RAW_BASE}/${relPath}`];
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          encBuffer = await res.arrayBuffer();
          break;
        }
      } catch {
        // Coba sumber berikutnya
      }
    }

    if (!encBuffer) {
      throw new Error(`File terenkripsi tidak ditemukan: ${relPath}`);
    }

    let plainBytes;
    if (typeof JecCrypto.decryptJecToBytes === "function") {
      plainBytes = await JecCrypto.decryptJecToBytes(encBuffer, this.book.secretKey);
    } else if (typeof JecCrypto.decryptBytes === "function") {
      plainBytes = await JecCrypto.decryptBytes(encBuffer, this.book.secretKey);
    } else {
      throw new Error("Metode dekripsi JecCrypto tidak tersedia.");
    }

    const mime = relPath.endsWith(".mp3")
      ? "audio/mpeg"
      : relPath.endsWith(".mp4")
        ? "video/mp4"
        : "image/webp";

    const blobUrl = URL.createObjectURL(new Blob([plainBytes], { type: mime }));
    this.blobUrlCache.set(relPath, blobUrl);
    return blobUrl;
  }

  /**
   * Memuat & men-decode gambar halaman ke offscreen canvas sehingga siap instan tanpa kedip putih
   */
  async _ensurePageCanvas(pageNum) {
    const p = Number(pageNum);
    if (p < 1 || p > this.totalPages) return null;
    if (this.pageCanvasCache.has(p)) return this.pageCanvasCache.get(p);
    if (this.pageDecodePromises.has(p)) return this.pageDecodePromises.get(p);

    const task = (async () => {
      try {
        const relPath = `f/${this.book.folderCode}/${p}.jec`;
        const url = await this._getDecryptedBlobUrl(relPath);

        const img = new Image();
        img.src = url;
        if (typeof img.decode === "function") {
          await img.decode();
        } else {
          await new Promise((res, rej) => {
            img.onload = res;
            img.onerror = rej;
          });
        }

        const off = document.createElement("canvas");
        off.width = img.naturalWidth || 1000;
        off.height = img.naturalHeight || 1414;
        const octx = off.getContext("2d");
        octx.fillStyle = "#ffffff";
        octx.fillRect(0, 0, off.width, off.height);
        octx.drawImage(img, 0, 0, off.width, off.height);

        this.pageCanvasCache.set(p, off);
        this.pageDecodePromises.delete(p);

        if (!this.isDragging && !this.isAnimating) {
          this._renderFrame();
        }
        return off;
      } catch (err) {
        this.pageDecodePromises.delete(p);
        return null;
      }
    })();

    this.pageDecodePromises.set(p, task);
    return task;
  }

  _prefetchNeighbors(centerPage) {
    const targets = [
      centerPage - 2,
      centerPage - 1,
      centerPage + 1,
      centerPage + 2,
      centerPage + 3
    ];
    targets.forEach((p) => {
      if (p >= 1 && p <= this.totalPages && !this.pageCanvasCache.has(p)) {
        this._ensurePageCanvas(p);
      }
    });
  }

  async renderSpread(targetPage, mode = "none") {
    const normalized = this._normalizeAnchorPage(targetPage);
    const vis = this._getVisiblePages(normalized);

    // Pastikan seluruh halaman yang akan tampil sudah ter-decode sebelum mengganti frame
    await Promise.all(vis.map((p) => this._ensurePageCanvas(p)));

    if (mode === "none" || normalized === this.currentPage) {
      this.currentPage = normalized;
      this._resizeCanvas();
      this._renderEmbedHotspots();
      this._prefetchNeighbors(this.currentPage);
      this.onPageChange(this.currentPage, this._getVisiblePages(this.currentPage));
      return;
    }

    const forward = normalized > this.currentPage;
    const corner = forward
      ? this.config.rtlMode
        ? "bl"
        : "br"
      : this.config.rtlMode
        ? "br"
        : "bl";
    this._launchFlipAnimation(corner, forward ? 1 : -1, normalized);
  }

  nextPage() {
    if (this.isAnimating) return;
    const vis = this._getVisiblePages(this.currentPage);
    const lastVis = vis[vis.length - 1];
    if (lastVis >= this.totalPages) {
      this.onBoundaryHit("last");
      return;
    }
    const nextTarget = this._normalizeAnchorPage(lastVis + 1);
    const corner = this.config.rtlMode ? "bl" : "br";
    this._launchFlipAnimation(corner, 1, nextTarget);
  }

  prevPage() {
    if (this.isAnimating) return;
    const vis = this._getVisiblePages(this.currentPage);
    const firstVis = vis[0];
    if (firstVis <= 1) {
      this.onBoundaryHit("first");
      return;
    }
    const prevTarget = this._normalizeAnchorPage(firstVis - 1);
    const corner = this.config.rtlMode ? "br" : "bl";
    this._launchFlipAnimation(corner, -1, prevTarget);
  }

  toggleAutoFlip() {
    if (this.autoFlipTimer) {
      clearInterval(this.autoFlipTimer);
      this.autoFlipTimer = null;
      return false;
    }
    const intervalMs = Math.max(2, Number(this.config.autoFlipInterval) || 5) * 1000;
    this.autoFlipTimer = setInterval(() => {
      const vis = this._getVisiblePages(this.currentPage);
      if (vis[vis.length - 1] >= this.totalPages) {
        this.renderSpread(1, "none");
      } else {
        this.nextPage();
      }
    }, intervalMs);
    return true;
  }

  toggleZoom() {
    if (this.zoomScale > 1.05) {
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
    } else {
      this.zoomScale = 1.85;
    }
    this._applyZoomTransform();
    this.onZoomChange(this.zoomScale);
    return this.zoomScale;
  }

  _applyZoomTransform() {
    this.viewportEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoomScale})`;
  }

  _playFlipSound() {
    if (!this.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._audioCtx) this._audioCtx = new AudioCtx();
      if (this._audioCtx.state === "suspended") this._audioCtx.resume();

      const ctx = this._audioCtx;
      const duration = 0.16;
      const bufferSize = Math.floor(ctx.sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        const env = Math.sin((i / bufferSize) * Math.PI);
        data[i] = (Math.random() * 2 - 1) * env * 0.25;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1100, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(2400, ctx.currentTime + duration);
      filter.Q.value = 1.4;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.32, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    } catch {
      // Abaikan jika browser memblokir audio sebelum interaksi
    }
  }

  _getCornerCoords(corner, spreadW, spreadH) {
    switch (corner) {
      case "tr":
        return { x: spreadW, y: 0 };
      case "br":
        return { x: spreadW, y: spreadH };
      case "tl":
        return { x: 0, y: 0 };
      case "bl":
      default:
        return { x: 0, y: spreadH };
    }
  }

  _clampPointerToSpine(pt, corner, spreadW, spreadH, isSpread) {
    const isRight = corner === "tr" || corner === "br";
    const isTop = corner === "tr" || corner === "tl";
    const spineX = isSpread ? spreadW / 2 : isRight ? 0 : spreadW;
    const anchor1 = { x: spineX, y: isTop ? 0 : spreadH };
    const anchor2 = { x: spineX, y: isTop ? spreadH : 0 };
    const r1 = this.pageW;
    const r2 = Math.hypot(this.pageW, this.pageH);

    let { x, y } = pt;

    const dx1 = x - anchor1.x;
    const dy1 = y - anchor1.y;
    const d1 = Math.hypot(dx1, dy1);
    if (d1 > r1) {
      x = anchor1.x + (dx1 / d1) * r1;
      y = anchor1.y + (dy1 / d1) * r1;
    }

    const dx2 = x - anchor2.x;
    const dy2 = y - anchor2.y;
    const d2 = Math.hypot(dx2, dy2);
    if (d2 > r2) {
      x = anchor2.x + (dx2 / d2) * r2;
      y = anchor2.y + (dy2 / d2) * r2;
    }

    return { x, y };
  }

  async _launchFlipAnimation(corner, direction, targetPage) {
    if (this.isAnimating) return;
    this.isAnimating = true;
    this.activeCorner = corner;
    this.flipDir = direction;
    this.targetPageOverride = targetPage;

    // Pastikan halaman tujuan sudah siap sebelum memulai animasi agar tidak berkedip putih
    const targetVis = this._getVisiblePages(targetPage);
    await Promise.all(targetVis.map((p) => this._ensurePageCanvas(p)));

    this._playFlipSound();
    this.embedLayer.style.visibility = "hidden";

    const curVis = this._getVisiblePages(this.currentPage);
    const isSpread = this._isDoublePage() && curVis.length === 2;
    const spreadW = this.pageW * (isSpread ? 2 : 1);
    const spreadH = this.pageH;

    const startC = this._getCornerCoords(corner, spreadW, spreadH);
    const fromPt = this.pointerPos ? { ...this.pointerPos } : { ...startC };
    const isRight = corner === "tr" || corner === "br";
    const endX = isRight ? -spreadW * 0.12 : spreadW * 1.12;
    const endY = startC.y;

    const startTime = performance.now();
    const duration = 500;

    const tick = (now) => {
      const rawT = Math.min(1, (now - startTime) / duration);
      const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      const curX = fromPt.x + (endX - fromPt.x) * t;
      const arcLift = Math.sin(t * Math.PI) * (spreadH * 0.13) * (corner.startsWith("b") ? -1 : 1);
      const curY = fromPt.y + (endY - fromPt.y) * t + arcLift;

      this.pointerPos = this._clampPointerToSpine(
        { x: curX, y: curY },
        corner,
        spreadW,
        spreadH,
        isSpread
      );
      this._renderFrame();

      if (rawT < 1) {
        this.animFrameId = requestAnimationFrame(tick);
      } else {
        this.currentPage = targetPage;
        this.isAnimating = false;
        this.isDragging = false;
        this.hasMoved = false;
        this.pointerPos = null;
        this.activeCorner = null;
        this.targetPageOverride = null;

        this._resizeCanvas();
        this.embedLayer.style.visibility = "visible";
        this._renderEmbedHotspots();
        this._prefetchNeighbors(this.currentPage);
        this.onPageChange(this.currentPage, this._getVisiblePages(this.currentPage));
      }
    };

    this.animFrameId = requestAnimationFrame(tick);
  }

  _snapBackAnimation() {
    if (!this.pointerPos || !this.activeCorner) {
      this.isDragging = false;
      this.hasMoved = false;
      this.pointerPos = null;
      this.activeCorner = null;
      this.embedLayer.style.visibility = "visible";
      this._renderFrame();
      return;
    }

    this.isAnimating = true;
    const curVis = this._getVisiblePages(this.currentPage);
    const isSpread = this._isDoublePage() && curVis.length === 2;
    const spreadW = this.pageW * (isSpread ? 2 : 1);
    const spreadH = this.pageH;

    const startPt = { ...this.pointerPos };
    const restPt = this._getCornerCoords(this.activeCorner, spreadW, spreadH);
    const startTime = performance.now();
    const duration = 240;

    const tick = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.pointerPos = {
        x: startPt.x + (restPt.x - startPt.x) * ease,
        y: startPt.y + (restPt.y - startPt.y) * ease
      };
      this._renderFrame();

      if (t < 1) {
        this.animFrameId = requestAnimationFrame(tick);
      } else {
        this.isAnimating = false;
        this.isDragging = false;
        this.hasMoved = false;
        this.pointerPos = null;
        this.activeCorner = null;
        this.embedLayer.style.visibility = "visible";
        this._renderFrame();
      }
    };

    this.animFrameId = requestAnimationFrame(tick);
  }

  _drawPageBitmap(ctx, pageNum, x, y, w, h) {
    const src = this.pageCanvasCache.get(pageNum);
    if (src) {
      ctx.drawImage(src, x, y, w, h);
    } else {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(x, y, w, h);
    }
  }

  _renderFrame() {
    const ctx = this.ctx;
    const curVis = this._getVisiblePages(this.currentPage);
    const isSpread = this._isDoublePage() && curVis.length === 2;
    const spreadW = this.pageW * (isSpread ? 2 : 1);
    const spreadH = this.pageH;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Gambar kondisi dasar halaman aktif
    if (!isSpread) {
      this._drawPageBitmap(ctx, curVis[0], 0, 0, this.pageW, this.pageH);

      // Bayangan lengkung jilid kiri
      const spineGrad = ctx.createLinearGradient(0, 0, 20, 0);
      spineGrad.addColorStop(0, "rgba(0, 0, 0, 0.24)");
      spineGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = spineGrad;
      ctx.fillRect(0, 0, 20, this.pageH);
    } else {
      const [leftPg, rightPg] = curVis;
      this._drawPageBitmap(ctx, leftPg, 0, 0, this.pageW, this.pageH);
      this._drawPageBitmap(ctx, rightPg, this.pageW, 0, this.pageW, this.pageH);

      // Bayangan lipatan tengah buku
      const midGrad = ctx.createLinearGradient(this.pageW - 24, 0, this.pageW + 24, 0);
      midGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
      midGrad.addColorStop(0.5, "rgba(0, 0, 0, 0.28)");
      midGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = midGrad;
      ctx.fillRect(this.pageW - 24, 0, 48, this.pageH);
    }

    // 2. Gambar efek lipatan sudut diagonal 2178 (saat drag, animasi, atau hover peek)
    const activePt = this.pointerPos || this.hoverPeekPos;
    const corner = this.activeCorner || this.hoverCorner;
    if (activePt && corner) {
      this._renderDiagonalCurl(ctx, corner, activePt, spreadW, spreadH, isSpread, curVis);
    }

    ctx.restore();
  }

  _renderDiagonalCurl(ctx, corner, ptr, spreadW, spreadH, isSpread, curVis) {
    const isRight = corner === "tr" || corner === "br";
    const C = this._getCornerCoords(corner, spreadW, spreadH);
    const dx = ptr.x - C.x;
    const dy = ptr.y - C.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.5) return;

    const nx = dx / dist;
    const ny = dy / dist;
    const mx = (C.x + ptr.x) / 2;
    const my = (C.y + ptr.y) / 2;
    const alpha = Math.atan2(ny, nx);
    const maxR = Math.hypot(spreadW, spreadH) * 1.6;

    const forward = this.config.rtlMode ? !isRight : isRight;
    const targetAnchor =
      this.targetPageOverride ||
      (forward
        ? this._normalizeAnchorPage(curVis[curVis.length - 1] + 1)
        : this._normalizeAnchorPage(curVis[0] - 1));
    const targetVis = this._getVisiblePages(targetAnchor);

    // Halaman yang sedang terangkat & halaman yang tersingkap di bawahnya
    const liftingPg = isSpread ? (isRight ? curVis[1] : curVis[0]) : curVis[0];
    const revealedPg =
      targetVis.length === 2 ? (isRight ? targetVis[1] : targetVis[0]) : targetVis[0];

    // A. Gambar halaman di bawah lipatan (tersingkap pada X_rot >= 0)
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    ctx.beginPath();
    ctx.rect(0, -maxR, maxR, maxR * 2);
    ctx.clip();
    ctx.rotate(-alpha);
    ctx.translate(-mx, -my);

    const revealOffsetX = isSpread && isRight ? this.pageW : 0;
    this._drawPageBitmap(ctx, revealedPg, revealOffsetX, 0, this.pageW, this.pageH);

    // Bayangan lembut jatuh dari lipatan kertas ke halaman di bawahnya
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    const underShadowW = Math.min(100, dist * 0.48);
    const underShadow = ctx.createLinearGradient(0, 0, underShadowW, 0);
    underShadow.addColorStop(0, "rgba(15, 23, 42, 0.34)");
    underShadow.addColorStop(0.45, "rgba(15, 23, 42, 0.12)");
    underShadow.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = underShadow;
    ctx.fillRect(0, -maxR, underShadowW, maxR * 2);
    ctx.restore();
    ctx.restore();

    // B. Sisi balik kertas pada flapCanvas: warna asli halaman tetap terlihat samar (Konsep 2178)
    const fctx = this.flapCtx;
    fctx.save();
    fctx.scale(this.dpr, this.dpr);
    fctx.clearRect(0, 0, this.pageW, this.pageH);
    this._drawPageBitmap(fctx, liftingPg, 0, 0, this.pageW, this.pageH);

    // Lapisan semi-transparan hangat agar ilustrasi/warna tetap tembus samar (bukan hitam-putih)
    fctx.globalCompositeOperation = "source-atop";
    fctx.fillStyle = "rgba(255, 253, 247, 0.48)";
    fctx.fillRect(0, 0, this.pageW, this.pageH);
    fctx.restore();

    // C. Pantulkan sisi balik kertas secara simetris melintasi garis lipatan diagonal
    const flapOffsetX = isSpread && isRight ? this.pageW : 0;

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    ctx.scale(-1, 1);

    ctx.beginPath();
    ctx.rect(0, -maxR, maxR, maxR * 2);
    ctx.clip();

    ctx.save();
    ctx.rotate(-alpha);
    ctx.translate(-mx, -my);
    ctx.drawImage(this.flapCanvas, flapOffsetX, 0, this.pageW, this.pageH);
    ctx.restore();

    // Efek lengkungan 3D silinder + kilau cahaya lembut pada punggung lipatan
    const curlSpan = Math.min(this.pageW, dist * 0.68);
    const curlGrad = ctx.createLinearGradient(0, 0, curlSpan, 0);
    curlGrad.addColorStop(0, "rgba(15, 23, 42, 0.16)");
    curlGrad.addColorStop(0.15, "rgba(255, 255, 255, 0.68)");
    curlGrad.addColorStop(0.44, "rgba(255, 255, 255, 0.08)");
    curlGrad.addColorStop(0.80, "rgba(15, 23, 42, 0.09)");
    curlGrad.addColorStop(1, "rgba(255, 255, 255, 0.28)");

    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = curlGrad;
    ctx.fillRect(0, -maxR, curlSpan, maxR * 2);

    // Garis tepi halus agar lipatan segitiga terlihat tegas di atas latar terang
    ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(0, 0, spreadW, spreadH);
    ctx.restore();
  }

  _renderEmbedHotspots() {
    this.embedLayer.innerHTML = "";
    const curVis = this._getVisiblePages(this.currentPage);
    const isSpread = this._isDoublePage() && curVis.length === 2;

    curVis.forEach((pgNum, colIdx) => {
      const pageEmbeds = this.embeds.filter((e) => Number(e.page) === pgNum);
      pageEmbeds.forEach((emb) => {
        const el = document.createElement("button");
        el.type = "button";
        el.style.position = "absolute";
        el.style.pointerEvents = "auto";
        const baseLeftPct = isSpread ? colIdx * 50 + Number(emb.x) * 0.5 : Number(emb.x);
        const widthPct = isSpread ? Number(emb.w) * 0.5 : Number(emb.w);

        el.style.left = `${baseLeftPct}%`;
        el.style.top = `${emb.y}%`;
        el.style.width = `${widthPct}%`;
        el.style.height = `${emb.h}%`;
        el.style.borderRadius = "10px";
        el.style.border = "2px solid rgba(59, 130, 246, 0.85)";
        el.style.background = "rgba(37, 99, 235, 0.22)";
        el.style.color = "#ffffff";
        el.style.fontWeight = "800";
        el.style.fontSize = "11px";
        el.style.cursor = "pointer";
        el.style.display = "flex";
        el.style.alignItems = "center";
        el.style.justifyContent = "center";
        el.style.padding = "4px";
        el.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.28)";
        el.textContent = emb.label || emb.type.toUpperCase();

        el.onclick = (ev) => {
          ev.stopPropagation();
          this._openEmbedModal(emb);
        };
        this.embedLayer.appendChild(el);
      });
    });
  }

  async _openEmbedModal(emb) {
    const modal = document.getElementById("jecMediaModal");
    const titleEl = document.getElementById("jecMediaTitle");
    const bodyEl = document.getElementById("jecMediaBody");
    if (!modal || !titleEl || !bodyEl) return;

    titleEl.textContent = emb.label || "Konten Interaktif";
    bodyEl.innerHTML = `<p style="font-size:13px;color:#94a3b8;">Memuat konten...</p>`;
    modal.classList.add("active");

    try {
      let src = emb.payload || "";
      if (src.endsWith(".jec")) {
        src = await this._getDecryptedBlobUrl(src);
      }

      if (emb.type === "audio") {
        bodyEl.innerHTML = `<audio controls autoplay src="${src}" style="width:100%;margin-top:8px;"></audio>`;
      } else if (emb.type === "video") {
        bodyEl.innerHTML = `<video controls autoplay src="${src}" style="width:100%;border-radius:10px;max-height:60vh;"></video>`;
      } else if (emb.type === "image") {
        bodyEl.innerHTML = `<img src="${src}" alt="${emb.label || ""}" style="width:100%;border-radius:10px;">`;
      } else if (emb.type === "link") {
        window.open(src, "_blank", "noopener");
        modal.classList.remove("active");
      } else {
        bodyEl.innerHTML = `<iframe src="${src}" style="width:100%;height:55vh;border:none;border-radius:10px;" allowfullscreen></iframe>`;
      }
    } catch (err) {
      bodyEl.innerHTML = `<p style="color:#f87171;font-size:13px;">Gagal memuat media: ${err.message}</p>`;
    }
  }

  _bindEvents() {
    window.addEventListener("resize", () => this._resizeCanvas());

    const getLocalPt = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) / this.zoomScale,
        y: (e.clientY - rect.top) / this.zoomScale
      };
    };

    const detectCorner = (pt) => {
      const curVis = this._getVisiblePages(this.currentPage);
      const isSpread = this._isDoublePage() && curVis.length === 2;
      const spreadW = this.pageW * (isSpread ? 2 : 1);
      const spreadH = this.pageH;
      const isTop = pt.y < spreadH * 0.5;
      const isRight = pt.x >= spreadW * 0.5;
      if (isRight) return isTop ? "tr" : "br";
      return isTop ? "tl" : "bl";
    };

    const canFlipInDirection = (dir) => {
      const vis = this._getVisiblePages(this.currentPage);
      if (dir === 1) return vis[vis.length - 1] < this.totalPages;
      return vis[0] > 1;
    };

    let panStart = null;

    this.canvas.addEventListener("pointermove", (e) => {
      // Mode geser (pan) saat sedang Zoom In
      if (this.zoomScale > 1.05 && panStart) {
        this.panX += e.clientX - panStart.x;
        this.panY += e.clientY - panStart.y;
        panStart = { x: e.clientX, y: e.clientY };
        this._applyZoomTransform();
        return;
      }

      const pt = getLocalPt(e);
      const curVis = this._getVisiblePages(this.currentPage);
      const isSpread = this._isDoublePage() && curVis.length === 2;
      const spreadW = this.pageW * (isSpread ? 2 : 1);
      const spreadH = this.pageH;

      if (this.isDragging && !this.isAnimating) {
        const dx = pt.x - this.pointerStart.x;
        const dy = pt.y - this.pointerStart.y;
        if (Math.hypot(dx, dy) > 6) {
          this.hasMoved = true;
          this.hoverPeekPos = null;
          this.embedLayer.style.visibility = "hidden";
          this.pointerPos = this._clampPointerToSpine(
            pt,
            this.activeCorner,
            spreadW,
            spreadH,
            isSpread
          );
          this._renderFrame();
        }
        return;
      }

      // Hover corner peek halus pada desktop
      if (!this.isDragging && !this.isAnimating && e.pointerType === "mouse" && this.zoomScale <= 1.05) {
        const corner = detectCorner(pt);
        const isRight = corner.endsWith("r");
        const dir = this.config.rtlMode ? (isRight ? -1 : 1) : isRight ? 1 : -1;
        const cPt = this._getCornerCoords(corner, spreadW, spreadH);
        const d = Math.hypot(pt.x - cPt.x, pt.y - cPt.y);

        if (canFlipInDirection(dir) && d < 62) {
          this.hoverCorner = corner;
          const pullX = isRight ? cPt.x - 24 : cPt.x + 24;
          const pullY = corner.startsWith("b") ? cPt.y - 24 : cPt.y + 24;
          this.hoverPeekPos = { x: pullX, y: pullY };
          this.canvas.style.cursor = "grab";
          this._renderFrame();
        } else if (this.hoverPeekPos) {
          this.hoverPeekPos = null;
          this.hoverCorner = null;
          this.canvas.style.cursor = "default";
          this._renderFrame();
        }
      }
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      if (this.isAnimating) return;

      if (this.zoomScale > 1.05) {
        panStart = { x: e.clientX, y: e.clientY };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      const pt = getLocalPt(e);
      const corner = detectCorner(pt);
      const isRight = corner.endsWith("r");
      const dir = this.config.rtlMode ? (isRight ? -1 : 1) : isRight ? 1 : -1;

      this.pointerStart = pt;
      this.hasMoved = false;
      this.hoverPeekPos = null;

      if (!canFlipInDirection(dir)) {
        this.isDragging = false;
        this.activeCorner = null;
        this.flipDir = dir;
        return;
      }

      this.isDragging = true;
      this.activeCorner = corner;
      this.flipDir = dir;
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener("pointerup", (e) => {
      if (this.zoomScale > 1.05) {
        panStart = null;
        return;
      }

      const pt = getLocalPt(e);
      const curVis = this._getVisiblePages(this.currentPage);
      const isSpread = this._isDoublePage() && curVis.length === 2;
      const spreadW = this.pageW * (isSpread ? 2 : 1);

      // Klik cepat tanpa menggeser (bebas kedip putih!)
      if (!this.hasMoved) {
        this.isDragging = false;
        this.pointerPos = null;
        const savedCorner = this.activeCorner;
        this.activeCorner = null;

        const edgeZone = spreadW * 0.32;
        if (pt.x >= spreadW - edgeZone) {
          const dir = this.config.rtlMode ? -1 : 1;
          if (!canFlipInDirection(dir)) {
            this.onBoundaryHit(dir === 1 ? "last" : "first");
          } else if (dir === 1) {
            const nextTarget = this._normalizeAnchorPage(curVis[curVis.length - 1] + 1);
            this._launchFlipAnimation(savedCorner || "br", 1, nextTarget);
          } else {
            const prevTarget = this._normalizeAnchorPage(curVis[0] - 1);
            this._launchFlipAnimation(savedCorner || "br", -1, prevTarget);
          }
        } else if (pt.x <= edgeZone) {
          const dir = this.config.rtlMode ? 1 : -1;
          if (!canFlipInDirection(dir)) {
            this.onBoundaryHit(dir === 1 ? "last" : "first");
          } else if (dir === 1) {
            const nextTarget = this._normalizeAnchorPage(curVis[curVis.length - 1] + 1);
            this._launchFlipAnimation(savedCorner || "bl", 1, nextTarget);
          } else {
            const prevTarget = this._normalizeAnchorPage(curVis[0] - 1);
            this._launchFlipAnimation(savedCorner || "bl", -1, prevTarget);
          }
        } else {
          // Ketuk di bagian tengah buku memunculkan/menyembunyikan toolbar floating
          this.onStageTap();
        }
        return;
      }

      // Evaluasi jarak tarik saat drag manual
      this.isDragging = false;
      const cPt = this._getCornerCoords(this.activeCorner, spreadW, this.pageH);
      const draggedDist = Math.abs((this.pointerPos?.x ?? cPt.x) - cPt.x);

      if (draggedDist > spreadW * 0.24) {
        if (this.flipDir === 1) {
          const nextTarget = this._normalizeAnchorPage(curVis[curVis.length - 1] + 1);
          this._launchFlipAnimation(this.activeCorner, 1, nextTarget);
        } else {
          const prevTarget = this._normalizeAnchorPage(curVis[0] - 1);
          this._launchFlipAnimation(this.activeCorner, -1, prevTarget);
        }
      } else {
        this._snapBackAnimation();
      }
    });

    this.canvas.addEventListener("pointercancel", () => {
      panStart = null;
      if (this.isDragging) {
        this._snapBackAnimation();
      }
    });
  }
}

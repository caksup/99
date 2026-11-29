/**
 * JEC Flip2178 Engine — Realistic Diagonal Corner Page-Curl
 * - Bebas kedip putih (pre-decoded offscreen canvas buffer)
 * - Lipatan sudut diagonal (Turn.js / 2178 physics)
 * - Sisi balik kertas menampilkan gambar berwarna samar + kilau lengkungan + bayangan jatuh
 */

export class Flip2178Engine {
  constructor(stageEl, options = {}) {
    this.stageEl = stageEl;
    this.opts = {
      totalPages: 1,
      doublePage: false,
      rtl: false,
      hardCover: true,
      flipSound: true,
      duration: 520,
      onPageChange: () => {},
      onFlipSound: () => {},
      onCenterTap: () => {},
      ...options
    };

    this.currentPage = 1;
    this.pageCanvases = new Map();
    this.pageLoading = new Map();

    this.pageW = 360;
    this.pageH = 510;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.isDragging = false;
    this.isAnimating = false;
    this.activeCorner = null; // "tr" | "br" | "tl" | "bl"
    this.direction = 0; // 1 = next, -1 = prev
    this.pointerStart = null;
    this.pointerPos = null;
    this.hoverPeekPos = null;
    this.animFrameId = null;

    this._initDOM();
    this._bindEvents();
  }

  _initDOM() {
    this.stageEl.style.position = "relative";
    this.stageEl.style.touchAction = "none";
    this.stageEl.style.userSelect = "none";

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.margin = "0 auto";
    this.canvas.style.borderRadius = "6px";
    this.canvas.style.boxShadow = "0 18px 42px rgba(0, 0, 0, 0.48)";
    this.stageEl.innerHTML = "";
    this.stageEl.appendChild(this.canvas);

    this.ctx = this.canvas.getContext("2d");

    // Offscreen buffer untuk sisi balik kertas berwarna samar
    this.flapCanvas = document.createElement("canvas");
    this.flapCtx = this.flapCanvas.getContext("2d");
  }

  setOptions(partial = {}) {
    Object.assign(this.opts, partial);
    this.resize();
  }

  resize(availW, availH) {
    const rect = this.stageEl.getBoundingClientRect();
    const maxW = Math.max(260, (availW || rect.width || window.innerWidth) - 24);
    const maxH = Math.max(320, (availH || rect.height || window.innerHeight - 130) - 20);

    const aspect = 0.707; // Proporsi buku A4/A5
    const spreadMultiplier = this.opts.doublePage ? 2 : 1;

    let pH = maxH;
    let pW = Math.round(pH * aspect);
    if (pW * spreadMultiplier > maxW) {
      pW = Math.floor(maxW / spreadMultiplier);
      pH = Math.round(pW / aspect);
    }

    this.pageW = pW;
    this.pageH = pH;
    const totalW = pW * spreadMultiplier;

    this.canvas.width = Math.round(totalW * this.dpr);
    this.canvas.height = Math.round(pH * this.dpr);
    this.canvas.style.width = `${totalW}px`;
    this.canvas.style.height = `${pH}px`;

    this.flapCanvas.width = Math.round(pW * this.dpr);
    this.flapCanvas.height = Math.round(pH * this.dpr);

    this.render();
  }

  /**
   * Menyimpan & men-decode gambar halaman ke buffer GPU/RAM agar tidak pernah berkedip putih
   */
  async registerPageImage(pageNum, imgSource) {
    if (this.pageCanvases.has(pageNum)) return this.pageCanvases.get(pageNum);
    if (this.pageLoading.has(pageNum)) return this.pageLoading.get(pageNum);

    const task = (async () => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = imgSource;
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

      this.pageCanvases.set(pageNum, off);
      this.pageLoading.delete(pageNum);
      if (!this.isDragging && !this.isAnimating) {
        this.render();
      }
      return off;
    })();

    this.pageLoading.set(pageNum, task);
    return task;
  }

  goToPage(pageNum, animate = false) {
    const target = Math.max(1, Math.min(this.opts.totalPages, Number(pageNum) || 1));
    if (!animate || target === this.currentPage) {
      this.currentPage = target;
      this.render();
      this.opts.onPageChange(this.currentPage);
      return;
    }
    if (target > this.currentPage) {
      this.flipNext("br", target);
    } else {
      this.flipPrev("bl", target);
    }
  }

  flipNext(corner = "br", explicitTarget = null) {
    if (this.isAnimating) return;
    const step = this.opts.doublePage ? 2 : 1;
    const nextPg = explicitTarget || Math.min(this.opts.totalPages, this.currentPage + step);
    if (nextPg === this.currentPage) return;

    this._launchArcAnimation(corner, 1, nextPg);
  }

  flipPrev(corner = "bl", explicitTarget = null) {
    if (this.isAnimating) return;
    const step = this.opts.doublePage ? 2 : 1;
    const prevPg = explicitTarget || Math.max(1, this.currentPage - step);
    if (prevPg === this.currentPage) return;

    this._launchArcAnimation(corner, -1, prevPg);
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

  _clampPointerToSpine(pt, corner, spreadW, spreadH) {
    const isRight = corner === "tr" || corner === "br";
    const isTop = corner === "tr" || corner === "tl";
    const spineX = this.opts.doublePage ? spreadW / 2 : isRight ? 0 : spreadW;
    const anchor1 = { x: spineX, y: isTop ? 0 : spreadH };
    const anchor2 = { x: spineX, y: isTop ? spreadH : 0 };
    const r1 = this.pageW;
    const r2 = Math.hypot(this.pageW, this.pageH);

    let { x, y } = pt;

    // Batasi terhadap engsel utama (radius = lebar halaman)
    let dx1 = x - anchor1.x;
    let dy1 = y - anchor1.y;
    let d1 = Math.hypot(dx1, dy1);
    if (d1 > r1) {
      x = anchor1.x + (dx1 / d1) * r1;
      y = anchor1.y + (dy1 / d1) * r1;
    }

    // Batasi terhadap diagonal halaman (radius = diagonal)
    let dx2 = x - anchor2.x;
    let dy2 = y - anchor2.y;
    let d2 = Math.hypot(dx2, dy2);
    if (d2 > r2) {
      x = anchor2.x + (dx2 / d2) * r2;
      y = anchor2.y + (dy2 / d2) * r2;
    }

    return { x, y };
  }

  _launchArcAnimation(corner, direction, targetPage) {
    this.isAnimating = true;
    this.activeCorner = corner;
    this.direction = direction;
    this.targetPageOverride = targetPage;

    if (this.opts.flipSound) this.opts.onFlipSound();

    const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
    const spreadH = this.pageH;
    const startC = this._getCornerCoords(corner, spreadW, spreadH);
    const fromPt = this.pointerPos ? { ...this.pointerPos } : { ...startC };
    const endX = direction === 1 ? -spreadW * 0.15 : spreadW * 1.15;
    const endY = startC.y;

    const startTime = performance.now();
    const duration = this.opts.duration;

    const tick = (now) => {
      const rawT = Math.min(1, (now - startTime) / duration);
      // Ease-in-out cubic agar lengkungan terasa natural
      const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      const curX = fromPt.x + (endX - fromPt.x) * t;
      // Tambahkan sedikit lengkungan vertikal saat menyapu halaman
      const arcLift = Math.sin(t * Math.PI) * (spreadH * 0.12) * (corner.startsWith("b") ? -1 : 1);
      const curY = fromPt.y + (endY - fromPt.y) * t + arcLift;

      this.pointerPos = this._clampPointerToSpine({ x: curX, y: curY }, corner, spreadW, spreadH);
      this.render();

      if (rawT < 1) {
        this.animFrameId = requestAnimationFrame(tick);
      } else {
        this.currentPage = targetPage;
        this.isAnimating = false;
        this.isDragging = false;
        this.pointerPos = null;
        this.activeCorner = null;
        this.targetPageOverride = null;
        this.render();
        this.opts.onPageChange(this.currentPage);
      }
    };

    this.animFrameId = requestAnimationFrame(tick);
  }

  _snapBackAnimation() {
    if (!this.pointerPos || !this.activeCorner) {
      this.isDragging = false;
      this.pointerPos = null;
      this.render();
      return;
    }

    this.isAnimating = true;
    const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
    const spreadH = this.pageH;
    const startPt = { ...this.pointerPos };
    const restPt = this._getCornerCoords(this.activeCorner, spreadW, spreadH);
    const startTime = performance.now();
    const duration = 260;

    const tick = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.pointerPos = {
        x: startPt.x + (restPt.x - startPt.x) * ease,
        y: startPt.y + (restPt.y - startPt.y) * ease
      };
      this.render();

      if (t < 1) {
        this.animFrameId = requestAnimationFrame(tick);
      } else {
        this.isAnimating = false;
        this.isDragging = false;
        this.pointerPos = null;
        this.activeCorner = null;
        this.render();
      }
    };

    this.animFrameId = requestAnimationFrame(tick);
  }

  _drawPageBitmap(ctx, pageNum, x, y, w, h) {
    const src = this.pageCanvases.get(pageNum);
    if (src) {
      ctx.drawImage(src, x, y, w, h);
    } else {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`Memuat Hal. ${pageNum}...`, x + w / 2, y + h / 2);
    }
  }

  render() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
    const spreadH = this.pageH;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, spreadW, spreadH);

    // 1. Gambar keadaan diam (tanpa lipatan aktif)
    if (!this.opts.doublePage) {
      this._drawPageBitmap(ctx, this.currentPage, 0, 0, this.pageW, this.pageH);
      // Efek lengkungan bayangan halus di tepi jilid kiri
      const spineGrad = ctx.createLinearGradient(0, 0, 18, 0);
      spineGrad.addColorStop(0, "rgba(0,0,0,0.22)");
      spineGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = spineGrad;
      ctx.fillRect(0, 0, 18, this.pageH);
    } else {
      const leftPg = this.currentPage % 2 === 0 ? this.currentPage : this.currentPage - 1;
      const rightPg = leftPg + 1;
      if (leftPg >= 1) this._drawPageBitmap(ctx, leftPg, 0, 0, this.pageW, this.pageH);
      if (rightPg <= this.opts.totalPages) {
        this._drawPageBitmap(ctx, rightPg, this.pageW, 0, this.pageW, this.pageH);
      }
      // Bayangan lipatan tengah buku
      const midGrad = ctx.createLinearGradient(this.pageW - 22, 0, this.pageW + 22, 0);
      midGrad.addColorStop(0, "rgba(0,0,0,0)");
      midGrad.addColorStop(0.5, "rgba(0,0,0,0.26)");
      midGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = midGrad;
      ctx.fillRect(this.pageW - 22, 0, 44, this.pageH);
    }

    // 2. Gambar efek lipatan sudut diagonal 2178 (baik saat drag, animasi, maupun hover peek)
    const activePt = this.pointerPos || this.hoverPeekPos;
    const corner = this.activeCorner || this.hoverCorner;
    if (activePt && corner) {
      this._renderDiagonalCurl(ctx, corner, activePt, spreadW, spreadH);
    }

    ctx.restore();
  }

  _renderDiagonalCurl(ctx, corner, ptr, spreadW, spreadH) {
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
    const maxR = Math.hypot(spreadW, spreadH) * 1.5;

    const step = this.opts.doublePage ? 2 : 1;
    const nextPg =
      this.targetPageOverride ||
      (isRight
        ? Math.min(this.opts.totalPages, this.currentPage + step)
        : Math.max(1, this.currentPage - step));

    // Tentukan halaman yang sedang dilipat & halaman yang tersingkap di bawahnya
    const liftingPg = this.opts.doublePage
      ? isRight
        ? this.currentPage % 2 === 0
          ? this.currentPage + 1
          : this.currentPage
        : this.currentPage % 2 === 0
          ? this.currentPage
          : this.currentPage - 1
      : this.currentPage;

    const revealedPg = nextPg;

    // A. Gambar halaman di bawah lipatan (tersingkap pada area X_rot >= 0)
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    ctx.beginPath();
    ctx.rect(0, -maxR, maxR, maxR * 2);
    ctx.clip();
    ctx.rotate(-alpha);
    ctx.translate(-mx, -my);

    if (!this.opts.doublePage) {
      this._drawPageBitmap(ctx, revealedPg, 0, 0, this.pageW, this.pageH);
    } else if (isRight) {
      this._drawPageBitmap(ctx, revealedPg, this.pageW, 0, this.pageW, this.pageH);
    } else {
      this._drawPageBitmap(ctx, revealedPg, 0, 0, this.pageW, this.pageH);
    }

    // Bayangan lembut jatuh dari lipatan ke halaman di bawahnya ("bayangan samar")
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    const shadowW = Math.min(95, dist * 0.45);
    const underShadow = ctx.createLinearGradient(0, 0, shadowW, 0);
    underShadow.addColorStop(0, "rgba(15, 23, 42, 0.34)");
    underShadow.addColorStop(0.45, "rgba(15, 23, 42, 0.12)");
    underShadow.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = underShadow;
    ctx.fillRect(0, -maxR, shadowW, maxR * 2);
    ctx.restore();
    ctx.restore();

    // B. Siapkan sisi balik kertas pada flapCanvas: gambar berwarna samar (bukan hitam-putih!)
    const fctx = this.flapCtx;
    fctx.save();
    fctx.scale(this.dpr, this.dpr);
    fctx.clearRect(0, 0, this.pageW, this.pageH);
    this._drawPageBitmap(fctx, liftingPg, 0, 0, this.pageW, this.pageH);

    // Lapisan kertas semi-transparan agar warna ilustrasi tetap terlihat samar seperti konsep 2178
    fctx.globalCompositeOperation = "source-atop";
    fctx.fillStyle = "rgba(255, 253, 248, 0.56)";
    fctx.fillRect(0, 0, this.pageW, this.pageH);
    fctx.restore();

    // C. Pantulkan flapCanvas secara simetris melintasi garis lipatan diagonal
    const flapOffsetX = this.opts.doublePage && isRight ? this.pageW : 0;

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(alpha);
    ctx.scale(-1, 1);

    // Clip hanya bagian kertas yang terangkat (X_orig >= 0)
    ctx.beginPath();
    ctx.rect(0, -maxR, maxR, maxR * 2);
    ctx.clip();

    ctx.save();
    ctx.rotate(-alpha);
    ctx.translate(-mx, -my);
    ctx.drawImage(this.flapCanvas, flapOffsetX, 0, this.pageW, this.pageH);
    ctx.restore();

    // Efek lengkungan 3D silinder + kilau cahaya pada punggung lipatan kertas
    const curlSpan = Math.min(this.pageW, dist * 0.65);
    const curlGrad = ctx.createLinearGradient(0, 0, curlSpan, 0);
    curlGrad.addColorStop(0, "rgba(15, 23, 42, 0.18)");
    curlGrad.addColorStop(0.16, "rgba(255, 255, 255, 0.72)");
    curlGrad.addColorStop(0.45, "rgba(241, 245, 249, 0.18)");
    curlGrad.addColorStop(0.82, "rgba(15, 23, 42, 0.08)");
    curlGrad.addColorStop(1, "rgba(255, 255, 255, 0.30)");

    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = curlGrad;
    ctx.fillRect(0, -maxR, curlSpan, maxR * 2);
    ctx.restore();
  }

  _bindEvents() {
    const getLocalPt = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    };

    const detectCorner = (pt) => {
      const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
      const spreadH = this.pageH;
      const isTop = pt.y < spreadH * 0.5;
      const isRight = pt.x >= spreadW * 0.5;
      if (isRight) return isTop ? "tr" : "br";
      return isTop ? "tl" : "bl";
    };

    this.canvas.addEventListener("pointermove", (e) => {
      const pt = getLocalPt(e);
      if (this.isDragging && !this.isAnimating) {
        const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
        const spreadH = this.pageH;
        const dx = pt.x - this.pointerStart.x;
        const dy = pt.y - this.pointerStart.y;
        if (Math.hypot(dx, dy) > 5) {
          this.hasMoved = true;
          this.hoverPeekPos = null;
          this.pointerPos = this._clampPointerToSpine(pt, this.activeCorner, spreadW, spreadH);
          this.render();
        }
        return;
      }

      // Corner hover peek saat kursor mendekati pojok (Desktop)
      if (!this.isDragging && !this.isAnimating && e.pointerType === "mouse") {
        const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
        const spreadH = this.pageH;
        const corner = detectCorner(pt);
        const cPt = this._getCornerCoords(corner, spreadW, spreadH);
        const d = Math.hypot(pt.x - cPt.x, pt.y - cPt.y);

        const canTurn =
          (corner.endsWith("r") && this.currentPage < this.opts.totalPages) ||
          (corner.endsWith("l") && this.currentPage > 1);

        if (canTurn && d < 64) {
          this.hoverCorner = corner;
          const pullX = corner.endsWith("r") ? cPt.x - 26 : cPt.x + 26;
          const pullY = corner.startsWith("b") ? cPt.y - 26 : cPt.y + 26;
          this.hoverPeekPos = { x: pullX, y: pullY };
          this.canvas.style.cursor = "grab";
          this.render();
        } else if (this.hoverPeekPos) {
          this.hoverPeekPos = null;
          this.hoverCorner = null;
          this.canvas.style.cursor = "default";
          this.render();
        }
      }
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      if (this.isAnimating) return;
      const pt = getLocalPt(e);
      const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);
      const corner = detectCorner(pt);
      const dir = corner.endsWith("r") ? 1 : -1;

      // Cegah lipatan jika sudah di halaman paling awal/akhir
      if (dir === 1 && this.currentPage >= this.opts.totalPages) {
        this.pointerStart = pt;
        this.hasMoved = false;
        return;
      }
      if (dir === -1 && this.currentPage <= 1) {
        this.pointerStart = pt;
        this.hasMoved = false;
        return;
      }

      this.isDragging = true;
      this.hasMoved = false;
      this.activeCorner = corner;
      this.direction = dir;
      this.pointerStart = pt;
      this.hoverPeekPos = null;
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener("pointerup", (e) => {
      const pt = getLocalPt(e);
      const spreadW = this.pageW * (this.opts.doublePage ? 2 : 1);

      if (!this.isDragging) {
        this.opts.onCenterTap(pt);
        return;
      }

      const wasClick = !this.hasMoved;
      this.isDragging = false;

      // Klik cepat pada area pojok/tepi (32% tepi kiri/kanan) langsung membalik halaman tanpa berkedip
      if (wasClick) {
        const edgeZone = spreadW * 0.34;
        if (pt.x >= spreadW - edgeZone && this.currentPage < this.opts.totalPages) {
          this.flipNext(this.activeCorner);
        } else if (pt.x <= edgeZone && this.currentPage > 1) {
          this.flipPrev(this.activeCorner);
        } else {
          this.activeCorner = null;
          this.pointerPos = null;
          this.opts.onCenterTap(pt);
        }
        return;
      }

      // Evaluasi jarak tarik untuk menentukan lanjut balik atau kembali
      const cPt = this._getCornerCoords(this.activeCorner, spreadW, this.pageH);
      const draggedDist = Math.abs((this.pointerPos?.x ?? cPt.x) - cPt.x);
      if (draggedDist > spreadW * 0.25) {
        if (this.direction === 1) this.flipNext(this.activeCorner);
        else this.flipPrev(this.activeCorner);
      } else {
        this._snapBackAnimation();
      }
    });

    this.canvas.addEventListener("pointercancel", () => {
      if (this.isDragging) {
        this._snapBackAnimation();
      }
    });
  }
}

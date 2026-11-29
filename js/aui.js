import {
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  loginAdmin,
  logoutAdmin,
  observeAdminAuth,
  fetchRecentActivities
} from "./fc.js";
import { JecCrypto } from "./jecc.js";
import { showToast, showConfirm } from "./ui-fb.js";
import { GitHubPublisher } from "./ga.js";
import {
  DEFAULT_BOOK_CONFIG,
  generatePublicBookToken,
  fetchAllBooks,
  saveNewBookRecord,
  loadDecryptedBookConfig,
  updateBookSettings,
  deleteBookRecord,
  fetchPresets,
  savePreset,
  loadBookEmbeds,
  saveBookEmbeds
} from "./ab.js";
import {
  fetchAllBatches,
  saveBatch,
  deleteBatch,
  fetchAllStudents,
  getNextStudentIdForBatch,
  generatePin,
  saveStudent,
  toggleStudentStatus,
  deleteStudent
} from "./as.js";
import { BookBuilderManager } from "./bb.js";
import { iconSvg } from "./i.js";

let booksCache = [];
let batchesCache = [];
let studentsCache = [];
let activitiesCache = [];
let currentEmbeds = [];
let currentPageIndexList = [];
let ghConfig = null;
const builder = new BookBuilderManager();

const SHOW_HIDE_FIELDS = [
  ["showThumbnail", "Show Thumbnail"],
  ["showToc", "Show Daftar Isi"],
  ["showSearch", "Show Pencarian Isi Buku"],
  ["showBookmark", "Show Bookmark Halaman"],
  ["showAboutBook", "Show About Book"],
  ["showZoom", "Show Zoom Toggle"],
  ["showSideNavArrows", "Show Panah Kiri/Kanan"],
  ["showFullscreen", "Show Fullscreen"],
  ["showSoundBtn", "Show Tombol Suara"],
  ["showAutoFlipBtn", "Show Auto-Flip"],
  ["showPageNumber", "Show Nomor Halaman"],
  ["showShare", "Show Tombol Share"],
  ["showDownload", "Show Download"],
  ["showPrint", "Show Print"]
];

const CORE_MENU_CHOICES = [
  ["thumb", "Thumbnail"],
  ["toc", "Daftar Isi"],
  ["search", "Pencarian"],
  ["bookmark", "Bookmark"],
  ["zoom", "Zoom Toggle"],
  ["sound", "Suara Flip"],
  ["about", "About Book"],
  ["autoFlip", "Auto-Flip"],
  ["fullscreen", "Fullscreen"],
  ["share", "Share"],
  ["print", "Print"]
];

const YES_NO_FIELDS = [
  ["hardCover", "Hardcover 3D"],
  ["showPageThickness", "Tumpukan Kertas Kanan"],
  ["flipSound", "Efek Suara Flip"],
  ["rtlMode", "Baca Kanan-ke-Kiri (RTL)"],
  ["singlePageMobile", "Single Page di HP"],
  ["doublePageDesktop", "Double Page di Desktop"],
  ["autoFullscreen", "Otomatis Fullscreen"],
  ["autoFlipOnStart", "Auto-Flip Saat Buka"],
  ["rememberLastPage", "Ingat Halaman Terakhir"],
  ["disableRightClick", "Blokir Klik Kanan"]
];

export function switchAdminTab(tabId) {
  document.querySelectorAll(".bnav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== tabId);
  });
}

function hydrateAdminStaticIcons() {
  // Bottom Navigation (Ikon Aktif & Tidak Aktif)
  const navMap = [
    ["tabDashboard", "dashboard", "sparkles"],
    ["tabBuilder", "bookBuilder", "edit"],
    ["tabLibrary", "library", "book"],
    ["tabClasses", "users", "user"],
    ["tabEngine", "sliders", "palette"],
    ["tabEmbeds", "sparkles", "play"],
    ["tabActivity", "activity", "settings"]
  ];
  navMap.forEach(([tab, inactiveIco, activeIco]) => {
    const btn = document.querySelector(`.bnav-item[data-tab="${tab}"]`);
    if (!btn) return;
    const inEl = btn.querySelector(".ico-inactive");
    const acEl = btn.querySelector(".ico-active");
    if (inEl) inEl.innerHTML = iconSvg(inactiveIco, 18);
    if (acEl) acEl.innerHTML = iconSvg(activeIco, 18);
  });

  // Dashboard Quick Access Menu (Icon Saja + Label Ringkas)
  const qaItems = [
    { tab: "tabBuilder", icon: "bookBuilder", title: "Book Builder" },
    { tab: "tabLibrary", icon: "library", title: "Perpustakaan" },
    { tab: "tabClasses", icon: "users", title: "Kelas & Siswa" },
    { tab: "tabEngine", icon: "palette", title: "Engine & Tema" },
    { tab: "tabEmbeds", icon: "sparkles", title: "Embed" },
    { tab: "tabActivity", icon: "activity", title: "Aktivitas" },
    { tab: "tabActivity", icon: "settings", title: "GitHub API" }
  ];
  const qaBar = document.getElementById("dashQuickAccessBar");
  if (qaBar) {
    qaBar.innerHTML = qaItems
      .map(
        (q) => `
      <button type="button" class="qa-icon-btn" data-qa-tab="${q.tab}" title="${q.title}">
        ${iconSvg(q.icon, 20)}
        <span>${q.title}</span>
      </button>
    `
      )
      .join("");
    qaBar.querySelectorAll("[data-qa-tab]").forEach((btn) => {
      btn.onclick = () => switchAdminTab(btn.dataset.qaTab);
    });
  }

  // Tombol Sort di Book Builder
  const sortAscBtn = document.getElementById("bldSortAscBtn");
  const sortDescBtn = document.getElementById("bldSortDescBtn");
  if (sortAscBtn) sortAscBtn.innerHTML = `${iconSvg("sortAsc", 15)}<span>Urut 1,2,3 / A→Z</span>`;
  if (sortDescBtn) sortDescBtn.innerHTML = `${iconSvg("sortAsc", 15)}<span>Z→A</span>`;

  // Tombol Preview Tema Modal
  const modalBtn = document.getElementById("openThemeModalBtn");
  if (modalBtn) modalBtn.innerHTML = `${iconSvg("eye", 15)}<span>Preview Tema (Modal)</span>`;
}

function buildSwitchGrids() {
  document.getElementById("showHideGrid").innerHTML = SHOW_HIDE_FIELDS.map(
    ([key, label]) =>
      `<label class="switch-row"><span>${label}</span><input type="checkbox" data-cfg="${key}"></label>`
  ).join("");

  document.getElementById("yesNoGrid").innerHTML = YES_NO_FIELDS.map(
    ([key, label]) =>
      `<label class="switch-row"><span>${label}</span><input type="checkbox" data-cfg="${key}"></label>`
  ).join("");

  // Pilihan 6 Menu Utama (sisanya masuk ke Titik 3)
  const coreBox = document.getElementById("coreMenuOrderBox");
  if (coreBox) {
    coreBox.innerHTML = CORE_MENU_CHOICES.map(
      ([id, label]) => `
      <label class="check-pill">
        <input type="checkbox" name="coreMenuChoice" value="${id}">
        ${label}
      </label>
    `
    ).join("");

    coreBox.querySelectorAll('input[name="coreMenuChoice"]').forEach((chk) => {
      chk.onchange = () => {
        const checked = [...coreBox.querySelectorAll('input[name="coreMenuChoice"]:checked')];
        if (checked.length > 6) {
          chk.checked = false;
          showToast("Maksimal 6 menu inti di bar utama. Selebihnya otomatis masuk ke Titik 3 (⋮).", "info");
        }
      };
    });
  }
}

function animateCounter(el, target) {
  if (!el) return;
  const end = Number(target) || 0;
  let start = 0;
  const step = Math.max(1, Math.ceil(end / 18));
  const timer = setInterval(() => {
    start += step;
    if (start >= end) {
      el.textContent = end;
      clearInterval(timer);
    } else {
      el.textContent = start;
    }
  }, 24);
}

export function initAdminStudio() {
  hydrateAdminStaticIcons();

  document.querySelectorAll(".bnav-item").forEach((btn) => {
    btn.onclick = () => switchAdminTab(btn.dataset.tab);
  });

  observeAdminAuth(async (user) => {
    if (user) {
      document.getElementById("loginView").classList.add("hidden");
      document.getElementById("dashboardView").classList.remove("hidden");
      document.getElementById("adminAccountInfo").textContent = user.email;
      buildSwitchGrids();
      document.getElementById("upSecretKey").value = JecCrypto.generateSecretKey();
      document.getElementById("upPublicToken").value = generatePublicBookToken("JEC");
      document.getElementById("stuPinInput").value = generatePin(4);
      await refreshAllData();
    } else {
      document.getElementById("loginView").classList.remove("hidden");
      document.getElementById("dashboardView").classList.add("hidden");
    }
  });

  document.getElementById("adminLoginForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await loginAdmin(
        document.getElementById("adminEmail").value,
        document.getElementById("adminPass").value
      );
      showToast("Berhasil masuk ke JEC Admin Studio!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("logoutBtn").onclick = () => logoutAdmin();
  document.getElementById("genBookKeyBtn").onclick = () => {
    document.getElementById("upSecretKey").value = JecCrypto.generateSecretKey();
  };
  document.getElementById("genUpPubTokenBtn").onclick = () => {
    document.getElementById("upPublicToken").value = generatePublicBookToken("JEC");
  };
  document.getElementById("genPinBtn").onclick = () => {
    document.getElementById("stuPinInput").value = generatePin(4);
  };

  bindBookBuilderEvents();
  bindLibraryAndUploadEvents();
  bindClassStudentEvents();
  bindEngineAndPreviewModalEvents();
  bindEmbedEvents();
  bindActivityAndSettingsEvents();
}

async function refreshAllData() {
  const ghSnap = await getDoc(doc(db, "admin_secrets", "github"));
  if (ghSnap.exists()) {
    ghConfig = ghSnap.data();
    document.getElementById("ghOwner").value = ghConfig.owner || "";
    document.getElementById("ghRepo").value = ghConfig.repo || "";
    document.getElementById("ghBranch").value = ghConfig.branch || "main";
    document.getElementById("ghToken").value = ghConfig.token || "";
  }

  [booksCache, batchesCache, studentsCache, activitiesCache] = await Promise.all([
    fetchAllBooks(),
    fetchAllBatches(),
    fetchAllStudents(),
    fetchRecentActivities(60).catch(() => [])
  ]);

  renderDashboardStats();
  renderLibraryUI();
  renderBatchesAndStudentsUI();
  renderActivityUI();
  await loadPresetsDropdown();
}

// ==========================================================================
// 1. DASHBOARD MINIMALIS & QUICK ACCESS
// ==========================================================================
function renderDashboardStats() {
  const totalPages = booksCache.reduce((sum, b) => sum + (Number(b.totalPages) || 0), 0);
  const activeStudents = studentsCache.filter((s) => s.active !== false).length;

  animateCounter(document.getElementById("statBatches"), batchesCache.length);
  animateCounter(document.getElementById("statStudents"), activeStudents);
  animateCounter(document.getElementById("statBooks"), booksCache.length);
  animateCounter(document.getElementById("statPages"), totalPages);

  // Ringkasan Perpustakaan per Kelas
  const classPrevEl = document.getElementById("dashClassLibraryPreview");
  classPrevEl.innerHTML =
    batchesCache
      .map((bt) => {
        const countStu = studentsCache.filter((s) => s.batchCode === bt.id).length;
        const countBook = (bt.bookIds || []).length;
        return `
        <div class="item-row">
          <div>
            <span class="badge">Kelas ${bt.id}</span> <strong>${bt.name}</strong>
            <div style="font-size:11.5px;color:var(--muted);margin-top:3px;">${countStu} Siswa • ${countBook} Buku Perpustakaan</div>
          </div>
          <button class="btn btn-sm btn-soft" data-goto-lib="1">Kelola</button>
        </div>
      `;
      })
      .join("") || `<p style="color:var(--muted);font-size:12.5px;">Belum ada kelas terdaftar.</p>`;

  classPrevEl.querySelectorAll("[data-goto-lib]").forEach((btn) => {
    btn.onclick = () => switchAdminTab("tabLibrary");
  });

  // Ringkasan Buku Publik Token
  const pubBooks = booksCache.filter((b) => b.isPublicToken === true);
  const pubPrevEl = document.getElementById("dashPublicBooksPreview");
  pubPrevEl.innerHTML =
    pubBooks
      .slice(0, 4)
      .map(
        (b) => `
    <div class="item-row">
      <div>
        <strong>${b.title}</strong> <span class="badge amber">Token: ${b.publicToken || "-"}</span>
        <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${b.totalPages} Hal • Akses Publik Token</div>
      </div>
      <a href="r.html?book=${encodeURIComponent(b.id)}&preview=admin" target="_blank" class="btn btn-sm btn-primary">Preview</a>
    </div>
  `
      )
      .join("") || `<p style="color:var(--muted);font-size:12.5px;">Belum ada buku publik bertoken.</p>`;
}

// ==========================================================================
// 2. BOOK BUILDER (DRAG & DROP + URUTKAN OTOMATIS A->Z / 1, 2, 3...)
// ==========================================================================
function renderBuilderPagesGrid() {
  const grid = document.getElementById("builderPagesGrid");
  const countBadge = document.getElementById("builderPageCount");
  const pages = builder.getPages();
  countBadge.textContent = `${pages.length} Halaman`;

  if (pages.length === 0) {
    grid.innerHTML = `<p style="color:var(--muted);font-size:13px;grid-column:1/-1;">Belum ada halaman. Unggah gambar, import PDF, atau buat sampul kustom di atas.</p>`;
    return;
  }

  grid.innerHTML = pages
    .map(
      (pg, idx) => `
    <div class="bpage-card" draggable="true" data-bidx="${idx}">
      <div class="bpage-thumb">
        <span class="bpage-num">Hal ${idx + 1}</span>
        <span class="bpage-drag-badge" title="Tarik untuk mengurutkan">${iconSvg("dragHandle", 13)}</span>
        <img src="${pg.previewUrl}" alt="Hal ${idx + 1}">
      </div>
      <div class="bpage-title" title="${pg.fileName || pg.label}">${pg.label}</div>
      <div class="bpage-actions">
        <input type="number" class="bpage-jump-input" min="1" max="${pages.length}" value="${idx + 1}" title="Ketik nomor halaman tujuan lalu tekan Enter" data-bjump="${idx}">
        <button type="button" class="del" data-bdel="${idx}">Hapus</button>
      </div>
    </div>
  `
    )
    .join("");

  // 1. Pindah cepat dengan mengetik nomor halaman tujuan
  grid.querySelectorAll("[data-bjump]").forEach((inp) => {
    inp.onchange = () => {
      const fromIdx = Number(inp.dataset.bjump);
      const targetNum = Number(inp.value);
      if (builder.movePageToNumber(fromIdx, targetNum)) {
        renderBuilderPagesGrid();
      }
    };
  });

  // 2. Hapus halaman
  grid.querySelectorAll("[data-bdel]").forEach((btn) => {
    btn.onclick = () => {
      builder.removePage(Number(btn.dataset.bdel));
      renderBuilderPagesGrid();
    };
  });

  // 3. Drag & Drop Desktop (HTML5 Drag API) + Touch Mobile
  let dragSrcIdx = null;
  const cards = [...grid.querySelectorAll(".bpage-card")];

  cards.forEach((card) => {
    // Desktop Mouse Drag
    card.addEventListener("dragstart", (e) => {
      dragSrcIdx = Number(card.dataset.bidx);
      card.classList.add("dragging");
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });

    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      card.classList.add("drag-over");
    });

    card.addEventListener("dragleave", () => {
      card.classList.remove("drag-over");
    });

    card.addEventListener("drop", (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      const targetIdx = Number(card.dataset.bidx);
      if (dragSrcIdx !== null && dragSrcIdx !== targetIdx) {
        builder.reorderPage(dragSrcIdx, targetIdx);
        renderBuilderPagesGrid();
      }
    });

    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      cards.forEach((c) => c.classList.remove("drag-over"));
    });

    // Mobile Touch Drag & Drop
    let touchTimer = null;
    let isTouchDragging = false;
    let touchSrcIdx = null;

    card.addEventListener("touchstart", (e) => {
      if (e.target.closest("input, button")) return;
      touchSrcIdx = Number(card.dataset.bidx);
      touchTimer = setTimeout(() => {
        isTouchDragging = true;
        card.classList.add("dragging");
        if (navigator.vibrate) navigator.vibrate(25);
      }, 220);
    }, { passive: true });

    card.addEventListener("touchmove", (e) => {
      if (!isTouchDragging) {
        clearTimeout(touchTimer);
        return;
      }
      e.preventDefault();
      const touch = e.touches[0];
      const overEl = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".bpage-card");
      cards.forEach((c) => c.classList.remove("drag-over"));
      if (overEl && overEl !== card) {
        overEl.classList.add("drag-over");
      }
    }, { passive: false });

    card.addEventListener("touchend", (e) => {
      clearTimeout(touchTimer);
      if (!isTouchDragging) return;
      isTouchDragging = false;
      card.classList.remove("dragging");

      const touch = e.changedTouches[0];
      const dropEl = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".bpage-card");
      cards.forEach((c) => c.classList.remove("drag-over"));

      if (dropEl && touchSrcIdx !== null) {
        const dropIdx = Number(dropEl.dataset.bidx);
        if (touchSrcIdx !== dropIdx) {
          builder.reorderPage(touchSrcIdx, dropIdx);
          renderBuilderPagesGrid();
        }
      }
    });
  });
}

function bindBookBuilderEvents() {
  const progBox = document.getElementById("builderProgBox");
  const progFill = document.getElementById("builderProgFill");
  const progText = document.getElementById("builderProgText");

  const setProg = (pct, msg) => {
    progBox.classList.remove("hidden");
    progFill.style.width = `${pct}%`;
    progText.textContent = msg;
  };

  document.getElementById("bldAddImagesInput").onchange = async (e) => {
    if (!e.target.files.length) return;
    try {
      await builder.addImageFiles(e.target.files, setProg);
      renderBuilderPagesGrid();
      showToast(`${e.target.files.length} halaman ditambahkan & diurutkan otomatis!`, "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      e.target.value = "";
      setTimeout(() => progBox.classList.add("hidden"), 1500);
    }
  };

  document.getElementById("bldAddPdfInput").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      await builder.addPdfFile(file, setProg);
      renderBuilderPagesGrid();
      showToast("Seluruh halaman PDF berhasil diimpor!", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      e.target.value = "";
      setTimeout(() => progBox.classList.add("hidden"), 1500);
    }
  };

  document.getElementById("bldAddCoverBtn").onclick = async () => {
    await builder.addCustomTemplatePage({
      title: document.getElementById("bldTitle").value.trim() || "ENGLISH MODULE",
      subtitle: document.getElementById("bldSubtitle").value.trim() || "Jagat Education Center",
      badge: document.getElementById("bldCoverBadge").value.trim() || "UNIT 01",
      bgColor: document.getElementById("bldCoverBg").value,
      accentColor: document.getElementById("bldCoverAccent").value,
      insertAtTop: document.getElementById("bldCoverAtTop").checked
    });
    renderBuilderPagesGrid();
    showToast("Halaman sampul kustom ditambahkan!", "success");
  };

  document.getElementById("bldSortAscBtn").onclick = () => {
    if (builder.getPages().length < 2) return;
    builder.sortPagesNatural("asc");
    renderBuilderPagesGrid();
    showToast("Halaman diurutkan 1, 2, 3... / A → Z", "success");
  };

  document.getElementById("bldSortDescBtn").onclick = () => {
    if (builder.getPages().length < 2) return;
    builder.sortPagesNatural("desc");
    renderBuilderPagesGrid();
    showToast("Halaman diurutkan Z → A", "success");
  };

  document.getElementById("bldClearBtn").onclick = async () => {
    if (builder.getPages().length === 0) return;
    if (!(await showConfirm("Reset Kerangka", "Hapus semua halaman dari kerangka buku ini?"))) return;
    builder.clearAll();
    renderBuilderPagesGrid();
  };

  document.getElementById("bldDownloadZipBtn").onclick = async () => {
    const code = document.getElementById("bldFolderCode").value.trim();
    const title = document.getElementById("bldTitle").value.trim();
    try {
      const zipBlob = await builder.buildStandardProjectZip(
        code,
        {
          title,
          subtitle: document.getElementById("bldSubtitle").value.trim(),
          category: document.getElementById("bldCategory").value.trim()
        },
        setProg
      );
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${code}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`File ${code}.zip berhasil dibuat & diunduh!`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("bldDirectPublishBtn").onclick = async () => {
    if (!ghConfig?.token || !ghConfig?.owner || !ghConfig?.repo) {
      showToast("Lengkapi konfigurasi GitHub API di menu Aktivitas & Settings terlebih dahulu!", "error");
      switchAdminTab("tabActivity");
      return;
    }
    const code = document.getElementById("bldFolderCode").value.trim();
    const title = document.getElementById("bldTitle").value.trim();
    if (!code || !title) {
      showToast("Kode folder rilis dan judul buku wajib diisi.", "error");
      return;
    }

    try {
      const secretKey = JecCrypto.generateSecretKey();
      const gh = new GitHubPublisher(ghConfig);
      const res = await builder.directEncryptAndPublish(code, secretKey, gh, setProg);

      await saveNewBookRecord({
        folderCode: res.folderCode,
        title,
        subtitle: document.getElementById("bldSubtitle").value.trim(),
        category: document.getElementById("bldCategory").value.trim(),
        totalPages: res.totalPages,
        secretKey
      });

      showToast(`Buku ${title} (${res.totalPages} hal) terbit di Perpustakaan!`, "success");
      await refreshAllData();
      switchAdminTab("tabLibrary");
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

// ==========================================================================
// 3. PERPUSTAKAAN (KELOMPOK PER KELAS + WADAH BUKU PUBLIK TOKEN)
// ==========================================================================
function buildBookActionButtonsHtml(b) {
  return `
    <div style="display:flex;flex-wrap:wrap;gap:5px;">
      <a href="r.html?book=${encodeURIComponent(b.id)}&preview=admin" target="_blank" class="btn btn-sm btn-primary">Preview</a>
      <button type="button" class="btn btn-sm btn-warning" data-tok-book="${b.id}">Token</button>
      <button type="button" class="btn btn-sm btn-soft" data-cfg-book="${b.id}">Engine</button>
      <button type="button" class="btn btn-sm btn-danger" data-del-book="${b.id}">Hapus</button>
    </div>
  `;
}

function renderLibraryUI() {
  const pubContainer = document.getElementById("publicTokenBooksContainer");
  const classContainer = document.getElementById("classGroupedLibraryContainer");
  const unassignedContainer = document.getElementById("unassignedBooksContainer");
  const cfgSel = document.getElementById("cfgBookSelect");
  const embSel = document.getElementById("embBookSelect");

  const opts = booksCache
    .map((b) => `<option value="${b.id}">[${b.folderCode}] ${b.title}</option>`)
    .join("");
  cfgSel.innerHTML = opts;
  embSel.innerHTML = opts;

  // A. Wadah Buku Publik Token
  const publicBooks = booksCache.filter((b) => b.isPublicToken === true);
  pubContainer.innerHTML =
    publicBooks
      .map(
        (b) => `
      <div class="item-row">
        <div style="flex:1;min-width:200px;">
          <strong>${b.title}</strong>
          <span class="badge amber">Token: ${b.publicToken || "-"}</span>
          <span class="badge">${b.totalPages} Hal</span>
          <div style="font-size:11.5px;color:#92400e;margin-top:4px;">Ket: ${b.tokenInfo || "-"}</div>
        </div>
        ${buildBookActionButtonsHtml(b)}
      </div>
    `
      )
      .join("") ||
    `<p style="color:var(--muted);font-size:12.5px;">Belum ada buku di wadah Publik Token. Klik tombol <strong>Token</strong> pada buku mana saja untuk mengaktifkan akses publik bertoken.</p>`;

  // B. Perpustakaan Dikelompokkan Berdasarkan Kelas (Batch)
  const assignedBookIds = new Set();
  classContainer.innerHTML =
    batchesCache
      .map((bt) => {
        const classBookIds = bt.bookIds || [];
        classBookIds.forEach((id) => assignedBookIds.add(id));
        const classBooks = booksCache.filter((b) => classBookIds.includes(b.id));
        const unassignedOptions = booksCache
          .filter((b) => !classBookIds.includes(b.id))
          .map((b) => `<option value="${b.id}">[${b.folderCode}] ${b.title}</option>`)
          .join("");

        return `
        <div class="lib-group-box">
          <div class="lib-group-head">
            <div>
              <span class="badge">Kelas ${bt.id}</span> <strong>${bt.name}</strong>
              <span style="font-size:11.5px;color:var(--muted);margin-left:6px;">(${classBooks.length} Buku)</span>
            </div>
            ${
              unassignedOptions
                ? `
              <div style="display:flex;gap:6px;align-items:center;">
                <select id="addBookToBatch_${bt.id}" style="padding:5px 8px;border-radius:8px;border:1px solid #cbd5e1;font-size:11.5px;">
                  ${unassignedOptions}
                </select>
                <button type="button" class="btn btn-sm btn-primary" data-add-batch-book="${bt.id}">+ Masukkan Buku</button>
              </div>
            `
                : ""
            }
          </div>

          ${
            classBooks.length > 0
              ? classBooks
                  .map(
                    (b) => `
              <div class="item-row" style="background:#ffffff;">
                <div>
                  <strong>${b.title}</strong> <span class="badge purple">${b.folderCode}</span>
                  ${b.isPublicToken ? `<span class="badge amber">Juga Publik Token</span>` : ""}
                  <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${b.category} • ${b.totalPages} Halaman</div>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
                  ${buildBookActionButtonsHtml(b)}
                  <button type="button" class="btn btn-sm btn-soft" title="Keluarkan dari kelas ini" data-rem-batch="${bt.id}" data-rem-book="${b.id}">Keluarkan</button>
                </div>
              </div>
            `
                  )
                  .join("")
              : `<p style="color:var(--muted);font-size:12px;">Belum ada buku di dalam wadah kelas ini.</p>`
          }
        </div>
      `;
      })
      .join("") || `<p style="color:var(--muted);font-size:12.5px;">Belum ada kelas. Buat kelas di menu <strong>Kelas &amp; Siswa</strong>.</p>`;

  // C. Wadah Buku Umum / Belum Masuk Kelas
  const orphanBooks = booksCache.filter((b) => !assignedBookIds.has(b.id) && !b.isPublicToken);
  unassignedContainer.innerHTML =
    orphanBooks
      .map(
        (b) => `
      <div class="item-row">
        <div>
          <strong>${b.title}</strong> <span class="badge">${b.folderCode}</span>
          <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${b.category} • ${b.totalPages} Halaman</div>
        </div>
        ${buildBookActionButtonsHtml(b)}
      </div>
    `
      )
      .join("") || `<p style="color:var(--muted);font-size:12.5px;">Semua buku sudah dikelompokkan ke kelas atau publik token.</p>`;

  // Bind aksi tombol di dalam Perpustakaan
  classContainer.querySelectorAll("[data-add-batch-book]").forEach((btn) => {
    btn.onclick = async () => {
      const batchId = btn.dataset.addBatchBook;
      const bt = batchesCache.find((x) => x.id === batchId);
      const sel = document.getElementById(`addBookToBatch_${batchId}`);
      if (!bt || !sel?.value) return;
      const nextIds = [...new Set([...(bt.bookIds || []), sel.value])];
      await saveBatch(bt.id, bt.name, nextIds);
      showToast(`Buku dimasukkan ke kelas ${bt.name}`, "success");
      await refreshAllData();
    };
  });

  classContainer.querySelectorAll("[data-rem-batch]").forEach((btn) => {
    btn.onclick = async () => {
      const bt = batchesCache.find((x) => x.id === btn.dataset.remBatch);
      if (!bt) return;
      const nextIds = (bt.bookIds || []).filter((id) => id !== btn.dataset.remBook);
      await saveBatch(bt.id, bt.name, nextIds);
      showToast("Buku dikeluarkan dari kelas", "info");
      await refreshAllData();
    };
  });

  document.querySelectorAll("[data-cfg-book]").forEach((btn) => {
    btn.onclick = () => {
      cfgSel.value = btn.dataset.cfgBook;
      cfgSel.dispatchEvent(new Event("change"));
      switchAdminTab("tabEngine");
    };
  });

  document.querySelectorAll("[data-tok-book]").forEach((btn) => {
    btn.onclick = () => openTokenEditModal(btn.dataset.tokBook);
  });

  document.querySelectorAll("[data-del-book]").forEach((btn) => {
    btn.onclick = async () => {
      if (!(await showConfirm("Hapus Buku", "Hapus buku ini dari Perpustakaan Firebase?"))) return;
      await deleteBookRecord(btn.dataset.delBook);
      showToast("Buku dihapus dari Perpustakaan", "success");
      await refreshAllData();
    };
  });

  // Bonus Buku Individual Siswa
  const assignStuSel = document.getElementById("assignStuSelect");
  assignStuSel.innerHTML = studentsCache
    .map((s) => `<option value="${s.id}">[${s.id}] ${s.name}</option>`)
    .join("");
  syncStudentAssignCheckboxes();

  if (booksCache.length > 0) {
    populateEngineForm(booksCache[0]);
    loadEmbedsForSelectedBook();
  }
}

function syncStudentAssignCheckboxes() {
  const stuId = document.getElementById("assignStuSelect").value;
  const st = studentsCache.find((s) => s.id === stuId);
  const selected = st?.extraBooks || [];
  document.getElementById("assignStuBooksBox").innerHTML =
    booksCache
      .map(
        (b) => `
    <label class="check-pill">
      <input type="checkbox" name="asgStuBook" value="${b.id}" ${selected.includes(b.id) ? "checked" : ""}>
      [${b.folderCode}] ${b.title}
    </label>
  `
      )
      .join("") || `<small style="color:var(--muted);">Belum ada buku di Perpustakaan.</small>`;
}

// Modal Pengaturan Cepat Token Buku Publik
let editingTokenBookId = null;
function openTokenEditModal(bookId) {
  const book = booksCache.find((b) => b.id === bookId);
  if (!book) return;
  editingTokenBookId = bookId;

  document.getElementById("modalTokBookTitle").textContent = `${book.title} (${book.folderCode})`;
  document.getElementById("modalTokEnabled").checked = Boolean(book.isPublicToken);
  document.getElementById("modalTokCode").value = book.publicToken || generatePublicBookToken("JEC");
  document.getElementById("modalTokInfo").value =
    book.tokenInfo || "Hubungi Admin Jagat Education Center untuk mendapatkan token akses buku ini.";

  document.getElementById("tokenEditModal").classList.add("active");
}

function bindLibraryAndUploadEvents() {
  document.getElementById("upIsPublicToken").onchange = (e) => {
    document.getElementById("upPublicTokenBox").classList.toggle("hidden", !e.target.checked);
  };

  document.getElementById("startUploadBtn").onclick = async () => {
    if (!ghConfig?.token || !ghConfig?.owner || !ghConfig?.repo) {
      showToast("Lengkapi konfigurasi GitHub API di menu Aktivitas & Settings terlebih dahulu!", "error");
      switchAdminTab("tabActivity");
      return;
    }
    const folderCode = document.getElementById("upFolderCode").value.trim();
    const title = document.getElementById("upTitle").value.trim();
    const subtitle = document.getElementById("upSubtitle").value.trim();
    const category = document.getElementById("upCategory").value.trim();
    const secretKey = document.getElementById("upSecretKey").value.trim();
    const zipFile = document.getElementById("upZipFile").files[0];
    const isPublicToken = document.getElementById("upIsPublicToken").checked;
    const publicToken = document.getElementById("upPublicToken").value.trim();
    const tokenInfo = document.getElementById("upTokenInfo").value.trim();

    if (!folderCode || !title || !zipFile || !secretKey) {
      showToast("Kode folder, judul, kunci enkripsi, dan file ZIP wajib diisi.", "error");
      return;
    }

    const progBox = document.getElementById("uploadProgBox");
    const progFill = document.getElementById("uploadProgFill");
    const progText = document.getElementById("uploadProgText");
    progBox.classList.remove("hidden");

    try {
      const gh = new GitHubPublisher(ghConfig);
      const result = await gh.processAndUploadBookZip(
        zipFile,
        folderCode,
        secretKey,
        (pct, msg) => {
          progFill.style.width = `${pct}%`;
          progText.textContent = msg;
        }
      );

      await saveNewBookRecord({
        folderCode: result.folderCode,
        title,
        subtitle,
        category,
        totalPages: result.totalPages,
        secretKey,
        isPublicToken,
        publicToken,
        tokenInfo
      });

      showToast(`Sukses! ${result.uploadedCount} halaman terbit di Perpustakaan!`, "success");
      document.getElementById("upSecretKey").value = JecCrypto.generateSecretKey();
      await refreshAllData();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("assignStuSelect").onchange = syncStudentAssignCheckboxes;
  document.getElementById("saveStuAssignBtn").onclick = async () => {
    const stuId = document.getElementById("assignStuSelect").value;
    if (!stuId) return;
    const extraBooks = [...document.querySelectorAll('input[name="asgStuBook"]:checked')].map(
      (c) => c.value
    );
    await updateDoc(doc(db, "students", stuId), { extraBooks });
    showToast(`Buku bonus untuk siswa ${stuId} disimpan!`, "success");
    await refreshAllData();
  };

  // Event Modal Token
  document.getElementById("closeTokenEditBtn").onclick = () => {
    document.getElementById("tokenEditModal").classList.remove("active");
  };
  document.getElementById("modalGenTokBtn").onclick = () => {
    document.getElementById("modalTokCode").value = generatePublicBookToken("JEC");
  };
  document.getElementById("saveModalTokBtn").onclick = async () => {
    if (!editingTokenBookId) return;
    const enabled = document.getElementById("modalTokEnabled").checked;
    const tokenCode = document.getElementById("modalTokCode").value.trim().toUpperCase();
    const tokenInfo = document.getElementById("modalTokInfo").value.trim();

    await updateDoc(doc(db, "books", editingTokenBookId), {
      isPublicToken: enabled,
      publicToken: tokenCode,
      tokenInfo
    });
    document.getElementById("tokenEditModal").classList.remove("active");
    showToast("Pengaturan Buku Publik Token diperbarui!", "success");
    await refreshAllData();
  };
}

// ==========================================================================
// 4. KELAS & SISWA
// ==========================================================================
function renderBatchesAndStudentsUI() {
  document.getElementById("batchesListContainer").innerHTML =
    batchesCache
      .map((bt) => {
        const stuCount = studentsCache.filter((s) => s.batchCode === bt.id).length;
        return `
      <div class="item-row">
        <div>
          <span class="badge">Kelas ${bt.id}</span> <strong>${bt.name}</strong>
          <div style="font-size:12px;color:var(--muted);margin-top:3px;">${stuCount} Siswa • ${(bt.bookIds || []).length} Buku</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm btn-soft" data-edit-batch="${bt.id}">Edit</button>
          <button class="btn btn-sm btn-danger" data-del-batch="${bt.id}">Hapus</button>
        </div>
      </div>
    `;
      })
      .join("") || `<p style="color:var(--muted);font-size:13px;">Belum ada kelas.</p>`;

  document.querySelectorAll("[data-edit-batch]").forEach((btn) => {
    btn.onclick = () => {
      const bt = batchesCache.find((x) => x.id === btn.dataset.editBatch);
      if (!bt) return;
      document.getElementById("batchCodeInput").value = bt.id;
      document.getElementById("batchNameInput").value = bt.name;
    };
  });

  document.querySelectorAll("[data-del-batch]").forEach((btn) => {
    btn.onclick = async () => {
      if (!(await showConfirm("Hapus Kelas", `Hapus kelas ${btn.dataset.delBatch}?`))) return;
      await deleteBatch(btn.dataset.delBatch);
      await refreshAllData();
    };
  });

  const stuBatchSel = document.getElementById("stuBatchSelect");
  stuBatchSel.innerHTML =
    batchesCache.map((bt) => `<option value="${bt.id}">${bt.id} — ${bt.name}</option>`).join("") ||
    `<option value="2601">2601 — Default</option>`;
  document.getElementById("stuIdInput").value = getNextStudentIdForBatch(
    stuBatchSel.value,
    studentsCache
  );

  document.getElementById("studentsListContainer").innerHTML =
    studentsCache
      .map(
        (st) => `
    <div class="item-row">
      <div>
        <strong>${st.id}</strong> — ${st.name}
        <span class="badge ${st.active === false ? "off" : "green"}">${st.active === false ? "Nonaktif" : "Aktif"}</span>
        <div style="font-size:12px;color:var(--muted);margin-top:3px;">Kelas: ${st.batchCode} • PIN: <code>${st.pin}</code> • Bonus: ${(st.extraBooks || []).length}</div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-sm btn-soft" data-toggle-stu="${st.id}">${st.active === false ? "Aktifkan" : "Nonaktifkan"}</button>
        <button class="btn btn-sm btn-danger" data-del-stu="${st.id}">Hapus</button>
      </div>
    </div>
  `
      )
      .join("") || `<p style="color:var(--muted);font-size:13px;">Belum ada siswa terdaftar.</p>`;

  document.querySelectorAll("[data-toggle-stu]").forEach((btn) => {
    btn.onclick = async () => {
      const st = studentsCache.find((x) => x.id === btn.dataset.toggleStu);
      await toggleStudentStatus(st.id, st.active !== false);
      await refreshAllData();
    };
  });

  document.querySelectorAll("[data-del-stu]").forEach((btn) => {
    btn.onclick = async () => {
      if (!(await showConfirm("Hapus Siswa", `Hapus akun siswa ${btn.dataset.delStu}?`))) return;
      await deleteStudent(btn.dataset.delStu);
      await refreshAllData();
    };
  });
}

function bindClassStudentEvents() {
  document.getElementById("stuBatchSelect").onchange = (e) => {
    document.getElementById("stuIdInput").value = getNextStudentIdForBatch(
      e.target.value,
      studentsCache
    );
  };

  document.getElementById("saveBatchBtn").onclick = async () => {
    try {
      const code = document.getElementById("batchCodeInput").value.trim();
      const name = document.getElementById("batchNameInput").value.trim();
      const existing = batchesCache.find((b) => b.id === code);
      await saveBatch(code, name, existing ? existing.bookIds : []);
      showToast(`Kelas ${code} berhasil disimpan!`, "success");
      await refreshAllData();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("saveStudentBtn").onclick = async () => {
    try {
      const id = document.getElementById("stuIdInput").value.trim();
      const name = document.getElementById("stuNameInput").value.trim();
      const pin = document.getElementById("stuPinInput").value.trim();
      if (!name) throw new Error("Nama siswa wajib diisi.");

      const existing = studentsCache.find((s) => s.id === id);
      await saveStudent({
        id,
        name,
        pin,
        active: true,
        extraBooks: existing ? existing.extraBooks : []
      });
      showToast(`Siswa ${id} (${name}) disimpan!`, "success");
      document.getElementById("stuNameInput").value = "";
      document.getElementById("stuPinInput").value = generatePin(4);
      await refreshAllData();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

// ==========================================================================
// 5. ENGINE, TEMA, PREVIEW MODAL, ABOUT BOOK & METADATA PENCARIAN
// ==========================================================================
function renderPageIndexList() {
  const box = document.getElementById("pageIndexListContainer");
  if (!box) return;
  if (currentPageIndexList.length === 0) {
    box.innerHTML = `<p style="color:var(--muted);font-size:12px;">Belum ada indeks pencarian halaman. Tambahkan nomor halaman &amp; kata kunci di atas.</p>`;
    return;
  }

  currentPageIndexList.sort((a, b) => Number(a.page) - Number(b.page));
  box.innerHTML = currentPageIndexList
    .map(
      (item, idx) => `
    <div class="item-row" style="padding:7px 10px;">
      <div>
        <span class="badge">Hal ${item.page}</span> <strong>${item.title}</strong>
        <div style="font-size:11.5px;color:var(--muted);">${item.keywords || "-"}</div>
      </div>
      <button type="button" class="btn btn-sm btn-danger" data-del-pidx="${idx}">Hapus</button>
    </div>
  `
    )
    .join("");

  box.querySelectorAll("[data-del-pidx]").forEach((btn) => {
    btn.onclick = () => {
      currentPageIndexList.splice(Number(btn.dataset.delPidx), 1);
      renderPageIndexList();
    };
  });
}

function applyConfigObjectToEngineForm(cfg) {
  document.querySelectorAll("[data-cfg]").forEach((el) => {
    el.checked = Boolean(cfg[el.dataset.cfg]);
  });

  // 6 Menu Inti
  const coreOrder = Array.isArray(cfg.coreMenuOrder) ? cfg.coreMenuOrder : DEFAULT_BOOK_CONFIG.coreMenuOrder;
  document.querySelectorAll('input[name="coreMenuChoice"]').forEach((chk) => {
    chk.checked = coreOrder.includes(chk.value);
  });

  document.getElementById("cfgAutoFlipSec").value = cfg.autoFlipInterval || 5;
  document.getElementById("cfgMenuPos").value = cfg.menuPosition || "floating";
  document.getElementById("cfgBgType").value = cfg.bgType || "color";
  document.getElementById("cfgBgValue").value = cfg.bgValue || "#0f172a";
  document.getElementById("cfgToolbarBg").value = cfg.toolbarBg || "#1e293b";
  document.getElementById("cfgAccent").value = cfg.accentColor || "#2563eb";
  document.getElementById("cfgTextColor").value = cfg.textColor || "#f8fafc";
  document.getElementById("cfgBrandTitle").value = cfg.brandTitle || "";
  document.getElementById("cfgLogoUrl").value = cfg.logoUrl || "assets/l/l.svg";

  // Pola Logo Repeat (assets/l/l.svg)
  document.getElementById("cfgBgLogoRepeat").checked = cfg.bgLogoRepeat ?? true;
  document.getElementById("cfgBgLogoUrl").value = cfg.bgLogoUrl || "assets/l/l.svg";
  document.getElementById("cfgBgLogoSize").value = cfg.bgLogoSize || 110;
  document.getElementById("cfgBgLogoOpacity").value = cfg.bgLogoOpacity ?? 0.08;

  // About Book
  const about = cfg.aboutBook || DEFAULT_BOOK_CONFIG.aboutBook;
  document.getElementById("cfgAboutAuthor").value = about.author || "";
  document.getElementById("cfgAboutPublisher").value = about.publisher || "";
  document.getElementById("cfgAboutYear").value = about.releaseYear || "2026";
  document.getElementById("cfgAboutSummary").value = about.summary || "";
  document.getElementById("cfgAboutNotes").value = about.notes || "";

  // Metadata Indeks Pencarian
  currentPageIndexList = Array.isArray(cfg.pageIndex) ? [...cfg.pageIndex] : [];
  renderPageIndexList();
}

async function populateEngineForm(book) {
  if (!book) return;
  document.getElementById("cfgTitle").value = book.title || "";
  document.getElementById("cfgSubtitle").value = book.subtitle || "";
  document.getElementById("cfgCategory").value = book.category || "";

  document.getElementById("cfgIsPublicToken").checked = Boolean(book.isPublicToken);
  document.getElementById("cfgPublicToken").value = book.publicToken || generatePublicBookToken("JEC");
  document.getElementById("cfgTokenInfo").value =
    book.tokenInfo || "Hubungi Admin Jagat Education Center untuk mendapatkan token akses buku ini.";

  const cfg = await loadDecryptedBookConfig(book);
  applyConfigObjectToEngineForm(cfg);
}

function readEngineFormConfig() {
  const cfg = { ...DEFAULT_BOOK_CONFIG };
  document.querySelectorAll("[data-cfg]").forEach((el) => {
    cfg[el.dataset.cfg] = el.checked;
  });

  const selectedCore = [...document.querySelectorAll('input[name="coreMenuChoice"]:checked')]
    .map((c) => c.value)
    .slice(0, 6);
  cfg.coreMenuOrder = selectedCore.length > 0 ? selectedCore : DEFAULT_BOOK_CONFIG.coreMenuOrder;

  cfg.autoFlipInterval = Number(document.getElementById("cfgAutoFlipSec").value) || 5;
  cfg.menuPosition = document.getElementById("cfgMenuPos").value;
  cfg.bgType = document.getElementById("cfgBgType").value;
  cfg.bgValue = document.getElementById("cfgBgValue").value.trim() || "#0f172a";
  cfg.toolbarBg = document.getElementById("cfgToolbarBg").value;
  cfg.accentColor = document.getElementById("cfgAccent").value;
  cfg.textColor = document.getElementById("cfgTextColor").value;
  cfg.brandTitle = document.getElementById("cfgBrandTitle").value.trim();
  cfg.logoUrl = document.getElementById("cfgLogoUrl").value.trim() || "assets/l/l.svg";

  // Pola Logo Repeat
  cfg.bgLogoRepeat = document.getElementById("cfgBgLogoRepeat").checked;
  cfg.bgLogoUrl = document.getElementById("cfgBgLogoUrl").value.trim() || "assets/l/l.svg";
  cfg.bgLogoSize = Number(document.getElementById("cfgBgLogoSize").value) || 110;
  cfg.bgLogoOpacity = Number(document.getElementById("cfgBgLogoOpacity").value) || 0.08;

  // About Book
  cfg.aboutBook = {
    author: document.getElementById("cfgAboutAuthor").value.trim(),
    publisher: document.getElementById("cfgAboutPublisher").value.trim(),
    releaseYear: document.getElementById("cfgAboutYear").value.trim(),
    summary: document.getElementById("cfgAboutSummary").value.trim(),
    notes: document.getElementById("cfgAboutNotes").value.trim()
  };

  // Metadata Indeks Pencarian
  cfg.pageIndex = currentPageIndexList;
  return cfg;
}

function openLiveThemePreviewModal() {
  const cfg = readEngineFormConfig();
  const titleText = document.getElementById("cfgTitle").value.trim() || "Judul Buku";
  const brandText = cfg.brandTitle || titleText;

  const bgCss =
    cfg.bgType === "image" && cfg.bgValue
      ? `background-image:url('${cfg.bgValue}');background-size:cover;background-position:center;`
      : `background-color:${cfg.bgValue || "#0f172a"};`;

  const patternCss =
    cfg.bgLogoRepeat && cfg.bgLogoUrl
      ? `display:block;background-image:url('${cfg.bgLogoUrl}');background-size:${cfg.bgLogoSize}px;opacity:${cfg.bgLogoOpacity};`
      : `display:none;`;

  const coreIconsMap = {
    thumb: "grid",
    toc: "toc",
    search: "search",
    bookmark: "bookmark",
    zoom: "zoomIn",
    sound: "soundOn",
    about: "info",
    autoFlip: "autoPlay",
    fullscreen: "fullscreen",
    share: "share",
    print: "print"
  };

  const iconsHtml = (cfg.coreMenuOrder || [])
    .slice(0, 6)
    .map((key) => `<div class="theme-sim-ico">${iconSvg(coreIconsMap[key] || "book", 14)}</div>`)
    .join("");

  document.getElementById("themePreviewCanvas").innerHTML = `
    <div class="theme-sim-frame" style="${bgCss}color:${cfg.textColor};">
      <div class="theme-sim-pattern" style="${patternCss}"></div>

      <!-- Header Simulasi -->
      <div class="theme-sim-header" style="background:${cfg.toolbarBg};">
        <div class="theme-sim-ico">${iconSvg("back", 14)}</div>
        <img src="${cfg.logoUrl}" alt="Logo" style="width:20px;height:20px;border-radius:4px;object-fit:contain;" onerror="this.style.display='none'">
        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${brandText}</span>
      </div>

      <!-- Stage Simulasi Buku -->
      <div class="theme-sim-stage">
        <div class="theme-sim-book ${cfg.hardCover ? "hardcover" : ""} ${cfg.showPageThickness ? "thickness" : ""}">
          <span style="font-size:10px;font-weight:800;color:${cfg.accentColor};margin-bottom:6px;">PREVIEW SAMPUL</span>
          <strong style="font-size:13px;line-height:1.3;">${titleText}</strong>
          <small style="font-size:10px;color:#64748b;margin-top:6px;">${cfg.aboutBook.author || "JEC"}</small>
        </div>
      </div>

      <!-- Footer Simulasi Toolbar + Progress Bawah Tengah -->
      <div class="theme-sim-footer">
        <div class="theme-sim-toolbar" style="background:${cfg.toolbarBg};">
          ${iconsHtml}
          <div class="theme-sim-ico" style="background:${cfg.accentColor};">${iconSvg("dotsVertical", 14)}</div>
        </div>
        <div class="theme-sim-pill">1 / 12</div>
      </div>
    </div>
  `;

  document.getElementById("themePreviewModal").classList.add("active");
}

async function loadPresetsDropdown() {
  const presets = await fetchPresets();
  const sel = document.getElementById("presetSelect");
  sel.innerHTML =
    `<option value="">-- Pilih Preset --</option>` +
    Object.entries(presets)
      .map(([k, v]) => `<option value="${k}">${v.name}</option>`)
      .join("");
  sel.dataset.json = JSON.stringify(presets);
}

function bindEngineAndPreviewModalEvents() {
  document.getElementById("cfgBookSelect").onchange = (e) => {
    const book = booksCache.find((b) => b.id === e.target.value);
    populateEngineForm(book);
  };

  document.getElementById("genCfgPubTokenBtn").onclick = () => {
    document.getElementById("cfgPublicToken").value = generatePublicBookToken("JEC");
  };

  document.getElementById("openThemeModalBtn").onclick = openLiveThemePreviewModal;
  document.getElementById("closeThemePreviewBtn").onclick = () => {
    document.getElementById("themePreviewModal").classList.remove("active");
  };

  document.getElementById("previewFromEngineBtn").onclick = () => {
    const bookId = document.getElementById("cfgBookSelect").value;
    if (bookId) window.open(`r.html?book=${encodeURIComponent(bookId)}&preview=admin`, "_blank");
  };

  document.getElementById("addPageIndexBtn").onclick = () => {
    const pg = Number(document.getElementById("idxPageNum").value) || 1;
    const title = document.getElementById("idxPageTitle").value.trim();
    const keywords = document.getElementById("idxPageKeywords").value.trim();
    if (!title) {
      showToast("Judul topik/bab halaman wajib diisi.", "error");
      return;
    }
    currentPageIndexList.push({ page: pg, title, keywords });
    document.getElementById("idxPageTitle").value = "";
    document.getElementById("idxPageKeywords").value = "";
    renderPageIndexList();
    showToast(`Indeks pencarian Hal. ${pg} ditambahkan`, "success");
  };

  document.getElementById("saveEngineCfgBtn").onclick = async () => {
    const bookId = document.getElementById("cfgBookSelect").value;
    const book = booksCache.find((b) => b.id === bookId);
    if (!book) return;
    try {
      await updateBookSettings(
        bookId,
        {
          title: document.getElementById("cfgTitle").value.trim(),
          subtitle: document.getElementById("cfgSubtitle").value.trim(),
          category: document.getElementById("cfgCategory").value.trim(),
          isPublicToken: document.getElementById("cfgIsPublicToken").checked,
          publicToken: document.getElementById("cfgPublicToken").value.trim().toUpperCase(),
          tokenInfo: document.getElementById("cfgTokenInfo").value.trim()
        },
        readEngineFormConfig(),
        book.secretKey
      );
      showToast("Pengaturan mesin, tema & metadata buku tersimpan!", "success");
      await refreshAllData();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("saveAsPresetBtn").onclick = async () => {
    const name =
      document.getElementById("cfgBrandTitle").value.trim() || `Preset_${Date.now().toString(36)}`;
    await savePreset(name, readEngineFormConfig());
    showToast(`Preset "${name}" disimpan`, "success");
    await loadPresetsDropdown();
  };

  document.getElementById("applyPresetBtn").onclick = () => {
    const sel = document.getElementById("presetSelect");
    if (!sel.value) return;
    const presets = JSON.parse(sel.dataset.json || "{}");
    const cfg = presets[sel.value]?.config;
    if (!cfg) return;
    applyConfigObjectToEngineForm({ ...DEFAULT_BOOK_CONFIG, ...cfg });
    showToast("Preset diterapkan. Klik Simpan Pengaturan.", "info");
  };
}

// ==========================================================================
// 6. EMBED INTERAKTIF
// ==========================================================================
async function loadEmbedsForSelectedBook() {
  const bookId = document.getElementById("embBookSelect").value;
  const book = booksCache.find((b) => b.id === bookId);
  const box = document.getElementById("embedListContainer");
  if (!book) {
    box.innerHTML = "";
    return;
  }

  currentEmbeds = await loadBookEmbeds(bookId, book.secretKey);
  if (currentEmbeds.length === 0) {
    box.innerHTML = `<p style="color:var(--muted);font-size:13px;">Belum ada elemen interaktif di buku ini.</p>`;
    return;
  }

  box.innerHTML = currentEmbeds
    .map(
      (item, idx) => `
    <div class="item-row">
      <div>
        <span class="badge">Hal ${item.page}</span> <strong>${item.label || item.type}</strong>
        <div style="font-size:12px;color:var(--muted);">Tipe: ${item.type} (${item.displayMode}) • X:${item.x}%, Y:${item.y}%, W:${item.w}%, H:${item.h}%</div>
      </div>
      <button class="btn btn-sm btn-danger" data-del-emb="${idx}">Hapus</button>
    </div>
  `
    )
    .join("");

  box.querySelectorAll("[data-del-emb]").forEach((btn) => {
    btn.onclick = async () => {
      currentEmbeds.splice(Number(btn.dataset.delEmb), 1);
      await saveBookEmbeds(bookId, currentEmbeds, book.secretKey);
      showToast("Elemen dihapus", "success");
      loadEmbedsForSelectedBook();
    };
  });
}

function bindEmbedEvents() {
  document.getElementById("embBookSelect").onchange = loadEmbedsForSelectedBook;

  document.getElementById("uploadEmbMediaBtn").onclick = async () => {
    const book = booksCache.find((b) => b.id === document.getElementById("embBookSelect").value);
    const file = document.getElementById("embMediaFile").files[0];
    if (!book || !file || !ghConfig?.token) {
      showToast("Pilih buku, file media, dan pastikan GitHub API sudah diatur.", "error");
      return;
    }
    try {
      const gh = new GitHubPublisher(ghConfig);
      const path = await gh.uploadEncryptedMediaAsset(file, book.folderCode, book.secretKey);
      document.getElementById("embPayload").value = path;
      showToast(`Media terenkripsi diunggah: ${path}`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  document.getElementById("addEmbedBtn").onclick = async () => {
    const bookId = document.getElementById("embBookSelect").value;
    const book = booksCache.find((b) => b.id === bookId);
    const payload = document.getElementById("embPayload").value.trim();
    if (!book || !payload) {
      showToast("Pilih buku dan isi konten elemen terlebih dahulu.", "error");
      return;
    }

    currentEmbeds.push({
      id: `emb_${Date.now().toString(36)}`,
      page: Number(document.getElementById("embPage").value) || 1,
      type: document.getElementById("embType").value,
      displayMode: document.getElementById("embDisplayMode").value,
      label: document.getElementById("embLabel").value.trim(),
      x: Number(document.getElementById("embX").value) || 10,
      y: Number(document.getElementById("embY").value) || 10,
      w: Number(document.getElementById("embW").value) || 25,
      h: Number(document.getElementById("embH").value) || 10,
      payload
    });

    await saveBookEmbeds(bookId, currentEmbeds, book.secretKey);
    document.getElementById("embPayload").value = "";
    document.getElementById("embLabel").value = "";
    showToast("Elemen interaktif terenkripsi disimpan!", "success");
    loadEmbedsForSelectedBook();
  };
}

// ==========================================================================
// 7. AKTIVITAS SISWA & SETTINGS GITHUB API
// ==========================================================================
function renderActivityUI() {
  const progBox = document.getElementById("studentProgressSummary");
  progBox.innerHTML =
    studentsCache
      .map((st) => {
        const progEntries = Object.entries(st.progress || {});
        const summaryText =
          progEntries.length > 0
            ? progEntries
                .map(([bId, pg]) => {
                  const bk = booksCache.find((x) => x.id === bId);
                  return `${bk ? bk.title : bId}: <strong>Hal ${pg}/${bk?.totalPages || "?"}</strong>`;
                })
                .join(" • ")
            : "Belum mulai membaca";
        return `
      <div class="item-row">
        <div>
          <strong>${st.id}</strong> — ${st.name} <span class="badge purple">Kelas ${st.batchCode}</span>
          <div style="font-size:12px;color:var(--muted);margin-top:4px;">${summaryText}</div>
        </div>
      </div>
    `;
      })
      .join("") || `<p style="color:var(--muted);font-size:13px;">Belum ada data progres.</p>`;

  const logBox = document.getElementById("activityLogsContainer");
  logBox.innerHTML =
    activitiesCache
      .map((log) => {
        const timeStr = log.createdAt?.toDate
          ? log.createdAt.toDate().toLocaleString("id-ID", {
              dateStyle: "short",
              timeStyle: "short"
            })
          : "Baru saja";
        const detail = log.bookTitle
          ? `• <strong>${log.bookTitle}</strong> (Hal. ${log.page || 1})`
          : "";
        return `
      <div class="item-row">
        <div>
          <span class="badge">${log.studentId}</span> <strong>${log.studentName || "Siswa"}</strong>
          <div style="font-size:12px;color:#334155;margin-top:4px;">${log.action} ${detail}</div>
        </div>
        <small style="color:var(--muted);font-size:11px;">${timeStr}</small>
      </div>
    `;
      })
      .join("") || `<p style="color:var(--muted);font-size:13px;">Belum ada catatan aktivitas siswa.</p>`;
}

function bindActivityAndSettingsEvents() {
  document.getElementById("saveGhCfgBtn").onclick = async () => {
    const payload = {
      owner: document.getElementById("ghOwner").value.trim(),
      repo: document.getElementById("ghRepo").value.trim(),
      branch: document.getElementById("ghBranch").value.trim() || "main",
      token: document.getElementById("ghToken").value.trim()
    };
    if (!payload.owner || !payload.repo || !payload.token) {
      showToast("Owner, Repo, dan Token wajib diisi.", "error");
      return;
    }
    await setDoc(doc(db, "admin_secrets", "github"), payload);
    ghConfig = payload;
    showToast("Konfigurasi GitHub API tersimpan aman!", "success");
  };
}

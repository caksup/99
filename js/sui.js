import { db, doc, getDoc } from "./fc.js";
import { JecCrypto } from "./jecc.js";
import { showToast } from "./ui-fb.js";
import { iconSvg } from "./i.js";

const GITHUB_RAW_BASE = "https://raw.githubusercontent.com/caksup/jbook/main";
const SESSION_KEY = "jec_student_session";

let studentSession = null;
let studentData = null;
let batchData = null;
let allowedBooks = [];
let currentViewMode = "grid";

function getActiveStudentSession() {
  try {
    const rawLocal = localStorage.getItem(SESSION_KEY);
    if (rawLocal) {
      const parsed = JSON.parse(rawLocal);
      if (parsed?.id && (!parsed.expiresAt || Date.now() <= parsed.expiresAt)) {
        const clean = { id: parsed.id, name: parsed.name, batchCode: parsed.batchCode };
        sessionStorage.setItem("jec_student", JSON.stringify(clean));
        return clean;
      }
      localStorage.removeItem(SESSION_KEY);
    }
    const rawSess = sessionStorage.getItem("jec_student");
    return rawSess ? JSON.parse(rawSess) : null;
  } catch {
    return null;
  }
}

function clearAllStudentSessions() {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem("jec_student");
}

function formatIndoDate(ts) {
  if (!ts) return "Baru ditambahkan";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "Baru ditambahkan";
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function openBookInFullscreen(book) {
  if (document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
  window.location.href = `r.html?book=${encodeURIComponent(book.id)}`;
}

async function loadBookCoverThumb(book, imgEl) {
  try {
    const relPath = `f/${book.folderCode}/1.jec`;
    let encBuf = null;
    for (const url of [relPath, `${GITHUB_RAW_BASE}/${relPath}`]) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          encBuf = await res.arrayBuffer();
          break;
        }
      } catch {
        // lanjut kandidat berikutnya
      }
    }
    if (!encBuf || !book.secretKey) return;

    let bytes;
    if (typeof JecCrypto.decryptJecToBytes === "function") {
      bytes = await JecCrypto.decryptJecToBytes(encBuf, book.secretKey);
    } else if (typeof JecCrypto.decryptBytes === "function") {
      bytes = await JecCrypto.decryptBytes(encBuf, book.secretKey);
    }
    if (!bytes) return;

    const blob = new Blob([bytes], { type: "image/webp" });
    const url = URL.createObjectURL(blob);
    imgEl.onload = () => URL.revokeObjectURL(url);
    imgEl.src = url;
    imgEl.classList.remove("hidden");
  } catch {
    // Biarkan ikon fallback tetap tampil
  }
}

export function switchStudentTab(tabId) {
  document.querySelectorAll(".snav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });
  document.querySelectorAll(".stu-tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== tabId);
  });
}

export async function initStudentPortal() {
  studentSession = getActiveStudentSession();
  if (!studentSession) {
    window.location.href = "index.html";
    return;
  }

  document.getElementById("stuLogoutBtn").innerHTML = iconSvg("back", 18);
  document.getElementById("navIcoDash").innerHTML = iconSvg("dashboard", 16);
  document.getElementById("navIcoAct").innerHTML = iconSvg("activity", 16);
  document.getElementById("navIcoProf").innerHTML = iconSvg("user", 16);

  document.getElementById("btnViewGrid").innerHTML = iconSvg("grid", 16);
  document.getElementById("btnViewList").innerHTML = iconSvg("list", 16);

  document.querySelectorAll(".snav-btn").forEach((btn) => {
    btn.onclick = () => switchStudentTab(btn.dataset.tab);
  });

  document.getElementById("stuLogoutBtn").onclick = () => {
    clearAllStudentSessions();
    window.location.href = "index.html";
  };

  document.getElementById("btnViewGrid").onclick = () => {
    currentViewMode = "grid";
    document.getElementById("btnViewGrid").classList.add("active");
    document.getElementById("btnViewList").classList.remove("active");
    renderBooksCollection();
  };

  document.getElementById("btnViewList").onclick = () => {
    currentViewMode = "list";
    document.getElementById("btnViewList").classList.add("active");
    document.getElementById("btnViewGrid").classList.remove("active");
    renderBooksCollection();
  };

  try {
    const [stuSnap, batchSnap] = await Promise.all([
      getDoc(doc(db, "students", studentSession.id)),
      getDoc(doc(db, "batches", studentSession.batchCode))
    ]);

    if (!stuSnap.exists() || stuSnap.data().active === false) {
      clearAllStudentSessions();
      window.location.href = "index.html";
      return;
    }

    studentData = { id: stuSnap.id, ...stuSnap.data() };
    batchData = batchSnap.exists()
      ? { id: batchSnap.id, ...batchSnap.data() }
      : { id: studentData.batchCode, name: `Kelas ${studentData.batchCode}`, bookIds: [] };

    document.getElementById("headerStuName").textContent = studentData.name;
    document.getElementById("headerStuBatch").textContent = `ID: ${studentData.id} • ${batchData.name}`;

    const bookIdSet = new Set([
      ...(batchData.bookIds || []),
      ...(studentData.extraBooks || [])
    ]);

    const bookDocs = await Promise.all(
      [...bookIdSet].map((bId) => getDoc(doc(db, "books", bId)))
    );

    allowedBooks = [];
    bookDocs.forEach((snap) => {
      if (snap.exists() && snap.data().published !== false) {
        allowedBooks.push({ id: snap.id, ...snap.data() });
      }
    });

    allowedBooks.sort((a, b) => {
      const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return tB - tA;
    });

    renderMiniDashboardStats();
    renderBooksCollection();
    renderActivityHistory();
    renderStudentProfile();
  } catch (err) {
    showToast(`Gagal memuat data siswa: ${err.message}`, "error");
  }
}

function renderMiniDashboardStats() {
  const progressMap = studentData.progress || {};
  const startedCount = allowedBooks.filter((b) => Number(progressMap[b.id]) > 0).length;
  const totalReadPages = allowedBooks.reduce((sum, b) => sum + (Number(progressMap[b.id]) || 0), 0);

  document.getElementById("stuMiniStats").innerHTML = `
    <div class="mini-stat-card">
      <div class="mini-stat-ico" style="background:#eff6ff;color:#2563eb;">${iconSvg("library", 18)}</div>
      <div>
        <div class="mini-stat-val">${allowedBooks.length}</div>
        <div class="mini-stat-lbl">Materi Buku</div>
      </div>
    </div>
    <div class="mini-stat-card">
      <div class="mini-stat-ico" style="background:#ecfdf5;color:#10b981;">${iconSvg("checkCircle", 18)}</div>
      <div>
        <div class="mini-stat-val">${startedCount}</div>
        <div class="mini-stat-lbl">Sudah Dibaca</div>
      </div>
    </div>
    <div class="mini-stat-card">
      <div class="mini-stat-ico" style="background:#fffbeb;color:#f59e0b;">${iconSvg("bookmark", 18)}</div>
      <div>
        <div class="mini-stat-val">${totalReadPages}</div>
        <div class="mini-stat-lbl">Halaman Dibaca</div>
      </div>
    </div>
  `;
}

function renderBooksCollection() {
  const container = document.getElementById("stuBooksContainer");
  container.className = `books-collection view-${currentViewMode}`;

  if (allowedBooks.length === 0) {
    container.innerHTML = `<p style="grid-column:1/-1;text-align:center;color:var(--muted);font-size:13px;padding:24px;">Belum ada buku materi yang diberikan untuk kelas Anda.</p>`;
    return;
  }

  const progressMap = studentData.progress || {};

  container.innerHTML = allowedBooks.map((bk) => {
    const curPage = Number(progressMap[bk.id]) || 1;
    const totalPage = Number(bk.totalPages) || 1;
    const descText = bk.subtitle || bk.category || "Materi Pembelajaran";
    const dateText = formatIndoDate(bk.createdAt);

    return `
      <article class="book-card">
        <div class="book-cover-box">
          ${iconSvg("book", 30)}
          <img id="cov_${bk.id}" class="hidden" alt="${bk.title}">
        </div>
        <div class="book-body">
          <div class="book-meta-row title-row">
            ${iconSvg("bookClosed", 14)}
            <span class="book-meta-text">${bk.title}</span>
          </div>
          <div class="book-meta-row">
            ${iconSvg("fileText", 13)}
            <span class="book-meta-text">${descText}</span>
          </div>
          <div class="book-meta-row">
            ${iconSvg("layers", 13)}
            <span>Progress ${curPage}/${totalPage} Page</span>
          </div>
          <div class="book-meta-row">
            ${iconSvg("calendar", 13)}
            <span>${dateText}</span>
          </div>
          <button type="button" class="btn-read-book" data-open-book="${bk.id}">
            ${iconSvg("play", 13)}
            <span>Baca</span>
          </button>
        </div>
      </article>
    `;
  }).join("");

  allowedBooks.forEach((bk) => {
    const imgEl = document.getElementById(`cov_${bk.id}`);
    if (imgEl) loadBookCoverThumb(bk, imgEl);
  });

  container.querySelectorAll("[data-open-book]").forEach((btn) => {
    btn.onclick = () => {
      const target = allowedBooks.find((x) => x.id === btn.dataset.openBook);
      if (target) openBookInFullscreen(target);
    };
  });
}

function renderActivityHistory() {
  const box = document.getElementById("stuHistoryContainer");
  const progressMap = studentData.progress || {};
  const readBooks = allowedBooks.filter((b) => Number(progressMap[b.id]) > 0);

  if (readBooks.length === 0) {
    box.innerHTML = `<p style="text-align:center;color:var(--muted);font-size:13px;padding:24px;">Anda belum memiliki riwayat membaca buku. Silakan pilih buku di menu Dashboard.</p>`;
    return;
  }

  box.innerHTML = readBooks.map((bk) => {
    const cur = Number(progressMap[bk.id]) || 1;
    const total = Number(bk.totalPages) || 1;
    const pct = Math.min(100, Math.round((cur / total) * 100));

    return `
      <div class="history-card">
        <div style="flex:1;min-width:0;">
          <strong style="font-size:14px;display:block;margin-bottom:3px;">${bk.title}</strong>
          <div style="font-size:12px;color:var(--muted);">Progress: <strong>${cur} / ${total} Halaman</strong> (${pct}%)</div>
          <div class="prog-bar-track">
            <div class="prog-bar-fill" style="width:${pct}%;"></div>
          </div>
        </div>
        <button type="button" class="btn-read-book" style="width:auto;padding:9px 14px;" data-resume-book="${bk.id}">
          ${iconSvg("play", 13)}
          <span>Lanjut</span>
        </button>
      </div>
    `;
  }).join("");

  box.querySelectorAll("[data-resume-book]").forEach((btn) => {
    btn.onclick = () => {
      const target = allowedBooks.find((x) => x.id === btn.dataset.resumeBook);
      if (target) openBookInFullscreen(target);
    };
  });
}

function renderStudentProfile() {
  const box = document.getElementById("stuProfileContainer");
  const extraCount = (studentData.extraBooks || []).length;

  box.innerHTML = `
    <div class="profile-card">
      <div class="profile-header">
        <div class="profile-avatar">${iconSvg("user", 28)}</div>
        <div>
          <h3 style="font-size:17px;font-weight:800;">${studentData.name}</h3>
          <span style="font-size:12.5px;color:var(--muted);">${batchData.name}</span>
        </div>
      </div>

      <div class="profile-row">
        <span class="profile-lbl">${iconSvg("key", 15)} ID Siswa</span>
        <span class="profile-val">${studentData.id}</span>
      </div>
      <div class="profile-row">
        <span class="profile-lbl">${iconSvg("users", 15)} Kode Kelas / Batch</span>
        <span class="profile-val">${batchData.id} (${batchData.name})</span>
      </div>
      <div class="profile-row">
        <span class="profile-lbl">${iconSvg("lock", 15)} PIN Akses</span>
        <span class="profile-val">
          <span id="profPinMask">••••</span>
          <button type="button" id="togglePinBtn" class="icon-btn" style="width:28px;height:28px;margin-left:6px;vertical-align:middle;">
            ${iconSvg("eye", 14)}
          </button>
        </span>
      </div>
      <div class="profile-row">
        <span class="profile-lbl">${iconSvg("library", 15)} Total Buku Materi</span>
        <span class="profile-val">${allowedBooks.length} Buku (${extraCount} Bonus)</span>
      </div>
      <div class="profile-row">
        <span class="profile-lbl">${iconSvg("checkCircle", 15)} Status Akun</span>
        <span class="profile-val" style="color:var(--success);">Aktif</span>
      </div>

      <button type="button" id="profLogoutBtn" class="btn-read-book" style="background:#ef4444;margin-top:18px;padding:11px;">
        ${iconSvg("back", 16)}
        <span>Keluar dari Akun Siswa</span>
      </button>
    </div>
  `;

  let pinVisible = false;
  document.getElementById("togglePinBtn").onclick = () => {
    pinVisible = !pinVisible;
    document.getElementById("profPinMask").textContent = pinVisible ? studentData.pin : "••••";
  };

  document.getElementById("profLogoutBtn").onclick = () => {
    clearAllStudentSessions();
    window.location.href = "index.html";
  };
}

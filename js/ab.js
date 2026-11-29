import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from "./fc.js";
import { JecCrypto } from "./jecc.js";

export const DEFAULT_BOOK_CONFIG = {
  showThumbnail: true,
  showToc: true,
  showSearch: true,
  showBookmark: true,
  showAboutBook: true,
  showZoom: true,
  showSideNavArrows: true,
  showFullscreen: true,
  showSoundBtn: true,
  showAutoFlipBtn: true,
  showPageNumber: true,
  showShare: false,
  showDownload: false,
  showPrint: false,

  coreMenuOrder: ["thumb", "toc", "search", "bookmark", "zoom", "sound"],

  hardCover: true,
  showPageThickness: true,
  flipSound: true,
  rtlMode: false,
  singlePageMobile: true,
  doublePageDesktop: true,
  autoFullscreen: false,
  autoFlipOnStart: false,
  autoFlipInterval: 5,
  rememberLastPage: true,
  disableRightClick: true,

  menuPosition: "floating",
  bgType: "color",
  bgValue: "#0f172a",
  toolbarBg: "#1e293b",
  accentColor: "#2563eb",
  textColor: "#f8fafc",
  brandTitle: "",
  logoUrl: "assets/l/l.svg",

  bgLogoRepeat: true,
  bgLogoUrl: "assets/l/l.svg",
  bgLogoSize: 110,
  bgLogoOpacity: 0.08,

  aboutBook: {
    author: "Tim Akademik JEC",
    publisher: "Jagat Education Center",
    releaseYear: "2026",
    summary: "",
    notes: ""
  },

  pageIndex: []
};

export function generatePublicBookToken(prefix = "JEC") {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}-${code}`;
}

export async function fetchAllBooks() {
  const snap = await getDocs(collection(db, "books"));
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  list.sort((a, b) => {
    const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tB - tA;
  });
  return list;
}

export async function fetchPublicTokenBooks() {
  const all = await fetchAllBooks();
  return all.filter((b) => b.isPublicToken === true && b.published !== false);
}

export async function saveNewBookRecord({
  folderCode,
  title,
  subtitle = "",
  category = "Umum",
  totalPages = 1,
  secretKey,
  isPublicToken = false,
  publicToken = "",
  tokenInfo = ""
}) {
  const encryptedConfig = await JecCrypto.encryptJsonToBase64(DEFAULT_BOOK_CONFIG, secretKey);
  const bookId = `bk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  await setDoc(doc(db, "books", bookId), {
    folderCode: String(folderCode).trim(),
    title: String(title).trim(),
    subtitle: String(subtitle).trim(),
    category: String(category).trim() || "Umum",
    totalPages: Number(totalPages) || 1,
    secretKey,
    encryptedConfig,
    isPublicToken: Boolean(isPublicToken),
    publicToken: String(publicToken || "").trim().toUpperCase(),
    tokenInfo: String(tokenInfo || "").trim(),
    published: true,
    createdAt: serverTimestamp()
  });

  return bookId;
}

export async function loadDecryptedBookConfig(book) {
  if (!book?.encryptedConfig || !book?.secretKey) {
    return { ...DEFAULT_BOOK_CONFIG };
  }
  try {
    const parsed = await JecCrypto.decryptBase64ToJson(book.encryptedConfig, book.secretKey);
    return {
      ...DEFAULT_BOOK_CONFIG,
      ...parsed,
      aboutBook: {
        ...DEFAULT_BOOK_CONFIG.aboutBook,
        ...(parsed.aboutBook || {})
      },
      pageIndex: Array.isArray(parsed.pageIndex) ? parsed.pageIndex : []
    };
  } catch {
    return { ...DEFAULT_BOOK_CONFIG };
  }
}

export async function updateBookSettings(bookId, metaFields, rawConfigObj, secretKey) {
  const encryptedConfig = await JecCrypto.encryptJsonToBase64(rawConfigObj, secretKey);
  await updateDoc(doc(db, "books", bookId), {
    ...metaFields,
    encryptedConfig,
    updatedAt: serverTimestamp()
  });
}

export async function deleteBookRecord(bookId) {
  await deleteDoc(doc(db, "books", bookId));
}

export async function fetchPresets() {
  const snap = await getDoc(doc(db, "admin_secrets", "presets"));
  return snap.exists() ? snap.data().items || {} : {};
}

export async function savePreset(name, configObj) {
  const key = `preset_${Date.now().toString(36)}`;
  const existing = await fetchPresets();
  existing[key] = { name, config: configObj };
  await setDoc(doc(db, "admin_secrets", "presets"), { items: existing });
}

export async function loadBookEmbeds(bookId, secretKey) {
  const snap = await getDoc(doc(db, "book_embeds", bookId));
  if (!snap.exists() || !snap.data().encryptedItems || !secretKey) return [];
  try {
    const list = await JecCrypto.decryptBase64ToJson(snap.data().encryptedItems, secretKey);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function saveBookEmbeds(bookId, embedsArray, secretKey) {
  const encryptedItems = await JecCrypto.encryptJsonToBase64(embedsArray, secretKey);
  await setDoc(doc(db, "book_embeds", bookId), {
    encryptedItems,
    updatedAt: serverTimestamp()
  });
}

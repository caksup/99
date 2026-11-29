import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCbO7JE4Fq-sJNq_48oITEeP60RZgOW8CA",
  authDomain: "jec-cc.firebaseapp.com",
  projectId: "jec-cc",
  storageBucket: "jec-cc.firebasestorage.app",
  messagingSenderId: "353791484201",
  appId: "1:353791484201:web:75e111add2e16843a11738"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// --- AUTH ADMIN ---
export async function loginAdmin(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

export async function logoutAdmin() {
  await signOut(auth);
}

export function observeAdminAuth(callback) {
  return onAuthStateChanged(auth, (user) => callback(user));
}

// --- PARSER ID SISWA (Format: YYBBNN, misal 260101) ---
export function parseStudentId(rawId) {
  const cleanId = String(rawId || "").trim();
  if (!/^\d{6}$/.test(cleanId)) {
    throw new Error("Format ID harus 6 digit angka (contoh: 260101).");
  }
  return {
    id: cleanId,
    year: cleanId.substring(0, 2),
    batchNum: cleanId.substring(2, 4),
    batchCode: cleanId.substring(0, 4),
    seqNum: cleanId.substring(4, 6)
  };
}

// --- LOG AKTIVITAS SISWA ---
export async function logStudentActivity({ studentId, studentName, batchCode, action, bookId = "", bookTitle = "", page = 1 }) {
  try {
    await addDoc(collection(db, "activity_logs"), {
      studentId,
      studentName,
      batchCode,
      action,
      bookId,
      bookTitle,
      page,
      createdAt: serverTimestamp()
    });
  } catch {
    // Abaikan jika gagal agar tidak mengganggu pengalaman baca siswa
  }
}

export async function fetchRecentActivities(maxRows = 50) {
  const q = query(collection(db, "activity_logs"), orderBy("createdAt", "desc"), limit(maxRows));
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
  return items;
}

// --- LOGIN & RESOLUSI BUKU SISWA ---
export async function verifyStudentLogin(studentId, pin) {
  const parsed = parseStudentId(studentId);
  const cleanPin = String(pin || "").trim();

  if (!cleanPin) throw new Error("PIN wajib diisi.");

  const studentSnap = await getDoc(doc(db, "students", parsed.id));
  if (!studentSnap.exists()) throw new Error("ID Siswa tidak terdaftar.");

  const studentData = studentSnap.data();
  if (studentData.active === false) throw new Error("Akun Anda sedang dinonaktifkan.");
  if (String(studentData.pin) !== cleanPin) throw new Error("PIN yang Anda masukkan salah.");

  const batchCode = studentData.batchCode || parsed.batchCode;
  let batchName = `Kelas ${batchCode}`;
  let batchBooks = [];

  const batchSnap = await getDoc(doc(db, "batches", batchCode));
  if (batchSnap.exists()) {
    const batchData = batchSnap.data();
    batchName = batchData.name || batchName;
    batchBooks = Array.isArray(batchData.bookIds) ? batchData.bookIds : [];
  }

  const extraBooks = Array.isArray(studentData.extraBooks) ? studentData.extraBooks : [];
  const assignedBooks = [...new Set([...batchBooks, ...extraBooks])];
  const studentName = studentData.name || `Siswa ${parsed.seqNum}`;

  // Catat log login siswa
  logStudentActivity({
    studentId: parsed.id,
    studentName,
    batchCode,
    action: "Login Portal Siswa"
  });

  return {
    id: parsed.id,
    name: studentName,
    batchCode,
    batchName,
    assignedBooks,
    progress: studentData.progress || {}
  };
}

export {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  serverTimestamp
};

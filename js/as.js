import {
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  parseStudentId,
  serverTimestamp
} from "./fc.js";

export async function fetchAllBatches() {
  const snap = await getDocs(collection(db, "batches"));
  const list = [];
  snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
  return list.sort((a, b) => a.id.localeCompare(b.id));
}

export async function saveBatch(batchCode, name, bookIds = []) {
  const cleanCode = String(batchCode || "").trim();
  if (!/^\d{4}$/.test(cleanCode)) {
    throw new Error("Kode Batch/Kelas harus 4 digit angka (contoh: 2601).");
  }
  await setDoc(doc(db, "batches", cleanCode), {
    name: name.trim() || `Kelas ${cleanCode}`,
    bookIds: [...new Set(bookIds)],
    updatedAt: serverTimestamp()
  }, { merge: true });
}

export async function deleteBatch(batchCode) {
  await deleteDoc(doc(db, "batches", batchCode));
}

export async function fetchAllStudents() {
  const snap = await getDocs(collection(db, "students"));
  const list = [];
  snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
  return list.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Menghasilkan ID siswa berikutnya pada batch tertentu (misal 2601 -> 260101, 260102...)
 */
export function getNextStudentIdForBatch(batchCode, existingStudents) {
  const prefix = String(batchCode).trim();
  const inBatch = existingStudents
    .map((s) => s.id)
    .filter((id) => id.startsWith(prefix) && id.length === 6)
    .map((id) => parseInt(id.slice(4), 10))
    .filter((n) => !isNaN(n));

  const nextSeq = inBatch.length > 0 ? Math.max(...inBatch) + 1 : 1;
  return `${prefix}${String(nextSeq).padStart(2, "0")}`;
}

export function generatePin(digits = 4) {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits) - 1;
  return String(Math.floor(min + Math.random() * (max - min + 1)));
}

export async function saveStudent({ id, name, pin, active = true, extraBooks = [] }) {
  const parsed = parseStudentId(id);
  const cleanPin = String(pin || "").trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error("PIN siswa harus 4 hingga 6 digit angka.");
  }

  // Pastikan dokumen batch induknya tersedia
  const batchRef = doc(db, "batches", parsed.batchCode);
  const batchSnap = await getDoc(batchRef);
  if (!batchSnap.exists()) {
    await setDoc(batchRef, {
      name: `Kelas ${parsed.batchCode}`,
      bookIds: [],
      updatedAt: serverTimestamp()
    });
  }

  await setDoc(doc(db, "students", parsed.id), {
    name: name.trim(),
    pin: cleanPin,
    batchCode: parsed.batchCode,
    active: Boolean(active),
    extraBooks: [...new Set(extraBooks)],
    updatedAt: serverTimestamp()
  }, { merge: true });
}

export async function toggleStudentStatus(studentId, currentActive) {
  await updateDoc(doc(db, "students", studentId), {
    active: !currentActive,
    updatedAt: serverTimestamp()
  });
}

export async function deleteStudent(studentId) {
  await deleteDoc(doc(db, "students", studentId));
}

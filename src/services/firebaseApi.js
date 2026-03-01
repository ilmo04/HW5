import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
} from 'firebase/firestore';
import { auth, db, isFirebaseReady } from './firebase';

const usersRef = () => collection(db, 'users');
const sessionsRef = () => collection(db, 'sessions');
const youtubeDatasetsRef = () => collection(db, 'youtube_datasets');
const userUploadsRef = () => collection(db, 'user_uploads');

function ensureFirebase() {
  if (!isFirebaseReady()) {
    const e = new Error('FIREBASE_NOT_READY');
    e.code = 'auth/configuration-not-found';
    throw e;
  }
}

// ── Users (Firebase Auth + Firestore profile) ───────────────────────────────

export const createUser = async (username, password, email = '', firstName = '', lastName = '') => {
  ensureFirebase();
  const name = String(username).trim().toLowerCase();
  const existing = await getDoc(doc(db, 'users', name));
  if (existing.exists()) throw new Error('Username already exists');
  const loginEmail = email.trim() || `${name}@chat.local`;
  try {
    const userCred = await createUserWithEmailAndPassword(auth, loginEmail, password);
    await setDoc(doc(db, 'users', name), {
    email: loginEmail,
    firstName: (firstName || '').trim() || null,
    lastName: (lastName || '').trim() || null,
    createdAt: new Date().toISOString(),
    uid: userCred.user.uid,
  });
  } catch (err) {
    if (err.code === 'auth/email-already-in-use') throw new Error('Username already exists');
    throw err;
  }
};

export const findUser = async (username, password) => {
  ensureFirebase();
  const name = username.trim().toLowerCase();
  const userDoc = await getDoc(doc(db, 'users', name));
  if (!userDoc.exists()) return null;
  const { email } = userDoc.data();
  await signInWithEmailAndPassword(auth, email, password);
  const data = userDoc.data();
  return {
    username: name,
    firstName: data.firstName ?? null,
    lastName: data.lastName ?? null,
  };
};

// ── Sessions ─────────────────────────────────────────────────────────────────

export const getSessions = async (username) => {
  ensureFirebase();
  const q = query(sessionsRef(), where('username', '==', username));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      agent: data.agent || null,
      title: data.title || null,
      createdAt: data.createdAt,
      messageCount: (data.messages || []).length,
    };
  });
  list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return list;
};

export const createSession = async (username, agent = null, title = null) => {
  ensureFirebase();
  const ref = await addDoc(sessionsRef(), {
    username,
    agent: agent || null,
    title: title || null,
    createdAt: new Date().toISOString(),
    messages: [],
  });
  return { id: ref.id };
};

export const deleteSession = async (sessionId) => {
  ensureFirebase();
  await deleteDoc(doc(db, 'sessions', sessionId));
};

export const updateSessionTitle = async (sessionId, title) => {
  ensureFirebase();
  await updateDoc(doc(db, 'sessions', sessionId), { title });
};

// ── Messages ─────────────────────────────────────────────────────────────────
// Firestore rejects: undefined, nested arrays, huge blobs. Sanitize before write.

function sanitizeForFirestore(value, depth = 0) {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (item === undefined) continue;
      const s = sanitizeForFirestore(item, depth + 1);
      if (s !== undefined && s !== null) out.push(s);
    }
    return out;
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const s = sanitizeForFirestore(v, depth + 1);
      if (s !== undefined) out[k] = s;
    }
    return out;
  }
  return null;
}

/** Strip tool result to a small summary; Firestore fails on image_base64 and deep nested arrays. */
function sanitizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return null;
  return toolCalls.map((tc) => {
    const entry = { name: tc.name, args: sanitizeForFirestore(tc.args) || {} };
    if (tc.result !== undefined && tc.result !== null) {
      const r = tc.result;
      if (r.error) {
        entry.result = { error: String(r.error) };
      } else if (r.image_base64) {
        entry.result = { _type: 'image', alt: r.alt_text || null };
      } else if (r._cardType === 'video_list' && Array.isArray(r.videos)) {
        entry.result = { _type: 'video_list', count: r.videos.length };
      } else if (r._cardType === 'video') {
        entry.result = { _type: 'video', title: r.title || null };
      } else if (r._cardType === 'stats') {
        entry.result = { _type: 'stats' };
      } else if (r._chartType) {
        entry.result = { _type: 'chart' };
      } else {
        entry.result = sanitizeForFirestore(r);
      }
    }
    return entry;
  });
}

export const saveMessage = async (sessionId, role, content, imageData = null, charts = null, toolCalls = null) => {
  ensureFirebase();
  const imageArr = imageData ? (Array.isArray(imageData) ? imageData : [imageData]) : null;
  const msg = {
    role: role || 'user',
    content: content != null ? String(content) : '',
    timestamp: new Date().toISOString(),
    ...(imageArr?.length && { imageData: imageArr.map((img) => ({ data: img.data ?? '', mimeType: img.mimeType ?? 'image/png' })) }),
    ...(charts?.length && { charts: sanitizeForFirestore(charts) }),
    ...(toolCalls?.length && { toolCalls: sanitizeToolCalls(toolCalls) }),
  };
  const sessionRef = doc(db, 'sessions', sessionId);
  const sessionDoc = await getDoc(sessionRef);
  const existing = sessionDoc.data()?.messages || [];
  const messages = [...existing.map((m) => sanitizeForFirestore(m)), sanitizeForFirestore(msg)];
  await updateDoc(sessionRef, { messages });
};

export const loadMessages = async (sessionId) => {
  ensureFirebase();
  const sessionDoc = await getDoc(doc(db, 'sessions', sessionId));
  const raw = sessionDoc.data()?.messages || [];
  return raw.map((m, i) => {
    const arr = m.imageData ? (Array.isArray(m.imageData) ? m.imageData : [m.imageData]) : [];
    return {
      id: `${sessionId}-${i}`,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      images: arr.length ? arr.map((img) => ({ data: img.data, mimeType: img.mimeType })) : undefined,
      charts: m.charts?.length ? m.charts : undefined,
      toolCalls: m.toolCalls?.length ? m.toolCalls : undefined,
    };
  });
};

// ── YouTube datasets (Firestore; file still served by backend) ─────────────────

export const getYouTubeDatasets = async (username) => {
  ensureFirebase();
  const q = query(youtubeDatasetsRef(), where('userId', '==', username));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => {
    const data = d.data();
    return {
      datasetId: d.id,
      filename: data.filename,
      createdAt: data.createdAt,
      channelUrl: data.channelUrl,
      videoCount: data.videoCount,
    };
  });
  list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return list;
};

export const getYouTubeDatasetMeta = async (datasetId) => {
  ensureFirebase();
  const d = await getDoc(doc(db, 'youtube_datasets', datasetId));
  if (!d.exists()) return null;
  const data = d.data();
  return {
    datasetId: d.id,
    filename: data.filename,
    createdAt: data.createdAt,
    channelUrl: data.channelUrl,
    videoCount: data.videoCount,
  };
};

export const saveYouTubeDataset = async (username, datasetId, filename, channelUrl, videoCount) => {
  ensureFirebase();
  await setDoc(doc(db, 'youtube_datasets', datasetId), {
    userId: username,
    filename: filename || `${datasetId}.json`,
    channelUrl: channelUrl || null,
    videoCount: videoCount ?? 0,
    createdAt: new Date().toISOString(),
  });
};

// ── User uploads (Firestore) ────────────────────────────────────────────────

export const saveUpload = async (username, uploadId, videoCount) => {
  ensureFirebase();
  await setDoc(doc(db, 'user_uploads', uploadId), {
    userId: username,
    filename: `${uploadId}.json`,
    videoCount: videoCount ?? 0,
    createdAt: new Date().toISOString(),
  });
};

export const getUploads = async (username) => {
  ensureFirebase();
  const q = query(userUploadsRef(), where('userId', '==', username));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ uploadId: d.id, ...d.data() }));
  list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return list;
};

import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const projectId = process.env.REACT_APP_FIREBASE_projectId || '';
const firebaseConfig = {
  apiKey: process.env.REACT_APP_FIREBASE_apiKey || '',
  authDomain: process.env.REACT_APP_FIREBASE_authDomain || (projectId ? `${projectId}.firebaseapp.com` : ''),
  projectId,
  storageBucket: process.env.REACT_APP_FIREBASE_storageBucket || (projectId ? `${projectId}.appspot.com` : ''),
  messagingSenderId: process.env.REACT_APP_FIREBASE_messagingSenderId || '',
  appId: process.env.REACT_APP_FIREBASE_appId || '',
  measurementId: process.env.REACT_APP_FIREBASE_measurementId || '',
};

const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
const missing = required.filter((key) => !firebaseConfig[key]);
const isConfigValid = missing.length === 0;

let app = null;
let auth = null;
let db = null;

if (isConfigValid) {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  } catch (e) {
    console.error('Firebase init error:', e.message);
  }
} else {
  console.error(
    'Firebase config missing:',
    missing.map((k) => `REACT_APP_FIREBASE_${k}`).join(', '),
    '– check .env and restart (npm run client).'
  );
}

export const isFirebaseReady = () => !!auth && !!db;
export { auth, db };

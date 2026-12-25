import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { env } from './env.js';

function getFirebaseApp() {
  const existing = getApps()[0];
  if (existing) {
    return existing;
  }
  return initializeApp({ projectId: env.FIREBASE_PROJECT_ID });
}

export const firestore = getFirestore(getFirebaseApp());

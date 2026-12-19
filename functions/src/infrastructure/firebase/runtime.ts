import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

if (!getApps().length) {
  // Tasks emulator needs an identity label, never a metadata-server credential lookup.
  const app = initializeApp(
    process.env.FUNCTIONS_EMULATOR === "true"
      ? {
          serviceAccountId: `${process.env.GCLOUD_PROJECT || "demo-fallen"}@appspot.gserviceaccount.com`,
        }
      : undefined,
  );
  getFirestore(app).settings({ ignoreUndefinedProperties: true });
}

export const db = getFirestore();

const storageBucketName =
  process.env.STORAGE_BUCKET ||
  `${process.env.GCLOUD_PROJECT || "demo-fallen"}.firebasestorage.app`;

export const bucket = getStorage().bucket(storageBucketName);

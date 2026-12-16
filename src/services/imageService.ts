import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { auth, IS_FIREBASE_STORAGE_ENABLED, storage } from './firebase';

export type ImageUploadFolder =
  | 'reports'
  | 'resolutions'
  | 'sponsors'
  | 'avatars'
  | 'pets'
  | 'verification_docs';

const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024;
const MAX_BASE64_FALLBACK_LENGTH = 280000;
const MAX_AVATAR_FALLBACK_LENGTH = 40000;
const STORAGE_UPLOAD_TIMEOUT_MS = 15000;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível decodificar a imagem selecionada.'));
    };
    image.src = objectUrl;
  });
}

function drawResizedCanvas(img: HTMLImageElement, maxDimension: number): HTMLCanvasElement | null {
  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.max(1, Math.round((height * maxDimension) / width));
      width = maxDimension;
    } else {
      width = Math.max(1, Math.round((width * maxDimension) / height));
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

export function validateImageFile(file: File): void {
  if (!file.type.startsWith('image/')) {
    throw new Error('O arquivo selecionado não é uma imagem válida.');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('A imagem é muito grande (máximo 20 MB).');
  }
}

/**
 * Client-side binary image compression (WebP with JPEG fallback) for Firebase Storage uploads.
 */
export async function compressImageToBlob(
  file: File,
  maxDimension = 1280,
  quality = 0.82
): Promise<{ blob: Blob; contentType: string; ext: 'webp' | 'jpg' }> {
  validateImageFile(file);
  const img = await loadImageElement(file);
  const canvas = drawResizedCanvas(img, maxDimension);

  if (!canvas) {
    return {
      blob: file,
      contentType: file.type || 'image/jpeg',
      ext: 'jpg',
    };
  }

  const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
  if (webpBlob && webpBlob.size > 0 && webpBlob.size <= 1_800_000) {
    return { blob: webpBlob, contentType: 'image/webp', ext: 'webp' };
  }

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
  if (jpegBlob && jpegBlob.size > 0) {
    return { blob: jpegBlob, contentType: 'image/jpeg', ext: 'jpg' };
  }

  return {
    blob: file,
    contentType: file.type || 'image/jpeg',
    ext: 'jpg',
  };
}

/**
 * Compact Base64 fallback compression (<280KB) used when Firebase Storage is disabled or unavailable.
 */
export async function compressImageFile(
  file: File,
  maxDimension = 800,
  quality = 0.65,
  maxChars = MAX_BASE64_FALLBACK_LENGTH
): Promise<string> {
  validateImageFile(file);
  const img = await loadImageElement(file);

  const attempts: Array<{ dim: number; q: number }> = [
    { dim: maxDimension, q: quality },
    { dim: maxDimension, q: Math.min(quality, 0.48) },
    { dim: Math.min(maxDimension, 640), q: 0.45 },
    { dim: Math.min(maxDimension, 480), q: 0.38 },
    { dim: Math.min(maxDimension, 360), q: 0.3 },
    { dim: 300, q: 0.25 },
  ];

  const preferAlpha = file.type === 'image/png' || file.type === 'image/webp';
  let output = '';
  for (const step of attempts) {
    const canvas = drawResizedCanvas(img, step.dim);
    if (!canvas) {
      throw new Error('Não foi possível processar a imagem no navegador.');
    }
    if (preferAlpha) {
      const webpData = canvas.toDataURL('image/webp', step.q);
      if (webpData.startsWith('data:image/webp') && webpData.length <= maxChars) {
        return webpData;
      }
    }
    output = canvas.toDataURL('image/jpeg', step.q);
    if (output.length <= maxChars) {
      return output;
    }
  }

  if (output.length > 315000) {
    throw new Error('Imagem muito pesada mesmo após compressão. Escolha uma foto menor.');
  }
  return output;
}

/**
 * Ultra-compact avatar fallback (<40KB) safe for Firestore document fields when Storage avatars folder is unavailable.
 */
export async function compressAvatarFallback(file: File): Promise<string> {
  validateImageFile(file);
  const img = await loadImageElement(file);

  const attempts: Array<{ dim: number; q: number }> = [
    { dim: 192, q: 0.72 },
    { dim: 160, q: 0.62 },
    { dim: 144, q: 0.52 },
    { dim: 120, q: 0.45 },
    { dim: 96, q: 0.4 },
  ];

  let output = '';
  for (const step of attempts) {
    const canvas = drawResizedCanvas(img, step.dim);
    if (!canvas) {
      throw new Error('Não foi possível processar a foto de perfil no navegador.');
    }
    output = canvas.toDataURL('image/jpeg', step.q);
    if (output.length <= MAX_AVATAR_FALLBACK_LENGTH) {
      return output;
    }
  }

  if (output.length > 44000) {
    throw new Error('Foto muito pesada para avatar. Escolha uma imagem mais leve.');
  }
  return output;
}

let storageCooldownUntil = 0;
const STORAGE_COOLDOWN_MS = 120_000;

async function uploadWithTimeout(
  storageRef: ReturnType<typeof ref>,
  blob: Blob,
  contentType: string,
  cacheControl = 'public, max-age=31536000, immutable'
): Promise<string> {
  const uploadTask = uploadBytesResumable(storageRef, blob, {
    contentType,
    cacheControl,
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      uploadTask.cancel();
      reject(new Error('Tempo limite ao enviar imagem para o Firebase Storage.'));
    }, STORAGE_UPLOAD_TIMEOUT_MS);

    uploadTask.on(
      'state_changed',
      undefined,
      (err) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        reject(err);
      },
      () => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        resolve();
      }
    );
  });

  return getDownloadURL(storageRef);
}

export async function uploadImageAsset(
  file: File,
  options: {
    folder: ImageUploadFolder;
    userId?: string;
  }
): Promise<{ url: string; viaStorage: boolean }> {
  validateImageFile(file);

  const uid = options.userId || auth.currentUser?.uid;
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12);

  const canTryStorage =
    IS_FIREBASE_STORAGE_ENABLED &&
    Boolean(auth.currentUser) &&
    Date.now() >= storageCooldownUntil;

  if (canTryStorage) {
    const maxDim =
      options.folder === 'avatars' ? 360 : options.folder === 'sponsors' ? 1400 : 1280;
    const { blob, contentType, ext } = await compressImageToBlob(file, maxDim, 0.84);
    const fileName = `${Date.now()}-${randomPart}.${ext}`;
    const objectPath =
      options.folder === 'sponsors'
        ? `sponsors/${fileName}`
        : uid
          ? `${options.folder}/${uid}/${fileName}`
          : null;

    if (objectPath) {
      try {
        const storageRef = ref(storage, objectPath);
        const cacheControl =
          options.folder === 'verification_docs'
            ? 'private, no-store'
            : 'public, max-age=31536000, immutable';
        const downloadUrl = await uploadWithTimeout(storageRef, blob, contentType, cacheControl);
        storageCooldownUntil = 0;
        return { url: downloadUrl, viaStorage: true };
      } catch (err) {
        const errCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        if (
          options.folder !== 'avatars' &&
          options.folder !== 'verification_docs' &&
          (errCode === 'storage/unauthorized' ||
            errCode === 'storage/bucket-not-found' ||
            errCode === 'storage/project-not-found')
        ) {
          storageCooldownUntil = Date.now() + STORAGE_COOLDOWN_MS;
        }
        console.warn(
          'Firebase Storage indisponível para este envio; usando fallback comprimido:',
          err
        );
      }
    }
  }

  const fallbackDataUrl =
    options.folder === 'avatars'
      ? await compressAvatarFallback(file)
      : options.folder === 'verification_docs'
        ? await compressImageFile(file, 960, 0.7, 250000)
        : await compressImageFile(file, 800, 0.62);
  return { url: fallbackDataUrl, viaStorage: false };
}

export async function deleteStorageAssetByUrl(url?: string | null): Promise<void> {
  if (!url) return;
  const trimmed = url.trim();
  if (
    !trimmed.startsWith('https://firebasestorage.googleapis.com/') &&
    !trimmed.startsWith('gs://')
  ) {
    return;
  }
  try {
    const assetRef = ref(storage, trimmed);
    await deleteObject(assetRef);
  } catch {
    // Non-blocking cleanup (object may already be deleted or unowned)
  }
}

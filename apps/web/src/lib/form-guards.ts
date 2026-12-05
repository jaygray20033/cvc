import { useEffect } from 'react';
import type { ZodSchema } from 'zod';

// F57 & F48 — Shared Zod form validation helper, unsaved-changes navigation guard,
// and client-side photo compression for weak mobile networks.

export function extractZodFieldErrors<T>(
  schema: ZodSchema<T>,
  values: unknown,
): { data: T | null; fieldErrors: Record<string, string> } {
  const parsed = schema.safeParse(values);
  if (parsed.success) {
    return { data: parsed.data, fieldErrors: {} };
  }
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : '_form';
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  return { data: null, fieldErrors };
}

export function useUnsavedChangesWarning(isDirty: boolean): void {
  useEffect(() => {
    if (!isDirty || typeof window === 'undefined') return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isDirty]);
}

/**
 * F48 — Compress field inspection photos on mobile before uploading over 3G/4G.
 * Falls back gracefully to the original File in environments without Canvas (e.g. jsdom).
 */
export async function compressImageBeforeUpload(
  file: File,
  maxDimension = 1600,
  quality = 0.82,
): Promise<File> {
  if (
    !file.type.startsWith('image/') ||
    file.size <= 350 * 1024 ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx || typeof canvas.toBlob !== 'function') {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const compressedName = file.name.replace(/\.[^.]+$/, '') + '.webp';
          resolve(new File([blob], compressedName, { type: 'image/webp' }));
        },
        'image/webp',
        quality,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

import { buildProductSlug } from '@cvc/shared';
import { useCallback, useSyncExternalStore } from 'react';

import { type PublicProductItem, resolvePublicMediaUrl } from './api';

/**
 * H1.3 / H1.4 — Browser-local discovery memory (no account needed):
 *  - "Đã xem gần đây": last 8 product pages the visitor opened.
 *  - "Lưu hồ sơ": products the visitor bookmarked with the heart button.
 *
 * Only public catalog data is stored (sku, name, slug, image, category) —
 * never prices or supplier identities.
 */

export const RECENT_PRODUCTS_KEY = 'cvc-recent-sourcing-products';
export const SAVED_PRODUCTS_KEY = 'cvc-saved-sourcing-products';
const RECENT_LIMIT = 8;
const SAVED_LIMIT = 100;

export interface ProductSnapshot {
  translation?: PublicProductItem['translation'];
  sku: string;
  name: string;
  slug: string;
  imageSrc: string | null;
  fileObjectId: string | null;
  categoryName: string | null;
}

export function toProductSnapshot(product: PublicProductItem): ProductSnapshot {
  const image = product.images[0];
  return {
    sku: product.sku,
    ...(product.translation?.vi.name
      ? {
          translation: {
            ...product.translation,
            vi: { name: product.translation.vi.name },
            pending: false,
            failed: false,
          },
        }
      : {}),
    name: product.name,
    slug: buildProductSlug(product.name, product.sku),
    imageSrc: image ? resolvePublicMediaUrl(image.s3Key) : null,
    fileObjectId: image?.fileObjectId ?? null,
    categoryName: product.category?.name ?? null,
  };
}

function isSnapshot(value: unknown): value is ProductSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.sku === 'string' && typeof v.name === 'string' && typeof v.slug === 'string';
}

function readList(key: string): ProductSnapshot[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isSnapshot) : [];
  } catch {
    return [];
  }
}

// useSyncExternalStore needs a stable snapshot per key between writes.
const cache = new Map<string, { raw: string | null; list: ProductSnapshot[] }>();
const listeners = new Set<() => void>();

function getSnapshot(key: string): ProductSnapshot[] {
  const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.list;
  const list = readList(key);
  cache.set(key, { raw, list });
  return list;
}

function writeList(key: string, list: ProductSnapshot[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Storage full or disabled (private mode): the feature silently degrades.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === RECENT_PRODUCTS_KEY || event.key === SAVED_PRODUCTS_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

const EMPTY: ProductSnapshot[] = [];

export function rememberViewedProduct(product: PublicProductItem) {
  const snapshot = toProductSnapshot(product);
  const next = [snapshot, ...readList(RECENT_PRODUCTS_KEY).filter((p) => p.sku !== snapshot.sku)];
  writeList(RECENT_PRODUCTS_KEY, next.slice(0, RECENT_LIMIT));
}

export function useRecentProducts(): ProductSnapshot[] {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot(RECENT_PRODUCTS_KEY),
    () => EMPTY,
  );
}

export function useSavedProducts() {
  const saved = useSyncExternalStore(
    subscribe,
    () => getSnapshot(SAVED_PRODUCTS_KEY),
    () => EMPTY,
  );

  const isSaved = useCallback((sku: string) => saved.some((p) => p.sku === sku), [saved]);

  const toggle = useCallback((product: PublicProductItem) => {
    const current = readList(SAVED_PRODUCTS_KEY);
    const exists = current.some((p) => p.sku === product.sku);
    const next = exists
      ? current.filter((p) => p.sku !== product.sku)
      : [toProductSnapshot(product), ...current].slice(0, SAVED_LIMIT);
    writeList(SAVED_PRODUCTS_KEY, next);
    return !exists;
  }, []);

  return { saved, isSaved, toggle };
}

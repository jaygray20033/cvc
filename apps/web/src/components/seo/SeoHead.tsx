import { useEffect } from 'react';

export interface SeoHeadProps {
  title: string;
  description: string;
  canonicalPath: string;
  ogType?: 'website' | 'product' | 'article';
  ogImage?: string;
  noindex?: boolean;
  jsonLd?: Record<string, unknown> | Array<Record<string, unknown>>;
}

function getBaseOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return 'https://cvc.vn';
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLinkRel(rel: string, href: string): void {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

/**
 * F18 — Declarative per-page SEO head manager:
 * updates <title>, meta description, canonical URL, Open Graph tags, robots directive,
 * and JSON-LD structured data (`Organization`, `Product`, `FAQPage`).
 */
export function SeoHead({
  title,
  description,
  canonicalPath,
  ogType = 'website',
  ogImage = '/og-share.png',
  noindex = false,
  jsonLd,
}: SeoHeadProps) {
  const jsonLdString = jsonLd ? JSON.stringify(jsonLd) : null;

  useEffect(() => {
    const origin = getBaseOrigin();
    const normalizedPath = canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`;
    const canonicalUrl = `${origin}${normalizedPath}`;
    const resolvedImage = ogImage.startsWith('http') ? ogImage : `${origin}${ogImage}`;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow');
    upsertLinkRel('canonical', canonicalUrl);

    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:image', resolvedImage);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);

    document.head
      .querySelectorAll('script[type="application/ld+json"][data-cvc-seo="true"]')
      .forEach((node) => node.remove());

    let scriptEl: HTMLScriptElement | null = null;
    if (jsonLdString) {
      scriptEl = document.createElement('script');
      scriptEl.type = 'application/ld+json';
      scriptEl.setAttribute('data-cvc-seo', 'true');
      scriptEl.text = jsonLdString;
      document.head.appendChild(scriptEl);
    }

    return () => {
      if (scriptEl?.parentNode) {
        scriptEl.parentNode.removeChild(scriptEl);
      }
    };
  }, [title, description, canonicalPath, ogType, ogImage, noindex, jsonLdString]);

  return null;
}

export function buildOrganizationJsonLd(params: {
  name: string;
  legalName: string;
  description: string;
  url?: string;
  email?: string;
  telephone?: string;
}): Record<string, unknown> {
  const origin = params.url ?? getBaseOrigin();
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: params.name,
    legalName: params.legalName,
    description: params.description,
    url: origin,
    logo: `${origin}/favicon.svg`,
    ...(params.email ? { email: params.email } : {}),
    ...(params.telephone ? { telephone: params.telephone } : {}),
  };
}

export function buildFaqJsonLd(
  items: ReadonlyArray<{ question: string; answer: string }>,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

export function buildProductJsonLd(params: {
  sku: string;
  name: string;
  description: string;
  category?: string | null;
  images?: string[];
  canonicalPath: string;
}): Record<string, unknown> {
  const origin = getBaseOrigin();
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    sku: params.sku,
    name: params.name,
    description: params.description,
    url: `${origin}${params.canonicalPath}`,
    ...(params.category ? { category: params.category } : {}),
    ...(params.images && params.images.length > 0 ? { image: params.images } : {}),
    brand: {
      '@type': 'Organization',
      name: 'CVC',
    },
  };
}

'use client';

import { useEffect, useState } from 'react';
import {
  fetchLiveCatalog,
  fetchLiveCatalogItem,
  type LiveView,
} from '@/lib/catalog/livePrice';

/**
 * What the API says is on sale now, asked once when the page loads (FC 128): nothing at first, so
 * the first paint is the static page, and nothing for good when the API cannot answer, so the
 * page keeps its build. An open page is not asked for again (T2.7).
 *
 * @param slug - The product of a product page; without it, the whole catalog.
 * @returns The view, or null.
 */
export function useLiveView(slug?: string): LiveView | null {
  const [view, setView] = useState<LiveView | null>(null);
  useEffect(() => {
    let current = true;
    const asked =
      slug === undefined ? fetchLiveCatalog() : fetchLiveCatalogItem(slug);
    void asked.then((answer) => {
      if (current) setView(answer);
    });
    return () => {
      current = false;
    };
  }, [slug]);
  return view;
}

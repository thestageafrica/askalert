'use client';

import { useEffect } from 'react';

const NOT_A_SLUG = new Set(['new', 'edit']);

/**
 * Old category pages now live in Catalog. Sends the admin there and keeps the category slug.
 * The slug comes from the path (/categories/<slug>/), or from the query (/categories/edit/?slug=).
 */
export function CategoryRedirect() {
  useEffect(() => {
    const fromPath = window.location.pathname.match(/^\/categories\/([^/]+)\/?$/)?.[1] ?? null;
    const pathSlug = fromPath && !NOT_A_SLUG.has(fromPath) ? fromPath : null;
    const querySlug = new URLSearchParams(window.location.search).get('slug');
    const slug = pathSlug ?? querySlug?.trim() ?? null;
    window.location.replace(slug ? `/catalog/?category=${encodeURIComponent(slug)}` : '/catalog/');
  }, []);

  return <p className="text-sm text-muted-foreground">Moving to Catalog…</p>;
}

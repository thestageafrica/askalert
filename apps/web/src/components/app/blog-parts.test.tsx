import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BlogCard, MyBlog } from '../../lib/app/blog';
import { LatestPostsView } from '../landing/latest-posts';
import { FromAskAlertView } from './blog-parts';
import { PostReader } from './blog-view';

(globalThis as { React?: typeof React }).React = React;
const card: BlogCard = { slug: 'new-year', title: 'A new year on AskAlert', excerpt: 'What is new.', category: 'news', cover: 'blog/a.webp', cover_alt: 'A street at dawn', minutes: 3, published_at: '2026-12-30T08:00:00Z' };
const data: MyBlog = { on: true, posts: [{ ...card, new: true }, { ...card, slug: 'older', title: 'Older news', new: false }], unread: true, plug: null };

describe('From AskAlert', () => {
  it('shows the newest post with a dot, and the one before it only while that is unread', () => {
    const html = renderToStaticMarkup(<FromAskAlertView data={data} mode="vendor" />);
    expect(html).toContain('?post=new-year');
    expect(html).toContain('aria-label="New"');
    expect(html).not.toContain('Older news');
  });
  it('shows nothing while the blog is off or empty', () => {
    expect(renderToStaticMarkup(<FromAskAlertView data={{ ...data, on: false }} mode="buyer" />)).toBe('');
    expect(renderToStaticMarkup(<FromAskAlertView data={{ ...data, posts: [] }} mode="buyer" />)).toBe('');
    expect(renderToStaticMarkup(<LatestPostsView posts={[]} />)).toBe('');
  });
  it('reads a post as safe text', () => {
    const html = renderToStaticMarkup(<PostReader mode="buyer" post={{ ...card, body: '**Hi** <script>alert(1)</script>', byline: 'Ada', related: [card] }} />);
    expect(html).toContain('<strong>Hi</strong>');
    expect(html).not.toContain('<script');
    expect(html).toContain('By Ada · 30 Dec 2026 · 3 min read');
    expect(html).toContain('alt="A street at dawn"');
  });
});

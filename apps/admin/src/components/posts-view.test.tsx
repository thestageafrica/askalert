import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NEW_POST, postProblem, slugOf, stepsFor, type PostDesk } from '../lib/posts';
import { mayOpenPage } from '../lib/roles';
import { PostEditor } from './post-editor';
import { PostsView } from './posts-view';

vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));

(globalThis as { React?: typeof React }).React = React;
const desk: PostDesk = { on: true, plug_on: true, super: true, writers_publish: false, trash_days: 30, categories: [{ slug: 'news', name: 'News', posts: 1 }, { slug: 'guides', name: 'Home guides', posts: 0 }], limits: { autosave_seconds: 4, preview_days: 7, revisions: 10 }, counts: { draft: 2, published: 1, trashed: 4 }, rows: [{ id: 'p1', slug: 'new-year', title: 'A new year', category: 'news', byline: 'Ada', status: 'published', featured: false, pinned: true, updated_at: '2026-12-30T08:00:00Z', at: '2026-12-30T08:00:00Z', can_delete: true, trashed_at: null }] };

describe('Posts', () => {
  it('gives a writer the Posts area only, and other staff no Posts area', () => {
    expect(mayOpenPage('content_writer', '/posts')).toBe(true);
    for (const page of ['/', '/users', '/payments', '/announcements', '/postsx']) expect(mayOpenPage('content_writer', page), page).toBe(false);
    expect(mayOpenPage('super_admin', '/posts')).toBe(true);
    expect(mayOpenPage('support', '/posts')).toBe(false);
  });
  it('lets a writer send a draft but not publish it, until the setting says so', () => {
    const draft = { status: 'draft' as const, published_at: null };
    expect(stepsFor(draft, false, false)).toEqual(['submit', 'archive']);
    expect(stepsFor(draft, false, true)).toContain('publish');
    expect(stepsFor(draft, true, false)).toContain('publish');
    expect(stepsFor({ status: 'published', published_at: 'x' }, false, true)).toEqual([]);
  });
  it('shows counts, and announces a published post for a super admin only', () => {
    const html = renderToStaticMarkup(<PostsView data={desk} />);
    expect(html).toContain('All 3');
    expect(html).toContain('/announcements/?link=blog:new-year');
    expect(html).toContain('Let writers publish');
    expect(html).toContain('Trash 4');
    expect(html).toContain('Categories 2');
    expect(html).toContain('Choose A new year');
    const writer = renderToStaticMarkup(<PostsView data={{ ...desk, super: false }} />);
    expect(writer).not.toContain('Announce this post');
    expect(writer).not.toContain('Let writers publish');
    expect(writer).not.toContain('Categories 2');
  });
  it('shows a hostile draft as text, and says what is missing', () => {
    const html = renderToStaticMarkup(<PostEditor start={{ ...NEW_POST, id: 'p', title: 'T', body: '<img src=x onerror=alert(1)>', problem: 'cover_needed' }} categories={desk.categories} isSuper={false} writersPublish={false} limits={desk.limits} onBack={() => undefined} />);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('Add a cover picture.');
    expect(html).toContain('Send for review');
    expect(html).toContain('Home guides');
    expect(html).toContain('T | AskAlert');
    expect(postProblem('something_new')).not.toContain('something_new');
    expect(slugOf('  Ada’s 1st Post! ')).toBe('ada-s-1st-post');
  });
});

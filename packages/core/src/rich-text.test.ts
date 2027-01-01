import { describe, expect, it } from 'vitest';
import { mailLeftovers, mergeFields, plainFields, plainRich, readingMinutes, renderRich, richProblems, type RichOptions } from './rich-text';

const web: RichOptions = { mode: 'web', siteUrl: 'https://www.askalert.com', imageUrl: (p) => `https://files.example/${p}` };
const PIC = 'blog/11111111-1111-4111-8111-111111111111.webp';

describe('rich text', () => {
  it('makes only the tags it knows', () => {
    const html = renderRich(`# Big\n\nHello **you** and *me*, see [our page](/plans/) or [this](https://example.com/a?b=1&c=2).\n\n- one\n- two\n\n1. first\n\n> said\n\n---\n\n![A cake](${PIC})\n\n[[Open]](/app/)`, web);
    expect(html).toContain('<h2>Big</h2>');
    expect(html).toContain('<strong>you</strong> and <em>me</em>');
    expect(html).toContain('href="https://www.askalert.com/plans/"');
    expect(html).toContain('href="https://example.com/a?b=1&amp;c=2" rel="nofollow noopener noreferrer"');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li></ol>');
    expect(html).toContain(`<img src="https://files.example/${PIC}" alt="A cake"`);
    expect(html).toContain('class="rich-button"');
  });

  it('hostile text stays text', () => {
    const hostile = [
      '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html,<script>alert(1)</script>)', '[x](https://a.com"onmouseover="alert(1))', '[x](//evil.com)', '[x](/\\evil.com)',
      '![x](https://evil.com/a.png)', '![" onerror="alert(1)](https://evil.com/a.png)', `![" onerror="alert(1)](${PIC})`, '[[<b>x</b>]](https://a.com)', '**<svg onload=alert(1)>**', '[<img src=x onerror=1>](https://a.com)', '<a href="javascript:1">x</a>', '&lt;script&gt;', '[x](https://user@evil.com)', "'><iframe src=//evil>",
    ];
    for (const mode of ['web', 'email'] as const) {
      const html = renderRich(hostile.join('\n\n'), { ...web, mode });
      const tags = [...html.matchAll(/<([a-z0-9]+)((?:[^>"]|"[^"]*")*)>/g)];
      for (const [, tag, rest] of tags) {
        expect(['p', 'a', 'img', 'strong', 'em', 'br']).toContain(tag);
        for (const [, name] of (rest ?? '').matchAll(/\s([a-z-]+)(?==)/g)) if (!/"[^"]*$/.test((rest ?? '').split(` ${name}=`)[0]!.replace(/"[^"]*"/g, ''))) expect(['href', 'src', 'alt', 'style', 'class', 'rel', 'target', 'loading', 'decoding', 'onerror']).toContain(name);
        const href = /href="([^"]*)"/.exec(rest ?? '')?.[1];
        if (href) expect(href).toMatch(/^https:\/\/a\.com$/);
        const src = /src="([^"]*)"/.exec(rest ?? '')?.[1];
        if (src) expect(src).toBe(`https://files.example/${PIC}`);
      }
      expect(html).not.toMatch(/<(script|iframe|svg|b)\b/i);
      // A quote inside the picture's words never closes the attribute.
      expect(html).toContain('alt="&quot; onerror=&quot;alert(1)"');
    }
  });

  it('puts names in without letting them add tags', () => {
    const html = renderRich('Hi {first_name}, {user_id}', web);
    expect(mergeFields(html, { first_name: '<b>A</b>', user_id: 'AK-1' }, true)).toBe('<p>Hi &lt;b&gt;A&lt;/b&gt;, AK-1</p>');
    expect(mergeFields('Hi {first_name}', { first_name: 'Ada', user_id: '' }, false)).toBe('Hi Ada');
  });

  it('gives plain words, warnings and a reading time', () => {
    expect(plainRich('# A\n\n**b** [c](/d/)\n\n- e', 'https://x.example')).toBe('A\n\nb c: https://x.example/d/\n\n- e');
    expect(richProblems('Hi {name} [x](http://a.com) <b>x</b>')).toHaveLength(3);
    expect(richProblems('Hi {first_name} [x](https://a.com)')).toEqual([]);
    expect(readingMinutes('word '.repeat(620))).toBe(3);
  });
});

describe('fields in emails', () => {
  it('reads the three ways to write a field, and leaves links and buttons alone', () => {
    expect(plainFields('[First Name] {{ first_name }} {Full Name} [Plan](/app/plan/) [[City]](/app/)')).toBe('{first_name} {first_name} {full_name} [Plan](/app/plan/) [[City]](/app/)');
  });
  it('lists what would show as written', () => {
    expect(mailLeftovers('Hi [First Name]', 'Your **plan** is {plan}. [Open](/app/)\n\n[[Go]](/app/)')).toEqual([]);
    expect(mailLeftovers('**Big** [Name]', 'Hi {{nick}}, [Company], **open')).toEqual(['**Big**', '[Name]', '{nick}', '[Company]', '**open']);
  });
});

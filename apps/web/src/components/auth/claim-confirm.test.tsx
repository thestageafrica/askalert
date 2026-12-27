import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ClaimConfirm } from './claim-confirm';

type Props = { children?: ReactNode; onClick?: () => void };

const clickable = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(clickable);
  if (!isValidElement<Props>(node)) return [];
  return [...(node.props.onClick ? [node] : []), ...clickable(node.props.children)];
};

describe('claim page with someone already signed in', () => {
  it('names the masked account and does nothing until a button is pressed', () => {
    const onConfirm = vi.fn();
    const onSwitch = vi.fn();
    const props = { email: 'joy.ade@example.com', busy: false, onConfirm, onSwitch };
    const html = renderToStaticMarkup(<ClaimConfirm {...props} />);
    expect(html).toContain('Link this WhatsApp number to j•••••@example.com?');
    expect(html).not.toContain('joy.ade');
    expect(onConfirm).not.toHaveBeenCalled();
    const [confirm, other] = clickable(ClaimConfirm(props));
    confirm!.props.onClick!();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    other!.props.onClick!();
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('the page redeems the token from Confirm only', () => {
    const page = readFileSync(join(__dirname, '../../app/auth/claim/page.tsx'), 'utf8');
    expect(page.match(/redeem\(\)/g)).toEqual(['redeem()']);
    expect(page).toContain('onConfirm={() => void redeem()}');
  });
});

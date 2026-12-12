import { describe, expect, it } from 'vitest';
import { bankSearchText, findBanks, nameMatch, normalizeName } from './bank-match';

describe('nameMatch', () => {
  it('matches the same name in any order, with titles and initials', () => {
    expect(nameMatch('ADEBAYO OLUWASEUN JOHN', ['John Adebayo']).result).toBe('match');
    expect(nameMatch('MR JOHN A ADEBAYO', ['Adebayo John']).result).toBe('match');
    expect(nameMatch('OLUWASEUN ADEBAYO', ['Seun Adebayo', 'Oluwaseun Adebayo']).result).toBe('match');
  });
  it('forgives a one-letter spelling slip in a long name, not in a short one', () => {
    expect(nameMatch('ADEBAYOO JOHN', ['John Adebayo']).result).toBe('match');
    expect(nameMatch('JON ADE', ['John Ade']).result).toBe('review');
  });
  it('matches a business name without the company words', () => {
    expect(nameMatch('BRIGHT SPARKS ELECTRICAL ENTERPRISES', ['Bright Sparks Electrical Ltd']).result).toBe('match');
  });
  it('sends a different person, or one shared word, to review', () => {
    expect(nameMatch('CHIOMA OKAFOR', ['John Adebayo']).result).toBe('review');
    expect(nameMatch('JOHN OKAFOR', ['John Adebayo']).result).toBe('review');
    expect(nameMatch('', ['John Adebayo']).result).toBe('review');
    expect(nameMatch('JOHN ADEBAYO', []).result).toBe('review');
  });
  it('removes accents and punctuation', () => {
    expect(normalizeName("Ọlá-Tunde O'Brien")).toBe('OLA TUNDE O BRIEN');
  });
});

describe('bank search', () => {
  const banks = [
    { code: '058', name: 'Guaranty Trust Bank' },
    { code: '011', name: 'First Bank of Nigeria' },
    { code: '033', name: 'United Bank For Africa' },
    { code: '044', name: 'Access Bank' },
    { code: '063', name: 'Access Bank (Diamond)' },
    { code: '305', name: 'Paycom' },
  ];
  it('finds a bank by the short names people type', () => {
    expect(findBanks(banks, 'gtb')[0]?.code).toBe('058');
    expect(findBanks(banks, 'uba')[0]?.code).toBe('033');
    expect(findBanks(banks, 'fbn')[0]?.code).toBe('011');
    expect(findBanks(banks, 'opay')[0]?.code).toBe('305');
    expect(findBanks(banks, 'first bank')[0]?.code).toBe('011');
  });
  it('puts the plain bank before a variant, and finds nothing for nonsense', () => {
    expect(findBanks(banks, 'access').map((b) => b.code)).toEqual(['044', '063']);
    expect(findBanks(banks, 'zzzz')).toEqual([]);
    expect(findBanks(banks, '  ')).toEqual([]);
  });
  it('adds the short names to the searchable text', () => {
    expect(bankSearchText('Guaranty Trust Bank')).toContain('GTB');
  });
});

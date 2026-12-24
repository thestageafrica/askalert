/** The system message posted after payment: "Visit booked", then "When:" and "Address:" lines. */
export function parseAddressCard(text: string): { title: string; rows: Array<{ label: string; value: string }> } | null {
  const match = /^Visit booked\nWhen: ([^\n]+)\nAddress: ([\s\S]+)$/.exec(text);
  if (!match) return null;
  return {
    title: 'Visit booked',
    rows: [
      { label: 'When', value: match[1] ?? '' },
      { label: 'Address', value: match[2] ?? '' },
    ],
  };
}

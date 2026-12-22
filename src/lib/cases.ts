export const ORIGINAL_CASES: string[] = [
  'replies in 3 to 5 business days but watches your story in 8 seconds',
  'makes you a playlist and it’s 40 minutes of whale sounds',
  'claps when the plane lands',
  'remembers your coffee order but not your birthday',
  'has a skincare routine longer than your relationship',
  'says “bestie” to the waiter',
  'asks ChatGPT what you meant by “ok”',
  'sends voice notes that need chapters',
  'lets you have the last fry, then brings it up for a week',
  'calls their houseplants “the kids”',
  'types with one finger, extremely confidently',
  'shows up early with snacks but has 2% battery forever',
  'has 14,000 unread emails and feels fine',
  'narrates their own cooking like a TV chef',
  'defends pineapple on pizza with a slideshow',
  'still uses their ex’s Netflix',
  'practices arguments in the shower and loses',
  'texts “on my way” from bed',
];

export function getCaseForRound(round: number): { index: number; text: string } {
  const index = ((round * 7) % ORIGINAL_CASES.length + ORIGINAL_CASES.length) % ORIGINAL_CASES.length;
  return { index, text: ORIGINAL_CASES[index] };
}

export function getVerdictLabel(avg: number): { label: string; emoji: string; tone: 'good' | 'mid' | 'bad' } {
  if (avg >= 8) {
    return { label: 'wife them up', emoji: '💍', tone: 'good' };
  }
  if (avg >= 5) {
    return { label: 'situationship material', emoji: '🫠', tone: 'mid' };
  }
  return { label: 'blocked and reported', emoji: '🚫', tone: 'bad' };
}

export function formatCode(code: string): string {
  const clean = code.replace(/\D/g, '').slice(0, 6);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

export function normalizeCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

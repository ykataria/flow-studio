// Flow's built-in voices, as listed in its picker on 2026-12-25.
export type Voice = {name: string; gender: 'male' | 'female' | 'any'; tone: string; pitch: 'low' | 'mid-low' | 'mid' | 'mid-high' | 'high'};
const v = (name: string, gender: Voice['gender'], tone: string, pitch: Voice['pitch']): Voice => ({name, gender, tone, pitch});
export const VOICES: Voice[] = [
  v('Achernar', 'female', 'soft', 'high'), v('Achird', 'male', 'friendly', 'mid'), v('Algenib', 'male', 'gravelly', 'low'), v('Algieba', 'male', 'easy-going', 'mid-low'),
  v('Alnilam', 'male', 'firm', 'mid-low'), v('Aoede', 'female', 'breezy', 'mid'), v('Autonoe', 'female', 'bright', 'mid'), v('Callirrhoe', 'female', 'easy-going', 'mid'),
  v('Charon', 'male', 'informative', 'low'), v('Despina', 'female', 'smooth', 'mid'), v('Enceladus', 'male', 'breathy', 'low'), v('Erinome', 'female', 'clear', 'mid'),
  v('Fenrir', 'male', 'excitable', 'mid-high'), v('Gacrux', 'female', 'mature', 'mid'), v('Iapetus', 'male', 'clear', 'mid-low'), v('Leda', 'female', 'youthful', 'mid-high'),
  v('Orus', 'male', 'firm', 'mid-low'), v('Puck', 'male', 'upbeat', 'mid'), v('Pulcherrima', 'any', 'forward', 'mid-high'), v('Rasalgethi', 'male', 'informative', 'mid'),
  v('Sadachbia', 'male', 'lively', 'low'), v('Sadaltager', 'male', 'knowledgeable', 'mid'), v('Schedar', 'male', 'even', 'mid-low'), v('Sulafat', 'female', 'warm', 'mid'),
  v('Umbriel', 'male', 'smooth', 'low'), v('Vindemiatrix', 'female', 'gentle', 'mid'), v('Zephyr', 'female', 'bright', 'mid-high'), v('Zubenelgenubi', 'male', 'casual', 'mid-low'),
];
export const TRAITS = {
  calm: ['easy-going', 'even', 'smooth', 'soft', 'gentle'], wise: ['knowledgeable', 'even', 'mature', 'informative'], warm: ['warm', 'friendly', 'easy-going', 'gentle'],
  heroic: ['firm', 'clear', 'forward'], fierce: ['gravelly', 'firm', 'forward'], old: ['gravelly', 'mature', 'knowledgeable'], young: ['youthful', 'excitable', 'upbeat', 'bright'],
  playful: ['upbeat', 'lively', 'casual', 'breezy'], villain: ['gravelly', 'breathy', 'smooth'], sorrowful: ['breathy', 'soft', 'gentle'], royal: ['firm', 'even', 'mature', 'clear'], narrator: ['informative', 'clear', 'even'],
  professional: ['informative', 'clear', 'knowledgeable', 'even'], energetic: ['excitable', 'upbeat', 'lively', 'bright'],
} as const;
export type Trait = keyof typeof TRAITS;
const PITCH = ['low', 'mid-low', 'mid', 'mid-high', 'high'];

/** Rank base voices for a character. Earlier traits count more. Based on Flow's labels only, so always audition. */
export const suggest = (gender: Voice['gender'], traits: Trait[], pitch?: Voice['pitch'], taken: string[] = []) =>
  VOICES.filter((x) => gender === 'any' || x.gender === gender || x.gender === 'any').map((x) => {
    const hits = traits.filter((t) => (TRAITS[t] as readonly string[]).includes(x.tone));
    let score = traits.reduce((n, t, i) => { const at = (TRAITS[t] as readonly string[]).indexOf(x.tone); return at < 0 ? n : n + (4 - at * 0.5) / (i + 1); }, 0);
    if (pitch) score += 2 - Math.abs(PITCH.indexOf(x.pitch) - PITCH.indexOf(pitch));
    if (taken.includes(x.name)) score -= 3; // two characters should not sound the same
    return {...x, score, why: `${x.gender}, ${x.tone}, ${x.pitch} pitch${hits.length ? `; fits ${hits.join(', ')}` : ''}${taken.includes(x.name) ? '; already used by another character' : ''}`};
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

export const slug = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** mira-voice, mira-angry: always the script's character name, then the style. */
export const voiceName = (character: string, style = 'voice') => {
  const c = slug(character), s = slug(style);
  if (!c || !s) throw new Error('Character and style names need English letters or digits, for example "Mira" and "angry".');
  return `${c}-${s}`;
};

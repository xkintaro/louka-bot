import { messages } from '../../messages.js';
import { readFileSync } from 'node:fs';

// Keep circumflexes significant; İ/I casing follows Turkish rather than English.
export function normalizeWord(content: string): string | null {
  const word = content.trim().normalize('NFC').toLocaleLowerCase('tr-TR');
  return /^[a-zçğıöşüâîû]+$/.test(word) && !/[qwx]/.test(word) && word.length <= 100 ? word : null;
}

export function parseDictionary(source: string): ReadonlySet<string> {
  const words = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry || entry.startsWith('#') || /\b(?:Prop|Abbr|Abbreviation|Dummy|Ext)\b/.test(entry)) continue;
    const lemma = /^(\S+)(?:\s+\[.*\])?$/.exec(entry)?.[1];
    if (!lemma) continue;
    // Proper-name dictionaries are deliberately not included. Also reject capitalized entries.
    if (lemma !== lemma.toLocaleLowerCase('tr-TR')) continue;
    const word = normalizeWord(lemma);
    if (word) words.add(word);
  }
  return words;
}

let dictionary: ReadonlySet<string> | undefined;
export function loadDictionary(): ReadonlySet<string> {
  if (!dictionary) {
    const words = parseDictionary(readFileSync(new URL('../../../assets/word-chain/master-dictionary.dict', import.meta.url), 'utf8'));
    if (words.size < 10000) throw new Error(messages.errors.dictionaryInvalid);
    dictionary = words;
  }
  return dictionary;
}

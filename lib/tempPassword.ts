// Readable one-time passwords for new accounts and password resets, e.g.
// "mint-otter-lamp-42". Three words from 128 plus two digits is ~27 bits: fine for
// a password that must be replaced at first sign-in, with sign-in lock-out behind it.

import 'server-only'
import { randomInt } from 'crypto'

const WORDS = [
  'amber', 'apple', 'arch', 'aspen', 'badge', 'basil', 'beach', 'bell', 'berry', 'birch', 'bloom', 'board',
  'brook', 'cabin', 'candle', 'canyon', 'cedar', 'chalk', 'cherry', 'cliff', 'cloud', 'clover', 'coast', 'comet',
  'coral', 'cove', 'crane', 'creek', 'daisy', 'delta', 'dune', 'eagle', 'ember', 'fern', 'field', 'finch',
  'flame', 'flint', 'forest', 'fox', 'frost', 'garden', 'ginger', 'glade', 'grape', 'harbor', 'hazel', 'heron',
  'hill', 'honey', 'island', 'ivy', 'jade', 'jasper', 'kelp', 'kite', 'lagoon', 'lake', 'lamp', 'lark',
  'lemon', 'lily', 'lotus', 'maple', 'marble', 'meadow', 'melon', 'mint', 'moon', 'moss', 'native', 'nectar',
  'oak', 'ocean', 'olive', 'orbit', 'otter', 'owl', 'palm', 'peach', 'pearl', 'pebble', 'pepper', 'pine',
  'plum', 'pond', 'poppy', 'prairie', 'quartz', 'quill', 'rain', 'raven', 'reef', 'ridge', 'river', 'robin',
  'rose', 'sage', 'sand', 'shell', 'sky', 'slate', 'snow', 'spark', 'spruce', 'star', 'stone', 'storm',
  'summit', 'sun', 'surf', 'swan', 'thistle', 'tide', 'tiger', 'trail', 'tulip', 'valley', 'violet', 'wave',
  'willow', 'wind', 'wren', 'yarrow', 'zebra', 'zest', 'acorn', 'breeze',
]

export function generateTempPassword(): string {
  const words = Array.from({ length: 3 }, () => WORDS[randomInt(WORDS.length)])
  const digits = String(randomInt(100)).padStart(2, '0')
  return `${words.join('-')}-${digits}`
}

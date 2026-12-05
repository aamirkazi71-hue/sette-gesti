// The seven gestures. Everything the scene and the interface know about a
// step lives here, so 3D, copy and pricing stay in sync.

export const BASE_PRICE = 2.0 // glass & ritual

export const STEPS = [
  {
    key: 'ice',
    label: 'Ice',
    word: 'on ice',
    wordColor: '#a3b0b2',
    verb: 'Drop ice',
    price: 0.3,
    spec: '3 cubes · 120 g · −18 °C',
    desc: 'Slow-frozen, crystal clear, so every layer reads through the glass.',
    icon: 'ice',
  },
  {
    key: 'milk',
    label: 'Milk',
    word: 'milk',
    wordColor: '#b9b2a6',
    verb: 'Pour milk',
    price: 1.2,
    spec: 'Whole milk · 220 ml · 4 °C',
    desc: 'Cold, unhurried, poured over the ice until it just clears the cubes.',
    icon: 'drop',
  },
  {
    key: 'matcha',
    label: 'Matcha',
    word: 'matcha',
    wordColor: '#aebb84',
    verb: 'Pour matcha',
    price: 1.4,
    spec: 'Ceremonial · Uji · 2 g in 30 ml',
    desc: 'Whisked cold and poured from height, so it sinks through the milk in ribbons.',
    icon: 'leaf',
  },
  {
    key: 'espresso',
    label: 'Espresso',
    word: 'espresso',
    wordColor: '#8f8076',
    verb: 'Pull espresso',
    price: 1.5,
    spec: 'Double ristretto · 40 ml · 92 °C',
    desc: 'Pulled short and poured slow, so it marbles instead of sinking.',
    icon: 'bean',
  },
  {
    key: 'tiramisu',
    label: 'Tiramisu cream',
    word: 'tiramisu',
    wordColor: '#c9bfae',
    outlineOnly: true,
    verb: 'Spoon the cream',
    price: 1.6,
    spec: 'Mascarpone · 45 g · whipped',
    desc: 'Mascarpone whipped with a little sugar, laid on like a cloud.',
    icon: 'cream',
  },
  {
    key: 'powder',
    label: 'Matcha powder',
    word: 'matcha dust',
    wordColor: '#a3b07a',
    verb: 'Sift matcha',
    price: 0.3,
    spec: 'Stone-milled · sifted · 1 g',
    desc: 'Sifted from height through a fine sieve, so it settles in an uneven veil.',
    icon: 'sieve',
  },
  {
    key: 'crumble',
    label: 'Pistachio crumble',
    word: 'the crunch',
    wordColor: '#aab489',
    verb: 'Scatter pistachio',
    altVerb: 'Finish without crumble',
    price: 0.7,
    spec: 'Toasted · hand-crushed · 8 g',
    desc: 'Toasted Sicilian pistachio, crushed by hand, for the final bite.',
    icon: 'crumble',
    optional: true,
  },
]

export const STEP_COUNT = STEPS.length // 7 pours; stop 7 = composed

// Options shown on the receipt. They feed straight back into the 3D drink.
export const SIZES = [
  { key: '12', label: '12 oz', delta: 0 },
  { key: '16', label: '16 oz', delta: 0.6 },
]
export const MILKS = [
  { key: 'whole', label: 'Whole', delta: 0, color: '#f3f0e8' },
  { key: 'oat', label: 'Oat', delta: 0.6, color: '#eee3cc' },
  { key: 'almond', label: 'Almond', delta: 0.6, color: '#f0e6d8' },
]
export const SWEETNESS = ['Light', 'Classic', 'Rich']
export const EXTRA_SHOT = 1.0

export const ORDER_NO = 3753

export function money(v) {
  const s = v.toFixed(2).split('.')
  return { whole: s[0], cents: s[1] }
}

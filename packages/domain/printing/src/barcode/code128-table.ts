/**
 * The Code 128 symbol table.
 *
 * One hundred and seven patterns of six elements each: a bar, a space, a bar, a
 * space, a bar, a space, where an upper-case letter is a bar and a lower-case
 * letter a space, and the letter itself is the element's width in modules
 * (a = 1, b = 2, c = 3, d = 4). Every symbol is exactly eleven modules wide, which
 * is what makes the code self-clocking: a reader that has found two bars knows
 * where the next one starts.
 *
 * The table is the standard's, not an approximation. It is checked against an
 * independent implementation in `code128.test.ts` rather than trusted: a single
 * wrong row produces a label that looks like a barcode and scans as the wrong
 * number, which is the worst failure this feature could ship.
 */
export const CODE128_PATTERNS: readonly string[] = [
  'BaBbBb', 'BbBaBb', 'BbBbBa', 'AbAbBc',
  'AbAcBb', 'AcAbBb', 'AbBbAc', 'AbBcAb',
  'AcBbAb', 'BbAbAc', 'BbAcAb', 'BcAbAb',
  'AaBbCb', 'AbBaCb', 'AbBbCa', 'AaCbBb',
  'AbCaBb', 'AbCbBa', 'BbCbAa', 'BbAaCb',
  'BbAbCa', 'BaCbAb', 'BbCaAb', 'CaBaCa',
  'CaAbBb', 'CbAaBb', 'CbAbBa', 'CaBbAb',
  'CbBaAb', 'CbBbAa', 'BaBaBc', 'BaBcBa',
  'BcBaBa', 'AaAcBc', 'AcAaBc', 'AcAcBa',
  'AaBcAc', 'AcBaAc', 'AcBcAa', 'BaAcAc',
  'BcAaAc', 'BcAcAa', 'AaBaCc', 'AaBcCa',
  'AcBaCa', 'AaCaBc', 'AaCcBa', 'AcCaBa',
  'CaCaBa', 'BaAcCa', 'BcAaCa', 'BaCaAc',
  'BaCcAa', 'BaCaCa', 'CaAaBc', 'CaAcBa',
  'CcAaBa', 'CaBaAc', 'CaBcAa', 'CcBaAa',
  'CaDaAa', 'BbAdAa', 'DcAaAa', 'AaAbBd',
  'AaAdBb', 'AbAaBd', 'AbAdBa', 'AdAaBb',
  'AdAbBa', 'AaBbAd', 'AaBdAb', 'AbBaAd',
  'AbBdAa', 'AdBaAb', 'AdBbAa', 'BdAbAa',
  'BbAaAd', 'DaCaAa', 'BdAaAb', 'AcDaAa',
  'AaAbDb', 'AbAaDb', 'AbAbDa', 'AaDbAb',
  'AbDaAb', 'AbDbAa', 'DaAbAb', 'DbAaAb',
  'DbAbAa', 'BaBaDa', 'BaDaBa', 'DaBaBa',
  'AaAaDc', 'AaAcDa', 'AcAaDa', 'AaDaAc',
  'AaDcAa', 'DaAaAc', 'DaAcAa', 'AaCaDa',
  'AaDaCa', 'CaAaDa', 'DaAaCa', 'BaAdAb',
  'BaAbAd', 'BaAbCb', 'BcCaAaB',
];

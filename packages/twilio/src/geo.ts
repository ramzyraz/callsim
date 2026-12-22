const PREFIXES: [string, string][] = [
  ['+353', 'IE'], ['+358', 'FI'], ['+354', 'IS'], ['+351', 'PT'], ['+352', 'LU'], ['+420', 'CZ'], ['+48', 'PL'], ['+49', 'DE'], ['+47', 'NO'], ['+46', 'SE'], ['+45', 'DK'], ['+44', 'GB'], ['+43', 'AT'], ['+41', 'CH'], ['+39', 'IT'], ['+34', 'ES'], ['+33', 'FR'], ['+32', 'BE'], ['+31', 'NL'], ['+61', 'AU'], ['+1', 'US'],
];

export function countryOf(number: string): string {
  for (const [prefix, country] of PREFIXES) if (number.startsWith(prefix)) return country;
  return '';
}

export function geoParams(from: string, to: string): Record<string, string> {
  const out: Record<string, string> = {};
  const sides: [string, string][] = [['From', from], ['Caller', from], ['To', to], ['Called', to]];
  for (const [side, number] of sides) {
    out[`${side}Country`] = countryOf(number);
    out[`${side}State`] = '';
    out[`${side}City`] = '';
    out[`${side}Zip`] = '';
  }
  return out;
}

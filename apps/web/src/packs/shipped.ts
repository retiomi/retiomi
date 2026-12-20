// The packs this repository ships (spec D2): the five phase 1 location packs and the region packs that carry only tax
// rules. Used when the pack host serves no /packs/index.json (the proxy discovers the directory and serves one; a
// static host does not), so this list is the start-up default and must name every pack under packs/.
export const SHIPPED_PACK_IDS: readonly string[] = [
  'us',
  'us/ak',
  'us/ca',
  'us/ca/fremont',
  'us/ca/san-jose',
  'us/ca/sf-bay-area',
  'us/fl',
  'us/fl/miami',
  'us/fl/orlando',
  'us/fl/tampa',
  'us/nh',
  'us/nv',
  'us/sd',
  'us/tn',
  'us/tx',
  'us/wa',
  'us/wy',
];

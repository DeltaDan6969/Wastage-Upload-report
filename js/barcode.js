// Product numbers for shelf labels: checks EAN-13 / EAN-8 / UPC-A numbers, and draws them as a QR code (or barcode) in SVG.
// UPC-A (12 digits) is kept as EAN-13 with a leading 0.

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** The check digit for the digits before it. */
export function checkDigit(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const fromRight = data.length - i;          // 1 = the digit next to the check digit
    sum += Number(data[i]) * (fromRight % 2 === 1 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

/** "" for no barcode, the 8 or 13 digits to print, or null if it isn't a valid barcode. */
export function cleanBarcode(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 12) d = '0' + d;
  if (d.length !== 8 && d.length !== 13) return null;
  return checkDigit(d.slice(0, -1)) === d.slice(-1) ? d : null;
}

/** The bar pattern ('1' = bar) for 8 or 13 valid digits. */
function pattern(d) {
  if (d.length === 8) {
    return '101' + [...d.slice(0, 4)].map((c) => L[c]).join('') + '01010' + [...d.slice(4)].map((c) => R[c]).join('') + '101';
  }
  const par = PARITY[d[0]];
  const left = [...d.slice(1, 7)].map((c, i) => (par[i] === 'L' ? L : G)[c]).join('');
  const right = [...d.slice(7)].map((c) => R[c]).join('');
  return '101' + left + '01010' + right + '101';
}

/**
 * An SVG of the bars only (no digits), `module` mm per bar unit and `height` mm tall.
 * Returns null for a barcode that isn't valid.
 */
export function barcodeSvg(digits, module = 0.24, height = 4.6) {
  const d = cleanBarcode(digits);
  if (!d) return null;
  const p = pattern(d);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${p.length} 10`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('width', `${(p.length * module).toFixed(3)}mm`);
  svg.setAttribute('height', `${height}mm`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  let x = 0;
  while (x < p.length) {
    if (p[x] === '1') {
      let w = 1; while (p[x + w] === '1') w++;
      const r = document.createElementNS(ns, 'rect');
      r.setAttribute('x', x); r.setAttribute('y', 0); r.setAttribute('width', w); r.setAttribute('height', 10);
      svg.append(r); x += w;
    } else x++;
  }
  return svg;
}

/**
 * A QR code SVG holding `text`, `size` mm square, black on white. Uses qrcode-generator (vendor/qrcode, MIT),
 * loaded as a plain script before this module. Medium error correction, so a scuffed label still scans.
 */
export function qrSvg(text, size = 11) {
  if (!text || typeof window.qrcode !== 'function') return null;
  const q = window.qrcode(0, 'M');
  q.addData(String(text));
  q.make();
  const n = q.getModuleCount();
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('width', `${size}mm`); svg.setAttribute('height', `${size}mm`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      let w = 1; while (c + w < n && q.isDark(r, c + w)) w++;
      d += `M${c} ${r}h${w}v1h-${w}z`; c += w - 1;
    }
  }
  const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

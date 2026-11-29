/** Read .cube 3D LUT files into the compact form stored in projects. */
export function parseCube(text: string): { size: number; data: string } {
  let size = 0;
  const min = [0, 0, 0];
  const max = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('TITLE')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (parts[0] === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported');
    else if (parts[0] === 'DOMAIN_MIN') parts.slice(1, 4).forEach((v, i) => (min[i] = Number(v)));
    else if (parts[0] === 'DOMAIN_MAX') parts.slice(1, 4).forEach((v, i) => (max[i] = Number(v)));
    else if (/^[-+.\d]/.test(line)) values.push(...parts.slice(0, 3).map(Number));
  }
  if (!Number.isInteger(size) || size < 2 || size > 65) throw new Error('Not a 3D .cube file (size 2 to 65)');
  if (values.length !== size ** 3 * 3 || values.some((v) => !Number.isFinite(v))) throw new Error(`Expected ${size ** 3} RGB rows`);
  const bytes = Uint8Array.from(values, (v, i) => {
    const c = i % 3;
    return Math.round(Math.max(0, Math.min(1, (v - min[c]!) / (max[c]! - min[c]! || 1))) * 255);
  });
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { size, data: btoa(bin) };
}

export const lutBytes = (data: string): Uint8Array => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

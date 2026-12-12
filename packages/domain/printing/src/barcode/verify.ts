/**
 * Prints the module pattern of a few codes so it can be compared with an
 * independent barcode implementation.
 * Run with: npx vite-node packages/domain/printing/src/barcode/verify.ts
 */
import { encodeBarcode } from './index';

for (const sample of ['TEA-250', 'A000001', '6221031001234', '12345670']) {
  const encoded = encodeBarcode(sample);
  console.log(`${sample} ${encoded.symbology} ${encoded.modules.map((m) => (m ? '1' : '0')).join('')}`);
}

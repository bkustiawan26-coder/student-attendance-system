import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { db } from '../src/core/db';
import { studentQrPayload } from '../src/services/attendance';
import { world } from './helpers';

describe('QR card payload', () => {
  it('encodes a student card that the camera decoder reads back exactly', async () => {
    const w = await world();
    const payload = await studentQrPayload((await db.students.get(w.studentsA[0]))!, (await db.schools.get(w.schoolId))!);
    const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const scale = 6;
    const margin = 4;
    const size = (n + margin * 2) * scale;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!qr.modules.get(y, x)) continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const i = (((y + margin) * scale + dy) * size + (x + margin) * scale + dx) * 4;
            data[i] = data[i + 1] = data[i + 2] = 0;
          }
        }
      }
    }
    const decoded = jsQR(data, size, size);
    expect(decoded?.data).toBe(payload);
  });
});

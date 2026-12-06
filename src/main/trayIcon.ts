// Menu bar icon: a small eighth note, drawn in code so there is no image file to ship.
// It is a macOS "template" image (black + transparency); the system recolours it for light and dark menu bars.
import { nativeImage, type NativeImage } from "electron";

/** Coverage (0..1) of the note at a point in a 16×16 design grid */
function coverage(x: number, y: number): number {
    // note head: tilted ellipse centred at (6, 12)
    const dx = x - 6;
    const dy = y - 12;
    const a = -0.45; // tilt
    const u = dx * Math.cos(a) - dy * Math.sin(a);
    const v = dx * Math.sin(a) + dy * Math.cos(a);
    if ((u / 3.3) ** 2 + (v / 2.3) ** 2 <= 1) return 1;
    // stem on the right side of the head
    if (x >= 8.4 && x <= 9.8 && y >= 2 && y <= 11.5) return 1;
    // flag: a curved band from the top of the stem down to the right
    if (x >= 9.8 && y >= 2 && y <= 9) {
        const t = (y - 2) / 7; // 0 at the top, 1 at the bottom
        const outer = 9.8 + 4.2 * Math.sin(t * Math.PI * 0.85);
        const inner = outer - 1.6 - 1.2 * (1 - t);
        if (x <= outer && x >= inner) return 1;
    }
    return 0;
}

function bitmap(size: number): Buffer {
    const buf = Buffer.alloc(size * size * 4); // BGRA
    const scale = 16 / size;
    const samples = 4;
    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            let hit = 0;
            for (let sy = 0; sy < samples; sy++) {
                for (let sx = 0; sx < samples; sx++) {
                    hit += coverage((px + (sx + 0.5) / samples) * scale, (py + (sy + 0.5) / samples) * scale);
                }
            }
            const alpha = Math.round((hit / (samples * samples)) * 255);
            buf[(py * size + px) * 4 + 3] = alpha; // colour stays black
        }
    }
    return buf;
}

export function createTrayIcon(): NativeImage {
    const image = nativeImage.createFromBitmap(bitmap(16), { width: 16, height: 16, scaleFactor: 1 });
    image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: bitmap(32) });
    image.setTemplateImage(true);
    return image;
}

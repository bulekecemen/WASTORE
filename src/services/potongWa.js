/** Potong gambar chat WhatsApp tiruan: latarnya dijadikan transparan dan tepi kosongnya dibuang, supaya besar saat jadi stiker. */
import { loadCanvas } from './canvas.js';

export async function cariGambarWa(image) {
  const canvasLib = await loadCanvas();
  if (!canvasLib) return image;
  try {
    const source = await canvasLib.loadImage(image);
    const canvas = canvasLib.createCanvas(source.width, source.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const { data, width, height } = pixels;
    const back = [data[0], data[1], data[2]];
    const box = [width, height, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const far = Math.abs(data[i] - back[0]) + Math.abs(data[i + 1] - back[1]) + Math.abs(data[i + 2] - back[2]);
      if (far <= 8) {
        data[i + 3] = 0;
        continue;
      }
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      if (x < box[0]) box[0] = x;
      if (x > box[2]) box[2] = x;
      if (y < box[1]) box[1] = y;
      if (y > box[3]) box[3] = y;
    }
    if (box[2] <= box[0] || box[3] <= box[1]) return image;
    ctx.putImageData(pixels, 0, 0);
    const pad = 12;
    const out = canvasLib.createCanvas(box[2] - box[0] + pad * 2, box[3] - box[1] + pad * 2);
    out.getContext('2d').drawImage(canvas, pad - box[0], pad - box[1]);
    return out.encode('png');
  } catch {
    return image;
  }
}

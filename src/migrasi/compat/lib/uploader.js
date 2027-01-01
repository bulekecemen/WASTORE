async function uploadImage(buffer, filename = 'image.jpg') {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Buffer gambar tidak valid');
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('fileToUpload', new Blob([buffer]), filename);
  try {
    const response = await fetch('https://catbox.moe/user/api.php', { method: 'POST', body: form, signal: AbortSignal.timeout(45000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = (await response.text()).trim();
    if (!/^https?:\/\//i.test(text)) throw new Error('respons tidak berisi link');
    return text;
  } catch (error) {
    throw new Error(`Upload gagal: ${error.message}`);
  }
}

const uploadToTelegraph = uploadImage;
const uploadToCatbox = uploadImage;

export { uploadImage, uploadToTelegraph, uploadToCatbox };

// Shrinks phone photos before upload so visits save quickly and take less space.
const MAX_SIDE = 1600;

async function shrink(file) {
  if (!file.type.startsWith('image/') || file.size < 400 * 1024) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
}

document.addEventListener('change', async (e) => {
  const input = e.target;
  if (!input.matches('input[type=file][data-shrink]') || !input.files.length) return;
  try {
    const small = await shrink(input.files[0]);
    if (small !== input.files[0]) {
      const dt = new DataTransfer();
      dt.items.add(small);
      input.files = dt.files;
    }
  } catch {
    // Keep the original photo.
  }
});

// Leave out empty photo boxes so the visit form posts only real photos.
document.addEventListener('submit', (e) => {
  for (const input of e.target.querySelectorAll('input[type=file]')) {
    if (!input.files.length) input.disabled = true;
  }
});
// Turn them back on if the person comes back to the page.
window.addEventListener('pageshow', () => {
  for (const input of document.querySelectorAll('input[type=file]:disabled')) input.disabled = false;
});

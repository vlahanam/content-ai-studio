const maxPhotoBytes = 300 * 1024 * 1024;

export class PhotoZipError extends Error {}

export async function createPhotoZip(photos, signal) {
  const { Zip, ZipDeflate } = await import('./fflate.js');
  const chunks = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  let bytes = 0;

  try {
    for (const { url, number } of photos) {
      const response = await fetch(url, { signal });
      const disposition = response.headers.get('content-disposition');
      const extension = disposition?.match(/filename="content-ai-studio\.([a-z0-9]+)"$/)?.[1];
      if (!response.ok || !response.body || !extension || !response.headers.get('content-type')?.startsWith('image/')) {
        await response.body?.cancel();
        const message = response.status === 404
          ? 'Liên kết ảnh đã hết hạn. Hãy tìm lại nội dung.'
          : `Không thể tải ảnh ở tệp ${number}. Hãy thử lại.`;
        throw new PhotoZipError(message);
      }

      const entry = new ZipDeflate(`anh-${number}.${extension}`, { level: 1 });
      zip.add(entry);
      await response.body.pipeTo(new WritableStream({
        write(chunk) {
          bytes += chunk.byteLength;
          if (bytes > maxPhotoBytes) {
            throw new PhotoZipError('Tổng dung lượng ảnh vượt quá 300 MB. Hãy chọn ít ảnh hơn.');
          }
          entry.push(chunk);
        },
        close() {
          entry.push(new Uint8Array(), true);
        }
      }), { signal });
    }

    zip.end();
    return new Blob(chunks, { type: 'application/zip' });
  } catch (error) {
    zip.terminate();
    throw error;
  }
}

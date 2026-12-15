// Shrinks a photo in the browser to a smaller JPG copy (the original file is untouched). Used for the listings
// photo picker and for the photos Generate sends to the AI (Eryk, 15 Dec: full-size photos went over Vercel's
// 4.5 MB request limit). Falls back to the original file if the photo can't be decoded.
export async function compressImage(file: File, maxDimension = 1280, quality = 0.7): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/**
 * Compresses camera/gallery photos in the browser to ~200 KB JPEG data URLs
 * so patchy 3G uploads succeed reliably. Falls back gracefully if canvas fails.
 */
export async function compressPhotoFile(
  file: File,
  targetMaxBytes = 200 * 1024
): Promise<{ dataUrl: string; mimeType: string; byteSize: number }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read photo file."));
    reader.readAsDataURL(file);
  });

  if (typeof document === "undefined" || !file.type.startsWith("image/")) {
    return { dataUrl, mimeType: file.type || "image/jpeg", byteSize: file.size };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Invalid image"));
      el.src = dataUrl;
    });

    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { dataUrl, mimeType: file.type, byteSize: file.size };
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.78;
    let outUrl = canvas.toDataURL("image/jpeg", quality);
    let byteSize = Math.round(((outUrl.split(",")[1]?.length ?? 0) * 3) / 4);

    while (byteSize > targetMaxBytes && quality > 0.35) {
      quality -= 0.1;
      outUrl = canvas.toDataURL("image/jpeg", quality);
      byteSize = Math.round(((outUrl.split(",")[1]?.length ?? 0) * 3) / 4);
    }

    return { dataUrl: outUrl, mimeType: "image/jpeg", byteSize };
  } catch {
    return { dataUrl, mimeType: file.type || "image/jpeg", byteSize: file.size };
  }
}

/**
 * One upload path for every Spectral Media Store form (Spectral DB, Media
 * Library, Spectral Video and Spectral Workspace). Uploading a video is a
 * content action: it moves no NXT or sats.
 */
export const MAX_SPECTRAL_VIDEO_BYTES = 200 * 1024 * 1024;

export class VideoUploadFailure extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface SpectralVideoUploadResult {
  success: true;
  videoId: string;
  record: any;
  spectral: any;
}

export function uploadSpectralVideo(
  file: File,
  fields: { title: string; description?: string; visibility?: "public" | "private" },
  onProgress?: (fraction: number) => void,
): Promise<SpectralVideoUploadResult> {
  if (file.size > MAX_SPECTRAL_VIDEO_BYTES) {
    return Promise.reject(new VideoUploadFailure("Video is larger than 200 MB", 413));
  }
  const form = new FormData();
  form.append("title", fields.title);
  if (fields.description) form.append("description", fields.description);
  form.append("visibility", fields.visibility ?? "public");
  // Fields first, so the server knows the title before the large file part.
  form.append("file", file);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/spectral-workspace/video");
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      const body = xhr.response ?? {};
      if (xhr.status >= 200 && xhr.status < 300 && body.success) return resolve(body);
      if (xhr.status === 401) return reject(new VideoUploadFailure("LOGIN_REQUIRED", 401));
      if (xhr.status === 429) return reject(new VideoUploadFailure("Too many uploads in a short time. Please wait a minute and try again.", 429));
      reject(new VideoUploadFailure(body.error || `Upload failed (HTTP ${xhr.status})`, xhr.status));
    };
    xhr.onerror = () => reject(new VideoUploadFailure(
      "The connection dropped before the upload finished. Nothing was saved; please check your connection and try again.", 0));
    xhr.onabort = () => reject(new VideoUploadFailure("Upload cancelled. Nothing was saved.", 0));
    xhr.send(form);
  });
}

/** Save bytes or text as a file in the browser. */
export function downloadFile(
  data: Uint8Array | string,
  fileName: string,
  mimeType: string,
): void {
  const part: BlobPart = typeof data === "string" ? data : new Uint8Array(data);
  const blob = new Blob([part], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Keep the blob URL alive long enough for slower browsers to start saving.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

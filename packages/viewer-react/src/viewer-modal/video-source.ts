/** The type of a recording from its signed URL, which decides which player loads it. */
export function videoSourceType(source: string | null | undefined): string {
  if (!source) return "video/webm";
  const url = source.startsWith("blob:") ? null : new URL(source, window.location.href);
  const responseContentType = url?.searchParams.get("response-content-type")?.toLowerCase();
  if (responseContentType?.includes("video/mp4")) return "video/mp4";
  if (responseContentType?.includes("mpegurl")) return "application/x-mpegURL";
  if (responseContentType?.includes("dash+xml")) return "application/dash+xml";

  const pathname = url?.pathname.toLowerCase() ?? "";
  if (pathname.endsWith(".mp4")) return "video/mp4";
  if (pathname.endsWith(".m3u8")) return "application/x-mpegURL";
  if (pathname.endsWith(".mpd")) return "application/dash+xml";
  return "video/webm";
}

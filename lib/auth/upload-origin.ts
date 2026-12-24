import { ItemError } from "@/lib/items/model";

export function requireSameOriginUpload(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const url = new URL(request.url);
  // The dev server may normalize 127.0.0.1 to localhost when it constructs the request URL.
  const addressedOrigin = `${url.protocol}//${request.headers.get("host")}`;
  if ((site && site !== "same-origin" && site !== "none") || (origin && origin !== url.origin && origin !== addressedOrigin)) {
    throw new ItemError("Upload files from this dashboard.", 403);
  }
}

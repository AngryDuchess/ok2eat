// Who may use /review. With REVIEW_TOKEN set (web/.env.local) a request needs that token,
// in the x-review-token header or, for photos shown by <img>, the `token` query parameter;
// without it, only requests to localhost are allowed, so a phone on the LAN can scan but
// can't review.
export function reviewer(request: Request): boolean {
  const token = process.env.REVIEW_TOKEN;
  if (token) {
    return (request.headers.get("x-review-token") ?? new URL(request.url).searchParams.get("token")) === token;
  }
  const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "");
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

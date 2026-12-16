// GET /api/health: the container healthcheck (infra/compose.prod.yaml, issue 1306). It answers
// from this process only, never from the backend or a page render, so a slow backend or a busy
// render queue cannot mark a working server unhealthy. The deploy's smoke test checks pages.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response("ok", {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

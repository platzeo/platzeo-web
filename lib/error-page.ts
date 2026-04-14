/**
 * Renders an HTML 500 error page for non-HTML API routes (pkpass downloads,
 * redirects, etc.) whose failures would otherwise show a blank browser tab.
 */
export function errorHtmlResponse(
  opts: { status?: number; title?: string; message?: string; detail?: string } = {},
): Response {
  const status = opts.status ?? 500;
  const title = opts.title ?? "Etwas ist schiefgelaufen";
  const message =
    opts.message ??
    "Beim Verarbeiten Ihrer Anfrage ist ein Fehler aufgetreten. Bitte versuchen Sie es sp\u00e4ter erneut.";
  const detail = opts.detail
    ? `<pre style="margin:24px 0 0;padding:16px;background:#f4f4f2;border-radius:8px;font-size:12px;color:#555;overflow:auto;white-space:pre-wrap;word-break:break-word;">${escapeHtml(opts.detail)}</pre>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} \u2013 platzeo</title>
<style>
  html,body{margin:0;padding:0;background:#eceae4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a;}
  .wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:32px;}
  .card{background:#fff;max-width:520px;width:100%;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.06);padding:40px;}
  .status{font-size:12px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#6b6b6b;margin:0 0 12px;}
  h1{margin:0 0 12px;font-size:24px;font-weight:600;color:#14422b;line-height:1.3;}
  p{margin:0 0 8px;font-size:15px;line-height:1.6;color:#4a4a4a;}
  a.btn{display:inline-block;margin-top:20px;padding:10px 22px;background:#14422b;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;}
</style>
</head>
<body>
<div class="wrap"><div class="card">
  <p class="status">Fehler ${status}</p>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
  ${detail}
  <a class="btn" href="javascript:history.back()">Zur\u00fcck</a>
</div></div>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

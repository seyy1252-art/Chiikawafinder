// Vercel 서버리스 함수: GET /api/image-proxy?url=https://...
// 구글 슬라이드·문서 등에서 복사한 이미지는 클립보드에 파일이 아니라 <img src="https://..."> 주소만 들어 있다.
// 브라우저는 다른 사이트 이미지를 CORS 때문에 직접 읽지 못하므로, 서버가 대신 받아서 그대로 돌려준다.
// 이미지(content-type image/*)만, 8MB 이하만 허용한다.

const MAX_BYTES = 8 * 1024 * 1024;

function allowed(u) {
  let url;
  try { url = new URL(u); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const h = url.hostname.toLowerCase();
  // 내부 주소 차단 (localhost, IP 주소 직접 입력)
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return null;
  if (/^[\d.]+$/.test(h) || h.includes(":")) return null;
  return url;
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const url = allowed(String(req.query.url || ""));
  if (!url) return res.status(400).json({ error: "https 이미지 주소만 가능해요" });

  try {
    const r = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (Chiikawafinder image paste)", Accept: "image/*" },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return res.status(502).json({ error: `원본 서버 응답 ${r.status}` });
    const type = (r.headers.get("content-type") || "").split(";")[0].trim();
    if (!type.startsWith("image/")) return res.status(415).json({ error: "이미지가 아니에요" });
    const len = Number(r.headers.get("content-length") || 0);
    if (len > MAX_BYTES) return res.status(413).json({ error: "이미지가 너무 커요" });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) return res.status(413).json({ error: "이미지가 너무 커요" });
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).json({ error: "이미지를 가져오지 못했어요" });
  }
}

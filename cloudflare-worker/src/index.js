const ALLOWED_ORIGINS = new Set([
  "https://kids-home-tv.web.app",
  "https://kids-home-tv.firebaseapp.com"
]);

const AGE_LABELS = {
  "0-3": "0–3 tuổi (mầm non)",
  "4-6": "4–6 tuổi (mẫu giáo)",
  "7-9": "7–9 tuổi (tiểu học nhỏ)",
  "10-12": "10–12 tuổi (tiểu học lớn)",
  "13+": "13–17 tuổi (thiếu niên)",
  "adult": "người trưởng thành (18 tuổi trở lên)"
};

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://kids-home-tv.web.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) }
  });
}


async function verifyFirebaseToken(request, env) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer ([A-Za-z0-9._-]+)$/);
  if (!match) return null;
  const apiKey = env.FIREBASE_WEB_API_KEY;
  if (!apiKey) throw new Error("Worker thiếu FIREBASE_WEB_API_KEY.");
  const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: match[1] }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const data = await response.json();
  const user = data.users && data.users[0];
  if (!user || !user.localId || user.disabled) return null;
  return user.localId;
}

async function rateLimited(uid) {
  // Best-effort per-Cloudflare-location limit; not a globally shared quota.
  const key = new Request("https://khtv-rate-limit.invalid/" + encodeURIComponent(uid));
  const cache = caches.default;
  const prior = await cache.match(key);
  const now = Date.now();
  let state = prior ? await prior.json() : { start: now, count: 0 };
  if (now - state.start >= 60000) state = { start: now, count: 0 };
  state.count += 1;
  await cache.put(key, new Response(JSON.stringify(state), {
    headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" }
  }));
  return state.count > 10;
}

function validVideo(v) {
  return v && /^[A-Za-z0-9_-]{11}$/.test(String(v.id || "")) &&
    typeof v.title === "string" && v.title.length <= 300 &&
    typeof v.channel === "string" && v.channel.length <= 200 &&
    typeof v.thumb === "string" && v.thumb.length <= 1000 &&
    /^https:\/\/(i\.ytimg\.com|img\.youtube\.com)\//.test(v.thumb);
}

async function moderateOne(video, age, env) {
  const imageResponse = await fetch(video.thumb, { signal: AbortSignal.timeout(8000) });
  if (!imageResponse.ok) throw new Error("Không tải được ảnh thumbnail");
  const contentType = imageResponse.headers.get("content-type") || "";
  if (!contentType.startsWith("image/")) throw new Error("Thumbnail không phải ảnh");
  const bytes = new Uint8Array(await imageResponse.arrayBuffer());
  if (bytes.byteLength > 2_000_000) throw new Error("Thumbnail quá lớn");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const base64 = btoa(binary);
  const audienceRules = age === "adult"
    ? "Đây là hồ sơ người trưởng thành 18+. Có thể chấp nhận chủ đề, ngôn ngữ và bối cảnh dành cho người lớn ở mức không đồ họa. Vẫn PHẢI từ chối nội dung khiêu dâm/tình dục lộ liễu, khỏa thân rõ ràng, bạo lực đồ họa/đẫm máu, cổ súy tự hại, hướng dẫn chế tạo hoặc sử dụng vũ khí/chất cấm, cờ bạc bất hợp pháp, thù ghét/đe dọa, lừa đảo hoặc thử thách nguy hiểm. Không tự động chặn chỉ vì chủ đề trưởng thành."
    : "Đây là hồ sơ trẻ em/thiếu niên. Từ chối nội dung tình dục/gợi dục, khỏa thân, bạo lực/đẫm máu, kinh dị/đe dọa, tự hại, chất gây nghiện, cờ bạc, thử thách nguy hiểm, ngôn ngữ thù ghét, nội dung người lớn hoặc hình ảnh gây ám ảnh. Với trẻ nhỏ, áp dụng tiêu chuẩn nghiêm ngặt hơn.";
  const prompt = `Bạn là bộ lọc phân loại an toàn video. Đánh giá video theo nhóm tuổi: ${AGE_LABELS[age]}.
Chỉ sử dụng tiêu đề, tên kênh và ảnh thumbnail. Không suy đoán nội dung không có bằng chứng.
${audienceRules}
Nếu thumbnail mơ hồ, gây sốc, hoặc không đủ căn cứ để xác định an toàn, hãy từ chối.
Trả về DUY NHẤT JSON hợp lệ theo cấu trúc:
{"approved":true|false,"riskLevel":"low|medium|high","categories":["..."],"reason":"lý do ngắn bằng tiếng Việt"}
Video:
Tiêu đề: ${video.title}
Kênh: ${video.channel}
Không được phê duyệt chỉ vì video có vẻ là hoạt hình.`;
  const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: contentType.split(";")[0], data: base64 } }] }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" }
    }),
    signal: AbortSignal.timeout(25000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Gemini API lỗi");
  const text = result.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  const parsed = JSON.parse(text);
  if (typeof parsed.approved !== "boolean") throw new Error("Gemini trả kết quả không hợp lệ");
  return {
    approved: parsed.approved && (age === "adult" ? ["low", "medium"].includes(parsed.riskLevel) : parsed.riskLevel === "low"),
    riskLevel: ["low", "medium", "high"].includes(parsed.riskLevel) ? parsed.riskLevel : "high",
    categories: Array.isArray(parsed.categories) ? parsed.categories.slice(0, 8).map(x => String(x).slice(0, 50)) : [],
    reason: String(parsed.reason || "Không đủ căn cứ xác nhận an toàn").slice(0, 300)
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);
    if (!ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403, origin);
    if (!env.GEMINI_API_KEY) return json({ error: "Chưa cấu hình GEMINI_API_KEY trên Cloudflare." }, 503, origin);
    try {
      const uid = await verifyFirebaseToken(request, env);
      if (!uid) return json({ error: "Firebase authentication required." }, 401, origin);
      if (await rateLimited(uid)) return json({ error: "Đã vượt giới hạn tạm thời. Hãy thử lại sau một phút." }, 429, origin);
      const rawBody = await request.text();
      if (rawBody.length > 30000) return json({ error: "Request quá lớn." }, 413, origin);
      const body = JSON.parse(rawBody);
      const age = String(body.ageProfile || "7-9");
      if (!AGE_LABELS[age]) return json({ error: "Nhóm tuổi không hợp lệ." }, 400, origin);
      if (!Array.isArray(body.videos) || body.videos.length < 1 || body.videos.length > 8) {
        return json({ error: "Mỗi lần chỉ kiểm duyệt từ 1 đến 8 video." }, 400, origin);
      }
      const results = await Promise.all(body.videos.map(async video => {
        if (!validVideo(video)) {
          return { id: String(video?.id || ""), approved: false, riskLevel: "high", reason: "Thông tin video không hợp lệ." };
        }
        try {
          const verdict = await moderateOne(video, age, env);
          return { id: video.id, ...verdict };
        } catch (error) {
          // Fail closed: AI error means this video is not approved or saved.
          return { id: video.id, approved: false, riskLevel: "high", reason: "Không kiểm duyệt được: " + String(error.message || error).slice(0, 180), unavailable: true };
        }
      }));
      return json({ results }, 200, origin);
    } catch (error) {
      return json({ error: String(error.message || error).slice(0, 300) }, 400, origin);
    }
  }
};

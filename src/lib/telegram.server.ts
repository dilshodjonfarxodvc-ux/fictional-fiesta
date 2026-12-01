export async function notifyTelegram(text: string) {
  const token = process.env["BOT_TOKEN"];
  const chat = process.env["CHAT_ID"];
  if (!token || !chat) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: "🔔 " + text }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// Best-effort per-IP limiter (per worker instance).
const buckets = new Map<string, number[]>();
export function tooMany(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear();
  return arr.length > limit;
}

export const clientIp = (req: Request) =>
  (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || "x";

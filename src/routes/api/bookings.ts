import { createFileRoute } from "@tanstack/react-router";
import { createHash, timingSafeEqual } from "crypto";
import { HALLS, HOURLY, clean, overlaps, validDate, validHours } from "@/lib/booking-rules";
import { clientIp, notifyTelegram, tooMany } from "@/lib/telegram.server";

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

function isAdmin(req: Request) {
  const key = process.env["ADMIN_KEY"];
  const got = req.headers.get("x-admin-key") ?? "";
  if (!key || !got) return false;
  return timingSafeEqual(createHash("sha256").update(key).digest(), createHash("sha256").update(got).digest());
}

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

type Row = { key: string; hall: string; date: string; start_hour: number | null; hours: number; name: string; phone: string; guests: number; total: number; text: string; created_at: string };
const toDto = (r: Row) => ({ hall: r.hall, date: r.date, name: r.name, phone: r.phone, start: r.start_hour, hours: r.hours, guests: r.guests, total: r.total, text: r.text, createdAt: r.created_at });

export const Route = createFileRoute("/api/bookings")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const all = new URL(request.url).searchParams.get("all");
        try {
          const sb = await db();
          if (all) {
            if (!isAdmin(request)) return json({ ok: false, error: "unauthorized" }, 401);
            const { data, error } = await sb.from("bookings").select("*").order("date");
            if (error) throw error;
            return json({ ok: true, store: true, bookings: (data as Row[]).map(toDto) });
          }
          const { data, error } = await sb.from("bookings").select("hall,date,start_hour,hours").gte("date", new Date(Date.now() - 86400000).toISOString().slice(0, 10));
          if (error) throw error;
          const booked = (data ?? []).map((r) => ({ hall: r.hall, date: r.date, ...(r.start_hour != null ? { start: r.start_hour } : {}), ...(r.hours ? { hours: r.hours } : {}) }));
          return json({ ok: true, store: true, booked });
        } catch (e) {
          console.error("bookings GET", e);
          return json({ ok: true, store: false, booked: [] });
        }
      },
      DELETE: async ({ request }) => {
        if (!isAdmin(request)) return json({ ok: false, error: "unauthorized" }, 401);
        const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const st = b["start"] === null || b["start"] === undefined ? "" : "|" + Number(b["start"]);
        const key = `${clean(b["hall"], 4)}|${clean(b["date"], 10)}${st}`;
        try {
          const sb = await db();
          const { data, error } = await sb.from("bookings").delete().eq("key", key).select("key");
          if (error) throw error;
          return json({ ok: true, removed: (data ?? []).length > 0 });
        } catch {
          return json({ ok: false }, 502);
        }
      },
      POST: async ({ request }) => {
        const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const hall = clean(b["hall"], 4);
        const date = clean(b["date"], 10);
        const name = clean(b["name"], 60);
        const phone = clean(b["phone"], 25);
        const text = clean(b["text"], 1500);
        if (!(HALLS as readonly string[]).includes(hall) || !validDate(date) || text.length < 10) return json({ ok: false }, 400);
        if (name.length < 2 || phone.replace(/\D/g, "").length < 9) return json({ ok: false }, 400);
        if (tooMany("bk:" + clientIp(request), 8, 3600 * 1000)) return json({ ok: false, error: "slow down" }, 429);

        const hourly = HOURLY.includes(hall);
        const start = hourly ? Number(b["start"]) : null;
        const hours = hourly ? Number(b["hours"]) : 0;
        if (hourly && !validHours(start as number, hours)) return json({ ok: false }, 400);

        try {
          const sb = await db();
          if (hourly) {
            const { data, error } = await sb.from("bookings").select("start_hour,hours").eq("hall", hall).eq("date", date);
            if (error) throw error;
            if (overlaps(data ?? [], start as number, hours)) return json({ ok: false, error: "taken" }, 409);
          }
          const { error } = await sb.from("bookings").insert({
            key: hourly ? `${hall}|${date}|${start}` : `${hall}|${date}`,
            hall, date, name, phone, start_hour: start, hours,
            guests: Number(b["guests"]) || 0,
            total: Math.round(Number(b["total"]) || 0),
            text,
          });
          if (error) {
            if (error.code === "23505") return json({ ok: false, error: "taken" }, 409);
            throw error;
          }
        } catch (e) {
          console.error("bookings POST", e);
          return json({ ok: false }, 502);
        }
        const sent = await notifyTelegram(text);
        return json({ ok: true, stored: true, sent });
      },
    },
  },
});

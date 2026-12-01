import { createFileRoute } from "@tanstack/react-router";
import { streamMessage, GatewayError } from "@lovable.dev/ai-gateway";
import { KNOWLEDGE } from "@/lib/chat-knowledge.server";
import { clientIp, tooMany } from "@/lib/telegram.server";

type Msg = { role: "user" | "assistant"; content: string };

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (tooMany("chat:" + clientIp(request), 12, 60000)) return Response.json({ ok: false, error: "slow down" }, { status: 429 });
        const body = (await request.json().catch(() => ({}))) as { messages?: unknown };
        const raw = Array.isArray(body.messages) ? body.messages : [];
        let msgs: Msg[] = raw
          .filter((m): m is Msg => !!m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim() !== "")
          .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }))
          .slice(-10);
        while (msgs.length && msgs[0]?.role !== "user") msgs.shift();
        msgs = msgs.filter((m, i) => i === 0 || m.role !== msgs[i - 1]?.role);
        if (!msgs.length || msgs[msgs.length - 1]?.role !== "user") return Response.json({ ok: false }, { status: 400 });

        try {
          const stream = await streamMessage({ model: "anthropic/claude-haiku-5-5", max_tokens: 500, system: KNOWLEDGE, messages: msgs });
          let reply = "";
          for await (const ev of stream) {
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") reply += ev.delta.text;
          }
          reply = reply.trim();
          if (!reply) return Response.json({ ok: false }, { status: 502 });
          return Response.json({ ok: true, reply });
        } catch (e) {
          console.error("chat", e instanceof GatewayError ? e.code : e);
          return Response.json({ ok: false }, { status: 502 });
        }
      },
    },
  },
});

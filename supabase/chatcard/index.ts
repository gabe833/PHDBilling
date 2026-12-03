// PHD Billing — chatcard (Supabase Edge Function): draws the picture at the top of a bill-approval card in Google Chat.
// Its own function on purpose: drawing takes real CPU, and the payments function must never share that budget.
// It only reads what payments saved for the approval ("apimg:<id>": the key and the card's fields) — no bank details,
// nothing else — and draws it if the address carries the right random key. GET /functions/v1/chatcard/<id>-<key>.png
import { cardTree, CARD_W } from "../payments/cardimg.js";

type Obj = Record<string, any>;
const SB = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
let KIT: Obj | null = null;
async function kit() {
  if (KIT) return KIT;
  const pre = (globalThis as Obj).__cardKit as Obj | undefined;
  const satori = pre ? pre.satori : (await import("https://esm.sh/satori@0.12.2")).default;
  const rv = pre ? pre.rv : await import("https://esm.sh/@resvg/resvg-wasm@2.6.2");
  await rv.initWasm(fetch("https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm"));
  const font = async (w: number) => ({ name: "Inter", weight: w, style: "normal", data: await (await fetch(`https://cdn.jsdelivr.net/npm/@fontsource/inter@5.1.0/files/inter-latin-${w}-normal.woff`)).arrayBuffer() });
  KIT = { satori, Resvg: rv.Resvg, fonts: await Promise.all([400, 500, 600, 700].map(font)) };
  return KIT;
}
const notFound = () => new Response("not found", { status: 404 });
Deno.serve(async (req) => {
  if (req.method !== "GET") return notFound();
  const m = /\/chatcard\/(\w{8,24})-([A-Za-z0-9]{16,40})\.png$/.exec(new URL(req.url).pathname); if (!m) return notFound();
  const r = await fetch(`${SB}/rest/v1/private_settings?select=value&key=eq.${encodeURIComponent("apimg:" + m[1])}`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
  const row = r.ok ? (await r.json())[0] : null; if (!row) return notFound();
  let v: Obj; try { v = JSON.parse(row.value); } catch { return notFound(); }
  if (!v || v.k !== m[2] || !v.d) return notFound();
  try {
    const k = await kit();
    const svg = await k.satori(cardTree(v.d), { width: CARD_W, fonts: k.fonts });
    const png = new k.Resvg(svg, { fitTo: { mode: "width", value: CARD_W * 2 } }).render().asPng();
    return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, immutable" } });
  } catch (e) { console.error("chatcard:", e); return new Response("couldn't draw it", { status: 500 }); }
});

// The picture at the top of an approval card in Google Chat. Laid out at the width Chat shows it (~520px) so type reads
// at full size, on white with no frame of its own, so it reads as part of Chat's card rather than an image inside it.
// Pure layout: returns the element tree satori draws (no React).
//
// d = { title, kicker, amount, rows:[{label,value,sub,tone}], lines:[{left,sub,right,tag,tone}], pill:{text,tone}, foot }
export const CARD_W = 520;
const C = {
  ink: "#111827", ink2: "#374151", muted: "#6B7280", faint: "#9CA3AF", line: "#E5E7EB", soft: "#F6F8FA",
  red: "#B42318", redSoft: "#FEF3F2", amber: "#93590B", amberSoft: "#FEF6E7", green: "#1F6F4A", greenSoft: "#ECF7F1",
};
const tone = (t) => t === "red" ? [C.red, C.redSoft] : t === "amber" ? [C.amber, C.amberSoft] : t === "green" ? [C.green, C.greenSoft] : [C.ink2, C.soft];
const el = (type, style, children) => ({ type, props: { style: { display: "flex", ...style }, children } });
const txt = (s, style) => el("div", style, String(s == null ? "" : s));

function cell(f) {
  const [fg] = tone(f.tone);
  return el("div", { flexDirection: "column", flexGrow: 1, flexBasis: 0, minWidth: 0, gap: 3 }, [
    txt(f.label, { fontSize: 12, fontWeight: 500, color: C.muted }),
    txt(f.value, { fontSize: 15, fontWeight: 600, color: f.tone ? fg : C.ink, lineHeight: 1.3 }),
    ...(f.sub ? [txt(f.sub, { fontSize: 13, color: f.tone === "red" ? C.red : f.tone === "amber" ? C.amber : C.muted, lineHeight: 1.35 })] : []),
  ]);
}

export function cardTree(d) {
  const kids = [];
  kids.push(el("div", { justifyContent: "space-between", alignItems: "flex-start", gap: 16 }, [
    el("div", { flexDirection: "column", gap: 4, minWidth: 0, flexShrink: 1 }, [
      txt(d.kicker || "PAY TO", { fontSize: 11, fontWeight: 600, letterSpacing: 1.6, color: C.faint }),
      txt(d.title, { fontSize: 19, fontWeight: 600, color: C.ink, lineHeight: 1.25 }),
    ]),
    txt(d.amount, { fontSize: 32, fontWeight: 700, color: C.ink, letterSpacing: -0.8, lineHeight: 1.05 }),
  ]));
  if (d.pill) { const [fg, bg] = tone(d.pill.tone); kids.push(el("div", {}, [txt(d.pill.text, { fontSize: 12.5, fontWeight: 600, color: fg, background: bg, borderRadius: 999, padding: "4px 11px" })])); }
  if (d.lines && d.lines.length) {
    kids.push(el("div", { flexDirection: "column", borderTop: `1px solid ${C.line}` },
      d.lines.map((l) => { const [fg, bg] = tone(l.tone); return el("div", { justifyContent: "space-between", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: `1px solid ${C.line}` }, [
        el("div", { flexDirection: "column", gap: 2, minWidth: 0, flexShrink: 1 }, [txt(l.left, { fontSize: 15, fontWeight: 600, color: C.ink }), ...(l.sub ? [txt(l.sub, { fontSize: 12.5, color: l.tone === "red" ? C.red : C.muted })] : [])]),
        el("div", { alignItems: "center", gap: 10, flexShrink: 0 }, [...(l.tag ? [txt(l.tag, { fontSize: 11.5, fontWeight: 600, color: fg, background: bg, borderRadius: 999, padding: "3px 9px" })] : []), txt(l.right, { fontSize: 15, fontWeight: 600, color: C.ink })]),
      ]); })));
  }
  const rows = d.rows || [];
  if (rows.length) {
    // one soft panel holding the details, like the field group in a checkout
    const grid = [];
    if (rows[0]) grid.push(el("div", {}, [cell(rows[0])]));
    for (let i = 1; i < rows.length; i += 2) grid.push(el("div", { gap: 16 }, [cell(rows[i]), ...(rows[i + 1] ? [cell(rows[i + 1])] : [])]));
    kids.push(el("div", { flexDirection: "column", gap: 14, background: C.soft, border: `1px solid ${C.line}`, borderRadius: 14, padding: "14px 16px" }, grid));
  }
  return el("div", { flexDirection: "column", width: "100%", gap: 14, padding: "6px 4px 2px", background: "#FFFFFF" }, kids);
}

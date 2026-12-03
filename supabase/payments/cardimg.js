// The picture at the top of an approval card in Google Chat — a frosted checkout panel.
// Pure layout: returns the element tree satori draws (no React). Chat can't style its own text, so this image carries the look;
// the real Approve / Decline / account picker stay as Chat controls under it.
//
// d = { title, kicker, amount, rows:[{label,value,sub,tone}], lines:[{left,sub,right,tag,tone}], pill:{text,tone}, foot }

const C = {
  ink: "#121A22", ink2: "#3A4652", muted: "#7D8994", faint: "#A3AEB8",
  line: "rgba(186,200,214,.55)", field: "rgba(255,255,255,.62)", fieldLine: "rgba(196,209,222,.9)",
  red: "#B3261E", redSoft: "rgba(179,38,30,.08)", amber: "#8A5A00", amberSoft: "rgba(176,122,0,.10)",
  green: "#1E6B47", greenSoft: "rgba(30,107,71,.10)", teal: "#1D5C57",
};
const tone = (t) => t === "red" ? [C.red, C.redSoft] : t === "amber" ? [C.amber, C.amberSoft] : t === "green" ? [C.green, C.greenSoft] : [C.ink2, "rgba(58,70,82,.07)"];
const el = (type, style, children) => ({ type, props: { style: { display: "flex", ...style }, children } });
const txt = (s, style) => el("div", style, String(s == null ? "" : s));

function field(f, grow) {
  const [fg] = tone(f.tone);
  return el("div", { flexDirection: "column", flexGrow: grow ? 1 : 0, flexBasis: grow ? 0 : "auto", minWidth: 0, gap: 8 }, [
    txt(f.label, { fontSize: 15, fontWeight: 500, color: C.muted }),
    el("div", { flexDirection: "column", background: C.field, border: `1.5px solid ${C.fieldLine}`, borderRadius: 18, padding: "16px 20px", gap: 4,
      boxShadow: "inset 0 1px 0 rgba(255,255,255,.9)" }, [
      txt(f.value, { fontSize: 21, fontWeight: 600, color: f.tone ? fg : C.ink, lineHeight: 1.25 }),
      ...(f.sub ? [txt(f.sub, { fontSize: 16, color: f.tone === "red" ? C.red : C.muted, lineHeight: 1.3 })] : []),
    ]),
  ]);
}

export function cardTree(d) {
  const kids = [];
  // pay to · amount
  kids.push(el("div", { justifyContent: "space-between", alignItems: "flex-end", gap: 24 }, [
    el("div", { flexDirection: "column", gap: 6, minWidth: 0, flexShrink: 1 }, [
      txt(d.kicker || "PAY TO", { fontSize: 14, fontWeight: 600, letterSpacing: 2.4, color: C.muted }),
      txt(d.title, { fontSize: 28, fontWeight: 600, color: C.ink, lineHeight: 1.2 }),
    ]),
    txt(d.amount, { fontSize: 54, fontWeight: 700, color: C.ink, letterSpacing: -1.5, lineHeight: 1 }),
  ]));
  if (d.pill) { const [fg, bg] = tone(d.pill.tone); kids.push(el("div", {}, [txt(d.pill.text, { fontSize: 16, fontWeight: 600, color: fg, background: bg, borderRadius: 999, padding: "7px 16px" })])); }
  // several bills: a list
  if (d.lines && d.lines.length) {
    kids.push(el("div", { flexDirection: "column", background: C.field, border: `1.5px solid ${C.fieldLine}`, borderRadius: 18, padding: "6px 20px" },
      d.lines.map((l, i) => { const [fg, bg] = tone(l.tone); return el("div", { justifyContent: "space-between", alignItems: "center", gap: 16, padding: "14px 0", borderTop: i ? `1px solid ${C.line}` : "none" }, [
        el("div", { flexDirection: "column", gap: 3, minWidth: 0, flexShrink: 1 }, [txt(l.left, { fontSize: 19, fontWeight: 600, color: C.ink }), ...(l.sub ? [txt(l.sub, { fontSize: 15, color: l.tone === "red" ? C.red : C.muted })] : [])]),
        el("div", { alignItems: "center", gap: 12 }, [...(l.tag ? [txt(l.tag, { fontSize: 14, fontWeight: 600, color: fg, background: bg, borderRadius: 999, padding: "5px 12px" })] : []), txt(l.right, { fontSize: 20, fontWeight: 600, color: C.ink })]),
      ]); })));
  }
  // fields: first full width, then pairs
  const rows = d.rows || [];
  if (rows[0]) kids.push(el("div", {}, [field(rows[0], true)]));
  for (let i = 1; i < rows.length; i += 2) kids.push(el("div", { gap: 18 }, [field(rows[i], true), ...(rows[i + 1] ? [field(rows[i + 1], true)] : [])]));
  // footer
  kids.push(el("div", { justifyContent: "center", alignItems: "center", gap: 10, marginTop: 2 }, [
    el("div", { flexDirection: "column", alignItems: "center" }, [
      el("div", { width: 9, height: 7, border: `2px solid ${C.faint}`, borderBottom: "none", borderTopLeftRadius: 5, borderTopRightRadius: 5 }, []),
      el("div", { width: 14, height: 10, borderRadius: 3, background: C.faint }, []) ]),
    txt(d.foot || "", { fontSize: 15, color: C.muted }),
  ]));
  return el("div", { width: "100%", padding: 22, background: "linear-gradient(160deg,#E7EEF5 0%,#DCE5EE 100%)" }, [
    el("div", { flexDirection: "column", width: "100%", gap: 22, padding: "38px 40px 30px", borderRadius: 32,
      background: "linear-gradient(165deg,#F7FAFD 0%,#EEF3F8 100%)", border: "1.5px solid rgba(255,255,255,.95)",
      boxShadow: "0 22px 48px -22px rgba(40,64,92,.35), 0 2px 6px rgba(40,64,92,.08)" }, kids),
  ]);
}
// rough height so the picture is tight around the panel
export function cardHeight(d) {
  let h = 22 * 2 + 38 + 30 + 90;                      // frame, padding, pay-to row
  if (d.pill) h += 22 + 34;
  if (d.lines && d.lines.length) h += 22 + 12 + d.lines.length * (d.lines.some((l) => l.sub) ? 74 : 52);
  const rows = d.rows || []; const rh = (f) => 26 + 22 + 34 + (f && f.sub ? 26 : 0);
  if (rows[0]) h += 22 + rh(rows[0]);
  for (let i = 1; i < rows.length; i += 2) h += 22 + Math.max(rh(rows[i]), rh(rows[i + 1]));
  h += 22 + 24;                                       // footer
  return h;
}

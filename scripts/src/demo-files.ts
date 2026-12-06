/**
 * Generated demo files (dish images = PNG, reports = PDF) for the demo school, plus the same
 * similarity measures the app uses (text: word-shingle Jaccard, image: 9×8 dHash) so reset-demo
 * can check that ONLY the intended demo pairs look similar.
 */
import { deflateSync } from "node:zlib";

export type DemoFile = {
  key: string;
  path: string;
  file_name: string;
  mime: string;
  kind: "image" | "pdf";
  data: Buffer;
  text: string | null;
  dhash: string | null;
};

// ---------------------------------------------------------------- PNG

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

type Pixels = { W: number; H: number; px: Uint8Array };

function encodePng({ W, H, px }: Pixels): Buffer {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    raw.set(px.subarray(y * W * 3, (y + 1) * W * 3), y * (W * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A top-down "photo" of a plated dish: table, plate, rim and a few food portions. `scale` resizes the same photo. */
function dishPixels(seed: number, scale = 1): Pixels {
  const W = Math.round(320 * scale), H = Math.round(220 * scale);
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const table: [number, number, number] = [90 + Math.floor(rnd() * 110), 60 + Math.floor(rnd() * 70), 30 + Math.floor(rnd() * 60)];
  const cx = 100 + rnd() * 120, cy = 85 + rnd() * 50, pr = 70 + rnd() * 30;
  const foods: { x: number; y: number; r: number; c: [number, number, number] }[] = [];
  const palette: [number, number, number][] = [[214, 160, 60], [190, 70, 40], [90, 150, 60], [235, 215, 160], [160, 100, 50], [230, 120, 40], [60, 40, 30], [250, 230, 90]];
  const n = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * pr * 0.45;
    foods.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, r: 14 + rnd() * 22, c: palette[Math.floor(rnd() * palette.length)]! });
  }
  // light falls from a different side in every photo; the table has its own blotchy wood pattern
  const gx = (rnd() - 0.5) * 0.9, gy = (rnd() - 0.5) * 0.9;
  const f1 = 0.02 + rnd() * 0.05, f2 = 0.02 + rnd() * 0.05, p1 = rnd() * 6.28, p2 = rnd() * 6.28;
  const px = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const X = x / scale, Y = y / scale; // same picture at any size
      const d = Math.hypot(X - cx, Y - cy);
      const grain = 1 + 0.3 * Math.sin(X * f1 + p1) * Math.sin(Y * f2 + p2);
      let c: [number, number, number] = [(table[0] - ((Math.floor(X) + Math.floor(Y)) % 23 < 2 ? 15 : 0)) * grain, table[1] * grain, table[2] * grain];
      if (d < pr) c = [205, 205, 210];
      if (d < pr - 6) c = [246, 246, 248];
      for (const f of foods) if (Math.hypot(X - f.x, Y - f.y) < f.r) c = f.c;
      const light = 1 + gx * (X - 160) / 160 + gy * (Y - 110) / 110;
      px.set(c.map((v) => Math.max(0, Math.min(255, Math.round(v * light)))), (y * W + x) * 3);
    }
  }
  return { W, H, px };
}

/**
 * dHash: grey 9×8 (box average), bit = left pixel brighter than its right neighbour, rows top→bottom,
 * MSB first → 16 hex. Same algorithm as artifacts/awj/src/lib/similarity.ts (the browser).
 */
export function dhash({ W, H, px }: Pixels): string {
  const g: number[] = [];
  for (let cy = 0; cy < 8; cy++) {
    for (let cx = 0; cx < 9; cx++) {
      const x0 = Math.floor((cx * W) / 9), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * W) / 9));
      const y0 = Math.floor((cy * H) / 8), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * H) / 8));
      let sum = 0, cnt = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 3;
        sum += 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
        cnt++;
      }
      g.push(sum / cnt);
    }
  }
  let bits = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g[y * 9 + x]! > g[y * 9 + x + 1]! ? "1" : "0";
  let hex = "";
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function hamming(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}

// ---------------------------------------------------------------- text similarity (mirror of SQL sim_normalize / sim_shingles)

export function normalize(t: string): string {
  return t
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function shingles(t: string): Set<string> {
  const w = normalize(t).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// ---------------------------------------------------------------- PDF

/** One-page A4 PDF with Helvetica text lines (text is extractable). */
function textPdf(lines: string[]): Buffer {
  const esc = (t: string) => t.replace(/[\\()]/g, (m) => `\\${m}`);
  const body = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${780 - i * 22} Td (${esc(l)}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// Each learner writes their own report: different styles, wording, outlet and conclusion.
const STYLES: [string, string][] = [
  ["Silver service: the waiter serves food from a platter at the table.", "In silver service a waiter uses a spoon and fork to move food from a platter to each plate."],
  ["Plate service: food is plated in the kitchen, so portions stay consistent.", "With plated service the chef controls every portion before it leaves the kitchen."],
  ["Buffet service: guests serve themselves, which suits large events.", "A buffet lets guests choose and collect their own food, so fewer staff are needed."],
  ["Counter service: customers order and pay at a counter, common in cafes.", "At a counter the customer orders, pays and waits for the meal to be called."],
  ["Family service: shared dishes are placed on the table for the group.", "Family style means big bowls go in the middle and everyone shares."],
  ["Gueridon service: food is finished on a trolley next to the guest.", "On a gueridon trolley the waiter flambes or carves the dish in front of the guest."],
  ["Tray service: meals are delivered on trays, used in hospitals and flights.", "Hospitals and airlines use trays so each person gets a complete meal at once."],
];
const OUTLETS = [
  "a hotel restaurant in Aqaba", "a busy cafe near the university in Irbid", "a wedding hall in Zarqa",
  "my family's restaurant in Salt", "a school canteen in Karak", "a mansaf restaurant in downtown Amman",
  "a fast food branch in Madaba", "a hospital kitchen in Mafraq", "a tourist camp in Wadi Rum",
  "a conference centre at the Dead Sea", "a bakery and cafe in Jerash", "an airline catering unit in Amman",
];
const NEEDS = [
  "Business guests want speed, families want value and events need many guests served at once.",
  "Tourists like to see the food prepared, while workers on a lunch break want it fast.",
  "Older guests prefer to be served at the table and children like to choose for themselves.",
  "Large groups need a style that keeps the queue short and the food hot.",
  "Guests with allergies need clear labels and staff who know every ingredient.",
  "Regular customers expect the same portion and price every time they visit.",
];
const REASONS = [
  "because it keeps costs low", "because guests feel looked after", "because it is quick at peak times",
  "because it fits the size of the room", "because our staff are trained for it", "because it shows the food well",
];

function reportLines(title: string, student: string, seed: number): string[] {
  let s = seed * 7919 + 104729;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const pool = [0, 1, 2, 3, 4, 5, 6];
  const picks = [0, 1, 2].map(() => pool.splice(Math.floor(rnd() * pool.length), 1)[0]!);
  const line = (k: number) => STYLES[k]![Math.floor(rnd() * 2)]!;
  const outlet = OUTLETS[seed % OUTLETS.length]!;
  return [
    title,
    `Learner: ${student}    Unit 1: Food and Beverage Service`,
    "",
    `I studied the service at ${outlet}.`,
    line(picks[0]!),
    line(picks[1]!),
    line(picks[2]!),
    "",
    NEEDS[Math.floor(rnd() * NEEDS.length)]!,
    `Conclusion: for ${outlet} I recommend ${STYLES[picks[Math.floor(rnd() * 3)]!]![0].split(":")[0]!.toLowerCase()} ${REASONS[Math.floor(rnd() * REASONS.length)]}.`,
  ];
}

const GROUP_PLANS: Record<number, string[]> = {
  2: [
    "Stage 1: we agreed the date, a budget of 150 JOD and 60 guests.",
    "Stage 2: we chose a buffet menu and ordered ingredients two days before.",
    "Stage 3: roles were set-up, kitchen, service and cleaning.",
    "Risk: food allergies, so every dish carries a label.",
  ],
  3: [
    "First we met the principal and fixed a Thursday afternoon for 45 parents.",
    "Our menu was plated: one starter, a chicken main course and kunafa.",
    "Each member led one area and we practised the service on Tuesday.",
    "The biggest risk was rain, so we booked the indoor hall as a backup.",
  ],
  4: [
    "Planning started with a guest list of 80 students from grade ten.",
    "We picked counter service with sandwiches, juice and fruit cups.",
    "Two people handled money, three served and one checked hygiene.",
    "Main risks: long queues and running out of cups; we ordered extra.",
  ],
};
const GROUP_REVIEWS: Record<number, string[]> = {
  2: [
    "Feedback forms: 41 of 60 guests answered.",
    "Strengths: friendly service, the food was hot and there was variety.",
    "Weakness: the buffet queue was long at the start.",
    "Next time we will open two buffet lines.",
  ],
  3: [
    "We interviewed twelve parents after the dinner.",
    "Parents liked the kunafa and the calm room but the main course came late.",
    "The kitchen needed one more person during the plating.",
    "Overall the evening was a success and raised money for the trip.",
  ],
};

/** Every demo file. Intended similar pairs: a-copy (identical), a-10 ≈ a-near (text), b-05 ≈ b-resized (image). */
export function buildFiles(): DemoFile[] {
  const files: DemoFile[] = [];
  const pdf = (key: string, file_name: string, lines: string[]) =>
    files.push({ key, path: `demo/${key}.pdf`, file_name, mime: "application/pdf", kind: "pdf", data: textPdf(lines), text: lines.filter(Boolean).join("\n"), dhash: null });
  const png = (key: string, p: Pixels) =>
    files.push({ key, path: `demo/${key}.png`, file_name: "main-dish.png", mime: "image/png", kind: "image", data: encodePng(p), text: null, dhash: dhash(p) });
  for (let i = 1; i <= 24; i++) {
    const n = String(i).padStart(2, "0");
    pdf(`a-${n}`, "task-a-service-styles.pdf", reportLines("Task A - Food service styles", `Learner ${n}`, i));
    png(`b-${n}`, dishPixels(i));
  }
  // The SAME file handed in by two learners (6 and 7): "متطابق".
  pdf("a-copy", "task-a-service-styles.pdf", reportLines("Task A - Food service styles", "Learner 06", 6));
  // Learner 13 reworded learner 10's report a little: "نص متشابه" (~75%).
  const near = reportLines("Task A - Food service styles", "Learner 10", 10);
  near[1] = "Learner: Learner 13    Unit 1: Food and Beverage Service";
  near[3] = near[3]!.replace("I studied the service at", "I visited");
  near[9] = near[9]!.replace("I recommend", "the best choice is");
  pdf("a-near", "task-a-service-styles.pdf", near);
  // Learner 8 handed in learner 5's dish photo at a smaller size: "صورة شبه متطابقة".
  png("b-resized", dishPixels(5, 0.6));
  for (const g of [2, 3, 4]) {
    pdf(`g-a-${g}`, "event-plan.pdf", ["Task A - School hospitality event plan", `Group ${g}    Unit 1: Food and Beverage Service`, "", ...GROUP_PLANS[g]!]);
  }
  for (const g of [2, 3]) {
    pdf(`g-b-${g}`, "event-review.pdf", ["Task B - Event review", `Group ${g}`, "", ...GROUP_REVIEWS[g]!]);
  }
  return files;
}

/** Pairs that look similar (text > 60% or dHash distance ≤ 6), excluding byte-identical files. */
export function similarPairs(files: DemoFile[]): { a: string; b: string; how: string }[] {
  const out: { a: string; b: string; how: string }[] = [];
  const sh = new Map(files.filter((f) => f.text).map((f) => [f.key, shingles(f.text!)]));
  for (let i = 0; i < files.length; i++) {
    for (let j = i + 1; j < files.length; j++) {
      const a = files[i]!, b = files[j]!;
      if (a.data.equals(b.data)) continue;
      if (a.dhash && b.dhash) {
        const d = hamming(a.dhash, b.dhash);
        if (d <= 6) out.push({ a: a.key, b: b.key, how: `image d=${d}` });
      }
      if (sh.has(a.key) && sh.has(b.key)) {
        const j2 = jaccard(sh.get(a.key)!, sh.get(b.key)!);
        if (j2 > 0.6) out.push({ a: a.key, b: b.key, how: `text ${Math.round(j2 * 100)}%` });
      }
    }
  }
  return out;
}

/** Fixed demo accounts (shared by reset-demo.ts and the local test DB seed). */
// Must match artifacts/awj/src/lib/demo.ts (public: shown to every visitor).
export const DEMO_PASSWORD = "awj-demo-2026";
export const LOGIN_DOMAIN = "users.awj.app";

export type Account = { slot: string; username: string; full_name: string; role: "teacher" | "student"; idx: number };

export const STUDENT_NAMES = [
  "يزن العتوم", "عمر الزعبي", "محمد الخوالدة", "أحمد العبادي", "زيد المجالي", "خالد الطراونة",
  "حمزة الرواشدة", "عبدالله الشوبكي", "سيف النعيمات", "ليث الحياري", "مالك القضاة", "يوسف البطاينة",
  "أنس الشرمان", "معاذ الحوامدة", "بشار الكركي", "فارس الدعجة", "قيس العمري", "براء السرحان",
  "هاشم المومني", "رامي الحمايدة", "مهند الربابعة", "طارق الجبور", "سامر الصرايرة", "عدي الفايز",
];

export const ACCOUNTS: Account[] = [
  { slot: "teacher", username: "rana.demo", full_name: "أ. رنا", role: "teacher", idx: 0 },
  ...STUDENT_NAMES.map((full_name, i): Account => {
    const n = String(i + 1).padStart(2, "0");
    return i === 0
      ? { slot: "yazan", username: "yazan.demo", full_name, role: "student", idx: 1 }
      : { slot: `s${n}`, username: `demo.s${n}`, full_name, role: "student", idx: i + 1 };
  }),
];


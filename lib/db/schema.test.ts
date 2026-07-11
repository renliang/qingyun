import { describe, it, expect, vi, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

vi.mock("server-only", () => ({}));

import { getDb } from "./client";
import { mpArticles, mpPublishes } from "./schema";
import * as s from "./schema";

/**
 * V2.0 schema completeness + cascade rule tests.
 *
 * Verifies the M1.1 14-table schema matches spec §2.2:
 *  - all 14 named exports exist
 *  - profiles has the new V2.0 fields (is_default, birth_calendar, bazi_pillars, current_address)
 *  - cascade rules per spec §2.3 #2:
 *      conversations.profile_id        → ON DELETE SET NULL  (preserve history)
 *      messages.profile_id_used        → ON DELETE SET NULL  (preserve history)
 *      fortunes_{daily,weekly,monthly} → ON DELETE CASCADE   (data meaningless without profile)
 */

const REQUIRED_TABLES = [
  "users",
  "wechatBind",
  "phoneBind",
  "profiles",
  "conversations",
  "messages",
  "fortunesDaily",
  "fortunesWeekly",
  "fortunesMonthly",
  "slips",
  "gua64",
  "cronRuns",
  "wechatTemplateLog",
  "wechatToken",
] as const;

describe("V2.0 schema", () => {
  it("has all 14 tables", () => {
    for (const k of REQUIRED_TABLES) {
      expect(s).toHaveProperty(k);
    }
  });

  it("profiles has is_default + birth_calendar + bazi_pillars + current_address", () => {
    const cfg = getTableConfig(s.profiles);
    const colNames = cfg.columns.map((c) => c.name);
    expect(colNames).toContain("is_default");
    expect(colNames).toContain("birth_calendar");
    expect(colNames).toContain("bazi_pillars");
    expect(colNames).toContain("current_address");
  });

  it("conversations.profile_id has ON DELETE SET NULL", () => {
    const cfg = getTableConfig(s.conversations);
    const fk = cfg.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "profile_id"),
    );
    expect(fk, "conversations.profile_id FK exists").toBeDefined();
    expect(fk!.onDelete).toBe("set null");
  });

  it("messages.profile_id_used has ON DELETE SET NULL", () => {
    const cfg = getTableConfig(s.messages);
    const fk = cfg.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "profile_id_used"),
    );
    expect(fk, "messages.profile_id_used FK exists").toBeDefined();
    expect(fk!.onDelete).toBe("set null");
  });

  it("fortunes_daily/weekly/monthly cascade on profile delete", () => {
    for (const tbl of [s.fortunesDaily, s.fortunesWeekly, s.fortunesMonthly]) {
      const cfg = getTableConfig(tbl);
      const fk = cfg.foreignKeys.find((f) =>
        f.reference().columns.some((c) => c.name === "profile_id"),
      );
      expect(fk, `${cfg.name}.profile_id FK exists`).toBeDefined();
      expect(fk!.onDelete).toBe("cascade");
    }
  });

  it("conversations.user_id and messages.conversation_id cascade", () => {
    const convCfg = getTableConfig(s.conversations);
    const userFk = convCfg.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "user_id"),
    );
    expect(userFk!.onDelete).toBe("cascade");

    const msgCfg = getTableConfig(s.messages);
    const convFk = msgCfg.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "conversation_id"),
    );
    expect(convFk!.onDelete).toBe("cascade");
  });

  it("wechatBind and phoneBind cascade on user delete", () => {
    for (const tbl of [s.wechatBind, s.phoneBind]) {
      const cfg = getTableConfig(tbl);
      const fk = cfg.foreignKeys.find((f) =>
        f.reference().columns.some((c) => c.name === "user_id"),
      );
      expect(fk, `${cfg.name}.user_id FK exists`).toBeDefined();
      expect(fk!.onDelete).toBe("cascade");
    }
  });

  it("wechatTemplateLog cascades on user delete", () => {
    const cfg = getTableConfig(s.wechatTemplateLog);
    const fk = cfg.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "user_id"),
    );
    expect(fk!.onDelete).toBe("cascade");
  });

  it("slips PK is number", () => {
    const cfg = getTableConfig(s.slips);
    const pk = cfg.columns.find((c) => c.name === "number");
    expect(pk?.primary).toBe(true);
  });

  it("gua64 PK is number", () => {
    const cfg = getTableConfig(s.gua64);
    const pk = cfg.columns.find((c) => c.name === "number");
    expect(pk?.primary).toBe(true);
  });

  it("wechatToken PK is type", () => {
    const cfg = getTableConfig(s.wechatToken);
    const pk = cfg.columns.find((c) => c.name === "type");
    expect(pk?.primary).toBe(true);
  });

  it("fortunes_daily uses composite PK (profile_id, date)", () => {
    const cfg = getTableConfig(s.fortunesDaily);
    expect(cfg.primaryKeys.length).toBe(1);
    const pkCols = cfg.primaryKeys[0]!.columns.map((c) => c.name);
    expect(pkCols).toEqual(expect.arrayContaining(["profile_id", "date"]));
  });
});

describe("mp_articles", () => {
  // 用远古日期防撞车：dev server 与测试共用一个库时，cron 启动补跑会写入
  // "今天" 的行，硬编码当天日期会 UNIQUE 冲突（2026-07-07 实测踩过）。
  const TEST_DATE = "1999-01-01";

  it("date 为主键，degraded 默认 0", () => {
    const db = getDb();
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
    db.insert(mpArticles)
      .values({
        date: TEST_DATE,
        content_html: "<section>hi</section>",
        ai_text: "解读",
        card_image_path: `data/mp/${TEST_DATE}.png`,
      })
      .run();
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.degraded).toBe(false);
    // date PK：重复插入应冲突
    expect(() =>
      db
        .insert(mpArticles)
        .values({
          date: TEST_DATE,
          content_html: "x",
          ai_text: "y",
          card_image_path: "",
        })
        .run(),
    ).toThrow();
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  });

  it("mp_articles.video_path 默认空串，可写入路径", () => {
    const db = getDb();
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
    db.insert(mpArticles)
      .values({
        date: TEST_DATE,
        content_html: "<p>x</p>",
        ai_text: "x",
        card_image_path: "",
      })
      .run();
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe("");
    db.update(mpArticles)
      .set({ video_path: `data/videos/${TEST_DATE}.mp4` })
      .where(eq(mpArticles.date, TEST_DATE))
      .run();
    const [row2] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row2.video_path).toBe(`data/videos/${TEST_DATE}.mp4`);
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  });
});

describe("mp_publishes", () => {
  // 用远古日期防撞车（同上 mp_articles 注释）
  const TEST_DATE = "1999-03-03";

  afterEach(() => {
    const db = getDb();
    db.delete(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).run();
  });

  it("插入读回 + (date, platform, content) 唯一冲突 upsert 覆盖", () => {
    const db = getDb();
    db.insert(mpPublishes)
      .values({
        date: TEST_DATE,
        platform: "tencent",
        status: "failed",
        detail: "boom",
        published_at: 1,
      })
      .run();
    db.insert(mpPublishes)
      .values({
        date: TEST_DATE,
        platform: "tencent",
        status: "ok",
        detail: "",
        published_at: 2,
      })
      .onConflictDoUpdate({
        target: [mpPublishes.date, mpPublishes.platform, mpPublishes.content],
        set: { status: "ok", detail: "", published_at: 2 },
      })
      .run();
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ok");
    expect(rows[0].published_at).toBe(2);
  });

  it("同日不同平台可并存", () => {
    const db = getDb();
    db.insert(mpPublishes)
      .values([
        { date: TEST_DATE, platform: "tencent", status: "ok", detail: "", published_at: 1 },
        {
          date: TEST_DATE,
          platform: "xiaohongshu",
          status: "skipped",
          detail: "cookie 过期",
          published_at: 1,
        },
      ])
      .run();
    expect(
      db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all(),
    ).toHaveLength(2);
  });

  // content 默认 "daily"；星座线写 content="xz" 不与日运线撞 (date, platform) 键
  // （spec 2026-07-11-xz-daily §5.1，星座线今晚写 kuaishou/xz，日运线明早写 kuaishou/daily）
  it("同日同平台不同 content 可并存（三元唯一索引）", () => {
    const db = getDb();
    db.insert(mpPublishes)
      .values([
        {
          date: TEST_DATE,
          platform: "kuaishou",
          status: "ok",
          detail: "",
          published_at: 1,
          content: "daily",
        },
        {
          date: TEST_DATE,
          platform: "kuaishou",
          status: "ok",
          detail: "",
          published_at: 2,
          content: "xz",
        },
      ])
      .run();
    expect(
      db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all(),
    ).toHaveLength(2);
  });
});

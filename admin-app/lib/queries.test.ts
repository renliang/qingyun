import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  beijingToday,
  getCronRuns,
  getDailyMessageCounts,
  getDashboardStats,
  getIntentCounts,
  getPublishes,
  getRecentArticles,
  utcNowSql,
} from "./queries";

let db: Database.Database;

// 与生产表同名同列（只建查询用到的列）
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, created_at TEXT);
    CREATE TABLE profiles (id TEXT PRIMARY KEY, created_at TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, role TEXT, created_at TEXT);
    CREATE TABLE rate_limit_events (id TEXT PRIMARY KEY, intent TEXT, created_at TEXT);
    CREATE TABLE cron_runs (id TEXT PRIMARY KEY, task_name TEXT, started_at TEXT, finished_at TEXT, status TEXT, affected_rows INTEGER, error TEXT);
    CREATE TABLE mp_articles (date TEXT PRIMARY KEY, content_html TEXT, ai_text TEXT, degraded INTEGER, card_image_path TEXT, xhs_text TEXT, xhs_image_path TEXT, video_path TEXT, created_at TEXT, xhs_image_count INTEGER, xhs_interactive_text TEXT);
    CREATE TABLE mp_publishes (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, platform TEXT, status TEXT, detail TEXT, published_at INTEGER);
  `);
});
afterEach(() => db.close());

// 固定"现在"：UTC 2026-07-06 10:00（北京 18:00）
const NOW = "2026-07-06 10:00:00";

describe("getDashboardStats", () => {
  it("总数与今日新增（北京口径）", () => {
    // 北京 7-06 的今天：UTC [7-05 16:00, 7-06 16:00)
    db.exec(`
      INSERT INTO users VALUES ('u1','2026-07-05 15:59:59');   -- 北京 7-05，不算今天
      INSERT INTO users VALUES ('u2','2026-07-05 16:00:01');   -- 北京 7-06 ✓
      INSERT INTO users VALUES ('u3','2026-07-06 09:00:00');   -- 北京 7-06 ✓
      INSERT INTO profiles VALUES ('p1','2026-07-06 01:00:00');
      INSERT INTO messages VALUES ('m1','user','2026-07-06 02:00:00');
      INSERT INTO messages VALUES ('m2','assistant','2026-07-06 02:00:01');
      INSERT INTO messages VALUES ('m3','user','2026-07-01 02:00:00');
    `);
    const s = getDashboardStats(db, NOW);
    expect(s.totalUsers).toBe(3);
    expect(s.totalProfiles).toBe(1);
    expect(s.totalMessages).toBe(2); // 只数 role='user'
    expect(s.todayNewUsers).toBe(2);
    expect(s.todayMessages).toBe(1);
  });
});

describe("getDailyMessageCounts", () => {
  it("近 7 日按北京日期分桶，缺日补 0，升序", () => {
    db.exec(`
      INSERT INTO messages VALUES ('m1','user','2026-07-06 02:00:00'); -- 北京 7-06
      INSERT INTO messages VALUES ('m2','user','2026-07-05 17:00:00'); -- 北京 7-06 ✓ 同日
      INSERT INTO messages VALUES ('m3','user','2026-07-03 02:00:00'); -- 北京 7-03
      INSERT INTO messages VALUES ('m4','assistant','2026-07-06 02:00:00'); -- 不算
    `);
    const rows = getDailyMessageCounts(db, NOW, 7);
    expect(rows).toHaveLength(7);
    expect(rows[6]).toEqual({ day: "2026-07-06", count: 2 });
    expect(rows[3]).toEqual({ day: "2026-07-03", count: 1 });
    expect(rows[0]).toEqual({ day: "2026-06-30", count: 0 });
  });
});

describe("getIntentCounts", () => {
  it("近 7 日按 intent 聚合，量大在前", () => {
    db.exec(`
      INSERT INTO rate_limit_events VALUES ('r1','chat','2026-07-06 01:00:00');
      INSERT INTO rate_limit_events VALUES ('r2','chat','2026-07-05 01:00:00');
      INSERT INTO rate_limit_events VALUES ('r3','bazi','2026-07-06 01:00:00');
      INSERT INTO rate_limit_events VALUES ('r4','chat','2026-06-01 01:00:00'); -- 窗口外
    `);
    expect(getIntentCounts(db, NOW, 7)).toEqual([
      { intent: "chat", count: 2 },
      { intent: "bazi", count: 1 },
    ]);
  });
});

describe("getRecentArticles / getCronRuns", () => {
  it("文章按日期倒序限量，带 video_path", () => {
    db.exec(`
      INSERT INTO mp_articles VALUES ('2026-07-05','<p>a</p>','a',0,'data/mp/2026-07-05.png','xa','data/mp/2026-07-05-xhs.png','data/videos/2026-07-05.mp4','2026-07-05 00:30:00',3,'互动帖文案');
      INSERT INTO mp_articles VALUES ('2026-07-06','<p>b</p>','b',1,'','','','','2026-07-06 00:30:00',0,'');
    `);
    const rows = getRecentArticles(db, 7);
    expect(rows.map((r) => r.date)).toEqual(["2026-07-06", "2026-07-05"]);
    expect(rows[0].degraded).toBe(1);
    expect(rows[0].video_path).toBe("");
    expect(rows[1].video_path).toBe("data/videos/2026-07-05.mp4");
    expect(rows[1].xhs_image_count).toBe(3);
    expect(rows[1].xhs_interactive_text).toBe("互动帖文案");
  });

  it("cron 按开始时间倒序限量", () => {
    db.exec(`
      INSERT INTO cron_runs VALUES ('c1','mp-daily-article','2026-07-06 00:30:00','2026-07-06 00:31:00','success',1,NULL);
      INSERT INTO cron_runs VALUES ('c2','daily-fortune','2026-07-05 00:30:00',NULL,'running',NULL,NULL);
    `);
    const rows = getCronRuns(db, 50);
    expect(rows[0].id).toBe("c1");
    expect(rows[1].status).toBe("running");
  });
});

describe("getPublishes", () => {
  it("只取当日行，按 platform 排序", () => {
    db.exec(`
      INSERT INTO mp_publishes (date, platform, status, detail, published_at)
      VALUES
        ('2026-07-08','xiaohongshu','ok','',1783834000000),
        ('2026-07-08','douyin','failed','cookie 过期',1783834001000),
        ('2026-07-08','tencent','ok','',1783834002000),
        ('2026-07-07','kuaishou','ok','',1783747600000);
    `);
    expect(getPublishes(db, "2026-07-08")).toEqual([
      { platform: "douyin", status: "failed", detail: "cookie 过期", published_at: 1783834001000 },
      { platform: "tencent", status: "ok", detail: "", published_at: 1783834002000 },
      { platform: "xiaohongshu", status: "ok", detail: "", published_at: 1783834000000 },
    ]);
  });

  it("无记录 → 空数组", () => {
    expect(getPublishes(db, "2026-07-08")).toEqual([]);
  });
});

describe("time helpers", () => {
  it("utcNowSql 输出 SQLite 格式", () => {
    expect(utcNowSql()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
  it("beijingToday 是 UTC+8 的 YYYY-MM-DD", () => {
    expect(beijingToday(new Date("2026-07-05T16:00:01Z"))).toBe("2026-07-06");
    expect(beijingToday(new Date("2026-07-05T15:59:59Z"))).toBe("2026-07-05");
  });
});

-- ISSUE-002 — profiles 增加 birth_time_known 列（区分"正午出生"与"不知道时辰"）
-- 二者 birth_time 都是 "12:00"，仅靠字符串无法分辨。默认 true（1）表示时辰已知。
-- 回填：已有 "12:00" 行按现状视为"不知道时辰"（此前 UI 就显示"时辰未知"），置 0；
-- 其余行时辰明确，保持默认 1。
ALTER TABLE `profiles` ADD COLUMN `birth_time_known` integer DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE `profiles` SET `birth_time_known` = 0 WHERE `birth_time` = '12:00';

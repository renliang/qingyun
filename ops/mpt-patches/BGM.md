# 星座榜 BGM 曲目与许可记录（2026-07-12）

落位：服务器 `~/MoneyPrinterTurbo/storage/bgm-xingzuo/`，compose 挂载到容器 `/MoneyPrinterTurbo/resource/songs/xingzuo/`（MPT bgm 白名单目录内，见计划 T4 纠偏）。

| 文件 | 原曲 | 作者 | 来源页 | 时长 | 许可 |
|---|---|---|---|---|---|
| star-01.mp3 | Space Ambient Background Music | SigmaMusicArt | pixabay.com/music/ambient-space-ambient-background-music-462074/ | 2:13 | Pixabay Content License（免版权可商用，无需署名） |
| star-02.mp3 | Deep Space Ambient Drift | Low_Atmos | pixabay.com/music/synthwave-deep-space-ambient-drift-514713/ | 4:54 | Pixabay Content License |
| star-03.mp3 | Celestial Drift | djovan | pixabay.com/music/upbeat-celestial-drift-258701/ | 2:xx | Pixabay Content License |

- 三首均为星空/氛围系、无人声；轮换规则 = date 哈希 % 3（lib/xz/generate.ts pickBgm）。
- ⚠️ star-01/02 标注 Content ID Registered：YouTube 可能出现自动认领（不影响国内平台）；作者声明可用于短视频。
- 换曲时同步更新本表与 `BGM_FILES` 常量。

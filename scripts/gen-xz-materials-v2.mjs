// 星座素材扩充批（第二批，编号 21-60，共 40 张）——解决成片素材重复感
// 题材灵感：Pinterest 星座视觉方向（星盘/月相/水晶/极光）+ 国风祥瑞；刻意不含塔罗（风控：封建迷信红线）
// 用法（服务器 qingyun 容器内）：node scripts/gen-xz-materials-v2.mjs [outDir]
import fs from "node:fs";

const KEY = process.env.AI_GATEWAY_API_KEY;
if (!KEY) { console.error("缺 AI_GATEWAY_API_KEY"); process.exit(1); }
const MODEL = "doubao-seedream-4-0-250828";
const OUT = process.argv[2] ?? "/tmp/xz-materials-v2";
const START_NO = 21; // 接在第一批 xingzuo-01..20 之后

const STYLE = "深蓝夜空背景，金色星点与柔和光晕，中国水墨笔触晕染，神秘而温暖的氛围，画面简洁大气，无任何文字";
const THEMES = [
  // 天文器物（东方占星视觉）
  "一座古代浑天仪剪影立于星空下，金色刻度环微微发光",
  "水墨风格的圆形星盘图案，十二宫金色刻度与星点环绕",
  "古观星台上的青铜圭表，头顶银河横贯",
  "一枚悬浮的金色罗盘，周围星云缭绕",
  // 月相系列
  "一弯新月挂在墨色云海之上，月光如纱",
  "上弦月与三两疏星，远处水墨远山",
  "满月悬空，月晕层层晕开如水墨滴落",
  "月食过程的三个月影并列，金色光边",
  // 水晶矿石
  "一簇紫水晶在星光下折射微光，底部墨色岩石",
  "透明白水晶柱林立如山峰，顶端星光点点",
  "一颗悬浮的蓝色晶石，周围金色星尘环绕",
  // 极光与天象
  "水墨风格的绿色极光在夜空舞动，山峦剪影",
  "紫金色极光如绸带垂落雪山之巅",
  "流星雨划过夜空，数道金色轨迹",
  "日月同辉的奇景，金色太阳与银色月亮遥遥相对",
  // 四元素（星座分组意象）
  "一簇金色火焰在夜空下燃烧，火星飞舞如星屑",
  "厚重的墨色山岩与其上生长的一株金色小树",
  "一阵风卷起金色落叶盘旋上升融入星空",
  "深蓝海浪翻涌，浪尖泛起金色星光",
  // 季节星空
  "春夜桃花枝头缀满星光，花瓣飘落",
  "夏夜荷塘，萤火虫与星光交映，一朵墨荷绽放",
  "秋夜枫叶纷飞，叶隙间透出满天繁星",
  "冬夜雪松披雪，头顶北极星最亮",
  // 国风祥瑞与星空
  "一只白鹤展翅飞过星河，翅尖带起金色星尘",
  "一头水墨小鹿站在星光草原上回首望月",
  "两尾锦鲤在星空倒影的水面游弋成太极之形",
  "一只金色蝴蝶停在夜色中的花枝上，翅膀星光闪烁",
  "一条水墨青龙盘旋于云海星空之间",
  "一只凤凰尾羽化作流星划过夜空",
  // 光影氛围
  "数盏孔明灯缓缓升入星空，暖金色灯光",
  "山间一盏孤灯与漫天星斗对望",
  "星轨长曝光效果，同心圆金色轨迹围绕北极星",
  "云隙间泻下一道月光光柱照亮山谷",
  "水墨瀑布飞流直下，水雾中映出星光",
  "一座石拱桥横跨星光溪流，桥洞倒影成圆",
  "竹林小径尽头透出星空，竹叶染上银辉",
  "沙漠孤丘上空的璀璨银河，一行驼队剪影",
  "海面礁石上的灯塔，光束扫过星空",
  "梯田水面层层倒映星河，如碎镜铺展",
  "一扇古窗棂框住窗外星空，窗台一盏烛火",
];

const prompts = THEMES.map((t) => `星空氛围插画：${t}，${STYLE}`);
fs.mkdirSync(OUT, { recursive: true });
let fail = 0;
for (let i = 0; i < prompts.length; i++) {
  const name = `xingzuo-${String(START_NO + i).padStart(2, "0")}.jpg`;
  try {
    const r = await fetch("https://ark.cn-beijing.volces.com/api/v3/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ model: MODEL, prompt: prompts[i], size: "1024x1024", response_format: "url", watermark: false }),
    });
    const j = await r.json();
    const url = j.data?.[0]?.url;
    if (!url) throw new Error(JSON.stringify(j).slice(0, 200));
    const img = Buffer.from(await (await fetch(url)).arrayBuffer());
    fs.writeFileSync(`${OUT}/${name}`, img);
    console.log("ok", name, img.length);
  } catch (e) {
    fail++;
    console.error("fail", name, String(e).slice(0, 200));
    if (fail >= 3 && fail === i + 1) { console.error("连续失败（疑余额/权限），中止"); break; }
  }
}
console.log(`done: ${prompts.length - fail}/${prompts.length} ok`);

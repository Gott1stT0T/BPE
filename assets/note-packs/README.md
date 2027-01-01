# 音符材质包

BPE 的音符材质入口在**项目面板 → 音符材质**，也可以从**文件 → 导入音符材质包…**进入。材质包只属于当前项目，保存在项目媒体区，不会写入 RPE JSON。

## 示例包

`bpe-neon-sample.zip` 是原创示例包，根目录结构如下：

```text
info.yml
click.png        drag.png        flick.png       hold.png
click_mh.png     drag_mh.png     flick_mh.png    hold_mh.png
hit_fx.png
```

`bpe-neon-sample/` 是同一份内容解压后的文件，方便阅读或修改。可以直接导入 ZIP：

1. 打开 BPE 中的任意项目。
2. 在项目面板点击“音符材质”右侧的导入按钮，或按 `文件 → 导入音符材质包…`。
3. 选择 `assets/note-packs/bpe-neon-sample.zip`。
4. 查看器会立即使用该材质包；打开“音符材质”信息窗口可以预览并替换或清除。

## 兼容格式

BPE 支持 Phira / prpr 资源包的核心视觉文件：

- 必需：`click.png`、`drag.png`、`flick.png`、`hold.png`
- 同时音符变体：`click_mh.png`、`drag_mh.png`、`flick_mh.png`、`hold_mh.png`
- 打击特效图集：`hit_fx.png`
- 元数据：`info.yml`（或 `info.yaml`）

`info.yml` 中当前会使用的字段：

```yaml
name: BPE Neon Sample
author: "BPE contributors"
description: "Original neon sample pack for BPE."
holdAtlas: [80, 80]        # Hold 图集中尾巴、头部的像素高度
holdAtlasMH: [80, 80]      # 双押 Hold 的头尾高度
holdRepeat: true           # 中段重复还是拉伸
holdKeepHead: true         # Hold 触线后是否保留头部
hitFx: [4, 4]              # hit_fx.png 的横向、纵向帧数
hitFxDuration: 0.45        # 打击特效时长（秒）
hitFxScale: 1.0
hitFxRotate: false
hideParticles: true
```

包内的 `click.ogg`、`drag.ogg`、`flick.ogg`、`ending.ogg` 会被识别并列出，但 BPE 当前不播放材质包打击音效。`hitFxTinted`、`holdCompact` 等字段会保留但尚未完整实现。

## 重新生成示例包

需要 Python 3 与 Pillow：

```powershell
python tools/generate-sample-note-pack.py
```

脚本会重新生成 `bpe-neon-sample/` 与 `bpe-neon-sample.zip`。示例图片均由脚本程序化绘制，不包含外部素材。

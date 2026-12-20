# 批量主播剪辑

读 film、media。先确认素材根目录与交付边界。用本技能目录中的 python（Windows 可用 py -3）-B -X utf8 scripts/pair.py "素材目录" 只读清点。只扫本批原片，避免把交付版也扫进去。另见 [归组与交付](references/batch.md)。

1. 逐一检查 missing、empty、ambiguous 和 unmatched_texts。脚本只承认同目录同名或附加导出时间戳的文本。paired 表示命名吻合，仍需试听开头和尾句。无 TXT 可先分组。禁止将素材上传转写，除非本次明确授权。
2. 观察首尾、商品、服装与动作连续性，在既有排片表按「成片号｜主片｜补拍及源秒｜备用或重录｜实物证据｜待核疑词｜交付版」归组。每个文件有去向，不能按文件数承诺条数。
3. 通过 talking-head-editor 选段，luxury-product-research 查实物，english-caption-master 处理英文，audio-post 检查人声。按不同光线、距离和收音分组，先预览每组最难一条，核肤色、高光、暗纹及转身字幕再扩批。单条失败隔离，不改其余已核版。
4. video-quality-reviewer 逐条核最终文件。需要完整交付时交同名 MP4、字幕子目录 SRT 和记载待核项的索引。只要求排片时止于排片。遵守用户指定路径，保留旧版和独立工程。

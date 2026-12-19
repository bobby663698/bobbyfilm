# 从定稿 SRT 生成可编辑字幕轨

用本机 Python 3，在技能目录运行。项目原 Python 位于 E:/AI剪辑/.venv/Scripts/python.exe，先确认存在。以下路径和时长仅演示，换为实际值。

```powershell
& 'E:/AI剪辑/.venv/Scripts/python.exe' -B scripts/captions.py 'E:/film/cut.srt' --locked 'E:/film/locked.txt' --end-ms 30500
& 'E:/AI剪辑/.venv/Scripts/python.exe' -B scripts/captions.py 'E:/film/cut.srt' --locked 'E:/film/locked.txt' --end-ms 30500 --pages 'E:/film/subs_v2'
```

- 输入为 UTF-8 纯文字 SRT。locked 是独立定稿，去除编号和时间行，按空白分词比较，保留大小写和标点。没有定稿或成片时长时可分别省略参数，同时注明该项未查。
- 首条只读。检查格式、次序、重叠、零时长和越界。标准错误中的 review 提醒复查编号、行数和部分跨组金额，不会自动改字。遇硬错误停止，修上游后再运行。技术检查不核实原话与实际遮挡。
- 第二条只在工程根下新建指定目录，生成逐组 HTML 页面。标准输出为轨道片段。重读 bobbyfilm.html，合入空闲且未锁的字幕轨或新增必要的上层 section。已有轨道只合并内部 iframe，保持同轨无重叠。禁止重定向覆盖主文件。每页以自身 duration 控制结束。
- 预览时逐页调 #caption 的 top、width 和 font，初始居中位置只供试排。检查浏览器自动折行、字体回退和边缘。改词回到 SRT 并生成新目录，再迁移必要的定位。
- 项目反馈 F28 指出 V05 字幕偏下，V06 人物与特写采用不同高度。新片在原尺寸和手机尺度逐镜测试脸、手、包扣、图卡净空，禁止复制旧坐标。历史依据见 AI剪辑项目 docs/learning/feedback_registry.json。

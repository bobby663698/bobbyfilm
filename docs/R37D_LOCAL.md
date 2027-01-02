# BobbyFilm R37d 本机联调与发行说明

## 本机共享社区

Node 版本与仓库一致。本机开发者在私有目录初始化一次，另开终端运行服务。目录使用绝对路径，不在仓库、静态资源目录或安装目录中。下列命令适用于 Windows PowerShell。

```powershell
$private = Join-Path $env:LOCALAPPDATA 'BobbyFilm-Community/r37d/private'
node scripts/creator-local.mjs init $private 4511
node scripts/creator-local.mjs serve $private 4511
```

初始化使用独占新建，已有身份文件时拒绝重复初始化。服务仅监听 127.0.0.1。测试机已部署实例，若端口被占用先核对现有实例，不要再初始化。另开终端验证身份，或用经核对的桌面程序绝对路径打开指定身份。

```powershell
$private = Join-Path $env:LOCALAPPDATA 'BobbyFilm-Community/r37d/private'
node scripts/creator-local.mjs check $private 4511 author
node scripts/creator-local.mjs open $private 4511 author $app
```

首次使用每个身份时可设置显示名称。author 与 reader 是两个普通成员，均可投稿。moderator 可以审核其他成员的投稿。桌面程序采用单实例，换身份前务必从托盘完全退出，再用目标身份打开，进入社区核对名称。普通启动保留原设置。只给可信的本机程序传入身份。角色共用同一 Windows 账户，不能用来隔离该账户的其他操作者。不要将成员文件、密钥、测试数据或服务日志放进发行包。

共享服务可按原有 [社区配置](CREATOR_DIRECTORY.md) 单独部署。此轮只在回环地址测试，不对局域网或公网开放。OpenFilm 仍为公开目录来源。

## 英文本机语音

默认不启用。把绝对配置文件路径放入启动进程的 BOBBYFILM_OFFLINE_AUDIO 环境变量，或把 offline-audio.json 放在上述私有目录，由本机启动器仅传给本次打开的客户端。文件内容为 JSON，以下为字段示意。仅使用自己信任的环境，不接受来自工程、模板或社区的 Python 配置。

```json
{
  "python": "D:/private/venv/Scripts/python.exe",
  "runtime": "D:/private/runtime/kokoro-tts",
  "kokoro": "D:/private/models/kokoro-82m",
  "whisper": "D:/private/models/faster-whisper-tiny.en",
  "espeakLibrary": "D:/private/espeak/espeak-ng.dll",
  "espeakData": "D:/private/espeak/espeak-ng-data"
}
```

运行环境需有 NumPy、ONNX Runtime、Kokoro ONNX、Faster Whisper、eSpeak NG 与本机权重。配置正确后，重启客户端，在模型选项中选择 Local services。Kokoro 使用已安装的 af_heart、af_bella 英语音色。Faster Whisper Tiny English 用于识别英文。使用同一版本的 CLI 时可在临时项目中运行以下命令，按需使用其他输出名。

```text
bobbyfilm get voice --via local
bobbyfilm get tts --via local --model kokoro-82m --voice af_heart --text "Two shots." --out sample
bobbyfilm get asr --via local --model faster-whisper-tiny.en --src assets/audio/vo/sample.wav
```

每次调用独立进程，单段合成限 4000 字符，缺配置或音色时会报错。不要把这些音色传给其他提供商。生成结果由用户核听，字幕按实际音轨校对。该功能不提供图片或视频生成。其他服务原有配置维持不变。

## 批量调整、回滚与发布

批量调整回执保存在应用数据目录中，每工程只保留最近一份。重启后，若工程和修订、素材仍一致，可撤销该批次。此前只存在内存且已丢失的回执无法恢复。手改、锁定、核准等保护继续生效。预览混合批次时，已执行过的项目保留数量和回执，只提交剩余可执行的项目。停止后不会自动重做取消项。

发行方从干净分支按锁定版本安装。完整打包时使用干净的运行库输入。拷贝会过滤 .log 和数字轮转日志，若运行时目录又出现日志，构建会停止。保留原插件边界和安装器断言。安装版与升级版需在同一最终提交另行核对。打包时不要带上本机 Python、模型目录、开发日志、QA 文件、成员身份或私人目录。

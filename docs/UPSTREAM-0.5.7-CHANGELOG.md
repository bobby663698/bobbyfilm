# 上游 0.5.7 更新（已移植项见文末）

## 0.5.7

### Patch Changes

- [#635](https://github.com/upstream/repo/pull/635) Thanks [@FengYanYuan](https://github.com/FengYanYuan)! - Export source clips: the selected video and audio clips of a timeline become separate files, MP4 for video and 24-bit WAV for audio, each cut at its source in and out points, from the export window or the timeline's menu. Close the tabs to the left or right of a timeline tab, or all the others, and reopen a closed timeline from the + menu; the desktop's tab bar closes tabs the same way. Alt (Option on a Mac) and the mouse wheel zoom the timeline, Shift and the wheel scroll it sideways, and the shortcut list includes the mouse wheel. The Scroll timeline horizontally setting is removed: a choice saved with it no longer applies. H.264 and HEVC exports encoded on the processor at Standard and High quality use the fast preset of x264 and x265 instead of medium: they finish sooner, and their files are slightly larger.

- [#613](https://github.com/upstream/repo/pull/613) Thanks [@Supersynergy](https://github.com/Supersynergy)! - Export checkpoints work on Windows and Linux, as on a Mac: the finished video segments of an export are kept when Studio closes, and the next export with the same settings and source files continues from them. Cancelling an export discards its checkpoint, and a damaged segment is drawn again.

- [#594](https://github.com/upstream/repo/pull/594) Thanks [@SanguineLoki700](https://github.com/SanguineLoki700)! - On Windows, H.264 and HEVC exports at a target bitrate encode on NVENC, QSV or AMF hardware, falling back to the processor. `OPENFILM_ANGLE` chooses how the export browser draws: `d3d11`, `d3d9`, `gl`, `gles`, `metal`, `vulkan`, `swiftshader` or `default`.

- Windows exports keep within the computer's memory. An export does not start when memory is critically low, and it stops with a message when memory runs out while it renders; an automatic export that drew with several browsers tries once more with one. Only the video layers the current frame needs are loaded, a headless browser holding more than a quarter of the computer's memory (2 to 8 GB) is stopped, as on macOS and Linux, and optional preview proxies wait while an export runs.

- Windows exports make more use of the graphics card. When NVENC is busy, an export moves on to QSV, AMF and then the processor; MP4 wider than 4096 pixels is encoded as HEVC on the hardware; 10-bit HEVC from phones decodes through CUDA and 4K footage through NV12; pages animated only by CSS keyframes are drawn once and replayed by FFmpeg; and parts are scheduled by disk, memory and graphics load. Source files are read strictly, as on a Mac: a damaged packet stops the read, a hardware read is retried on the processor, and footage the processor cannot read either fails the export instead of leaving a held frame. ffprobe reads time out instead of waiting forever.

- [#659](https://github.com/upstream/repo/pull/659) On a Mac, an export restarts a crashed render worker once when finished segments were saved. Repeated cuts are reused in films longer than 60 seconds on the Mac and Windows desktops, and repeated audio on a Mac is looped instead of mixed again. On the Mac desktop, High quality MP4 exports carry 256 kb/s AAC instead of 192 kb/s. HEIC photos keep their full orientation, mirrored ones included, become PNG in editing projects, and a full disk is reported. Final Cut Pro projects retime fractional and slowed clips, and Blender (OpenTimelineIO) and Kdenlive projects link their sound more reliably. A clip trimmed past the end of its file says which clip and file to fix, editing project and draft exports name files without regard to case so that none overwrites another, and an export started while Studio is still starting or downloading Chromium waits for it, up to two minutes while Chromium downloads.

- [#662](https://github.com/upstream/repo/pull/662) When you switch conversations, the desktop checks that the view shows a picture. A view without one is asked to draw again after 2 seconds and is loaded again if it still has none 4 seconds later.

- [#661](https://github.com/upstream/repo/pull/661) Community cards and film pages refresh after a cover change, even before playback is available. The publish page retries while a cover is still rendering.

- Community refreshes its films in the background on each visit. The Films page opens on Featured, in the order the films were featured, instead of Popular. The home page shows up to 10 featured films, then the newest, browsing by date keeps a full first page, and films are no longer limited to the first 50.

- A clip with a LUT no longer leaves the viewer on its loading screen when its graded copy arrives before the first frame has loaded.

- On the Mac desktop, a CapCut draft export says which CapCut drafts folder it goes to and how to change it, and how to choose one when none is found.

- Cut: a caption split with Enter keeps its word art on both halves, and Backspace at the start of a caption's words joins it to the one before (Delete at their end, the one after) in one undo step.

- Chat: Manage skills, at the foot of the `/` list, opens your skills in the Library (Plugins & Skills › Skills) instead of the Community's skills to add.

- ElevenLabs: a voice search counts its words the way ElevenLabs does, with punctuation parting them, and keeps to its 30. If ElevenLabs still finds too many, the search runs again with fewer words instead of failing, and the result says so.

- Skills: one you ask the agent to make goes in your own skills folder, so every project has it. The agent is told where that folder is, and the chat's `/` list picks it up when the turn ends. A skill already made in a project's `skills/` folder can be moved to your skills from its page with Move to your skills. It then shows in every project and needs no allowing again after a change. If you already have one with that name, you are asked before it is replaced, and the old one goes to the Trash. When a project opens with skills not yet allowed, the notice's Review and allow now opens your skills, where those skills wait, instead of the Community's bookmarks.


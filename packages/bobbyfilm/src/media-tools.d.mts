/* The types of media-tools.mjs (the kernel's tools for media through ffmpeg). */
export interface MixFade { in: number; out: number; length: number; skip: number }
export interface MixClip { file: string; stream?: number; at: number; from: number; to?: number; volume: number; speed?: number; reverse?: boolean; fade?: MixFade; channels?: number; chain?: import('./sound-engine.mjs').Step[] }
export declare function audioClips(root: string, entry: string, clips: Array<{ src: string; stream?: number; at?: number; from?: number; to?: number; volume?: number; speed?: number; reverse?: boolean; fade?: readonly [number, number] }> | undefined, from?: number): MixClip[];
export declare function soundIndex(stream: number | undefined): number;
export declare function fadeFilter(fade: MixFade | undefined): string;
export declare function audioDirection(clip: { from: number; to?: number; reverse?: boolean }): string;
export declare function mix(clips: MixClip[], duration: number, file: string, codec?: string[], opts?: { limit?: boolean; signal?: AbortSignal }): Promise<void>;
export declare function mixGraph(clips: MixClip[], duration: number): { inputs: string[]; filter: string };
export declare const COMMAND_ROOM: number;
export declare function filterScriptOption(): Promise<string>;
export declare function kill(proc: import('node:child_process').ChildProcess): void;
export declare function ffmpeg(args: string[], opts?: { input?: boolean; timeoutMs?: number; what?: string; cwd?: string; signal?: AbortSignal; onFrames?: (frames: number) => void }): { proc: import('node:child_process').ChildProcess; done: Promise<void> };
export declare function outDir(root: string, sub: string): string;
export declare function hash(buf: Buffer): string;
export declare function knowAudioChannels(files: (string | { file: string; stream?: number })[], signal?: AbortSignal): Promise<void>;
export declare function checkSound<T extends { src: string }>(sound: T): T;
export declare function shown(path: string): string;
export declare const fmt: (t: number) => string;
export declare function write(stream: NodeJS.WritableStream, buf: Buffer | string): Promise<void>;
export declare function soundSources(root: string, entry: string, clips: Array<{ src: string; stream?: number; at?: number; from?: number; to?: number; volume?: number; speed?: number; reverse?: boolean; fade?: [number, number] }> | undefined, from: number): MixClip[];
export declare function audioChannels(file: string, stream?: number): number;
export declare function hasAudio(file: string, stream?: number): boolean;
export declare function renameWithRetry(part: string, out: string, signal?: AbortSignal | null, opts?: { rename?: (from: string, to: string) => void, delayMs?: number }): Promise<void>;
export declare function ffmpegOnPathVersion(): [number, number] | null;

export declare function windowsStorage(file: string, dev?: unknown): { kind: 'ssd' | 'hdd' | 'network' | 'unknown', device: string };
export declare function warmWindowsStorage(files?: string[]): Promise<void>;
export declare function probeByDisk<T>(items: T[], storage: (item: T) => ReturnType<typeof windowsStorage>, probe: (item: T) => Promise<void>, cores?: number, free?: number): Promise<void>;

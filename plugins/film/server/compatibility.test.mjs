import test from 'node:test';
import assert from 'node:assert/strict';
import { draftPlan, parseProbeText, serviceNotice } from './compatibility.mjs';

test('MKV and FLV with compatible H.264/HEVC go into a draft without transcoding', () => {
  const h264 = { codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 };
  const hevc = { codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160 };
  const aac = { codec_type: 'audio', codec_name: 'aac' };
  for (const container of ['mkv', 'flv']) {
    const p = draftPlan({ container, streams: [h264, aac] });
    assert.equal(p.transcode, false);
    assert.equal(p.remuxOnly, true);
    assert.equal(draftPlan({ container, streams: [hevc, aac] }).remuxOnly, true);
  }
  assert.equal(draftPlan({ container: 'mkv', streams: [{ ...h264, codec_name: 'vp9' }] }).transcode, true);
  assert.equal(draftPlan({ container: 'flv', streams: [h264], probeOk: false }).ok, false);
});

test('extra ffprobe output does not interrupt preview or draft parsing', () => {
  const probe = parseProbeText('ffprobe version 7.0\nWarning: extra metadata\n{"streams":[{"codec_name":"hevc"}],"format":{"format_name":"matroska,webm"}}\ntrailing noise');
  assert.equal(probe.streams[0].codec_name, 'hevc');
  assert.equal(parseProbeText('not json at all'), null);
});

test('service notices surface provider and resolution changes instead of silent fallback', () => {
  const seed = serviceNotice('seedance 2.6', { provider: 'openrouter', resolution: 480 });
  assert.equal(seed.resolution, 720);
  assert.equal(seed.resolutionChanged, true);
  assert.match(seed.notice, /720p/);
  const ali = serviceNotice('阿里音乐');
  assert.equal(ali.provider, 'aliyun');
  assert.equal(ali.silentFallback, false);
});

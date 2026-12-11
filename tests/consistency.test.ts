import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadProjectOutputs, discoverProjects } from '../server/parsers.ts';
import { buildTruthAssemblePayload } from '../server/truth.ts';
import { defaultTakeIndex, isLockedTake, keyframeRequirement, takeApprovalLabel } from '../src/takes.ts';

for (const [projectName, shot] of [
  ['fixture-alpha', 'SCENE_03B_SHOT_01'],
  ['future-project', 'SCENE_27Q_SHOT_19'],
]) {
test(`Studio groups data independently for ${projectName}`, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcontrol-consistency-'));
  try {
    const project = path.join(root, projectName);
    const sceneId = shot.split('_SHOT_')[0];
    const sceneTitle = `Scene ${sceneId.slice('SCENE_'.length)}: Lunch`;
    const tool = path.join(root, '.agents/plugins/openframe-animation-harness/tools/studio_toolkit');
    fs.mkdirSync(tool, { recursive: true });
    fs.mkdirSync(path.join(project, 'assets/keyframes'), { recursive: true });
    fs.mkdirSync(path.join(project, 'assets/videos'), { recursive: true });
    fs.mkdirSync(path.join(project, 'scripts'));
    fs.writeFileSync(path.join(project, 'movie_memory.db'), '');
    fs.writeFileSync(path.join(project, 'SERIES_BIBLE.md'), 'Demo');
    fs.writeFileSync(path.join(project, 'scripts/english-v2.txt'),
      `${sceneTitle}\n[${shot} | Target: 6s | Spoken: 2s]\nProtagonist:\nHello\nScene 40: Afternoon\nTransition from lunch: dissolve`);
    fs.writeFileSync(path.join(project, 'scripts/arabic-v2.txt'),
      `${sceneTitle}\n[${shot} | Duration: 6s | 2s]\nProtagonist:\nMarhaba`);
    fs.writeFileSync(path.join(project, 'assets/keyframes/SCENE_99_SHOT_99_frame_0.jpeg'), '');
    fs.writeFileSync(path.join(project, 'assets/videos/SCENE_99_SHOT_99.mp4'), '');
    const audio = [
      { id: 1, shot_id: shot, slot_key: `${shot}:DX:en:`, stem_type: 'DX', language: 'en', take_number: 1, audio_path: 'assets/en.wav', approval_status: 'approved', is_canonical: true, has_audio: 1 },
      { id: 2, shot_id: shot, slot_key: `${shot}:DX:en:`, stem_type: 'DX', language: 'en', take_number: 2, audio_path: '', approval_status: 'pending', is_canonical: false, has_audio: 0 },
      { id: 3, shot_id: shot, slot_key: `${shot}:DX:ar:`, stem_type: 'DX', language: 'ar', take_number: 1, audio_path: 'assets/ar.wav', approval_status: 'locked', is_canonical: true, has_audio: 1 },
      { id: 4, shot_id: shot, slot_key: `${shot}:SFX::click`, stem_type: 'SFX', cue_id: 'click', take_number: 1, audio_path: 'assets/click.wav', approval_status: 'locked', is_canonical: true, has_audio: 1 },
      { id: 5, shot_id: shot, slot_key: `${shot}:DX:fr:`, stem_type: 'DX', language: 'fr', take_number: 1, audio_path: 'assets/fr.wav', approval_status: 'approved', is_canonical: true, has_audio: 1 },
      { id: 6, shot_id: shot, slot_key: `${shot}:AMB::room`, stem_type: 'AMB', cue_id: 'room', take_number: 1, audio_path: 'assets/room.wav', approval_status: 'approved', is_canonical: true, has_audio: 1 },
      { id: 7, shot_id: shot, slot_key: `${shot}:MX::score`, stem_type: 'MX', cue_id: 'score', take_number: 1, audio_path: 'assets/score.wav', approval_status: 'approved', is_canonical: true, has_audio: 1 },
    ];
    const snapshot = {
      shots: [{ shot_id: shot, scene_id: sceneId, duration_seconds: 6 }],
      scenes: [{ scene_id: sceneId, narrative_title: 'Lunch' }],
      assets: [{ asset_id: 'LOC_PENDING', category: 'location', approval_status: 'pending' },
        { asset_id: 'VOICE_EN', category: 'voice', approval_status: 'pending' }], asset_takes: [],
      image_shots: [{ id: 1, shot_id: shot, frame_role: 'frame_0', take_number: 1, image_path: 'assets/keyframes/start.jpeg', approval_status: 'approved', is_canonical: true }],
      video_shots: [
        { id: 1, shot_id: shot, take_number: 1, video_path: 'assets/videos/accepted.mp4', approval_status: 'approved', is_canonical: true, conditioning_mode: 'start_frame_only', model: 'omni-1.2', prompt: 'Actual take prompt' },
        { id: 2, shot_id: shot, take_number: 2, video_path: 'assets/videos/pending.mp4', approval_status: 'pending', is_canonical: false },
      ], audio_shots: audio, signals: [], credits_summary: {
        total: 0, stages: { stage1Script: 0, stage2Plates: 0, stage3Keyframes: 0, stage4Video: 0, stage5Audio: 0 },
        details: {}, generations: {}, by_provider: [],
      },
    };
    fs.writeFileSync(path.join(tool, 'snapshot.json'), JSON.stringify(snapshot));
    fs.writeFileSync(path.join(tool, 'cli.py'), "from pathlib import Path\nprint(Path(__file__).with_name('snapshot.json').read_text())\n");
    const outputs = loadProjectOutputs(root, projectName);
    assert.deepEqual(outputs.scripts.pairedShots.map((p) => p.shotId), [shot]);
    assert.equal(outputs.scripts.pairedShots[0].en?.dialogue, 'Hello');
    assert.equal(outputs.scripts.pairedShots[0].ar?.dialogue, 'Marhaba');
    assert.equal(outputs.scripts.pairedShots[0].ar?.spokenDuration, '2s');
    assert.equal(outputs.scripts.pairedShots[0].en?.sceneTitle, sceneTitle);
    assert.deepEqual(outputs.keyframes.map((p) => p.shotId), [shot]);
    assert.deepEqual(outputs.videoPrompts.map((p) => p.shotId), [shot]);
    assert.equal(outputs.videoPrompts[0].renderedVideo?.name, 'accepted.mp4');
    const items = Object.values(outputs.truth!.items);
    assert.equal(items.find((it) => it.dbAssetId === 'LOC_PENDING')?.assetCategory, 'location');
    assert.equal(items.find((it) => it.dbAssetId === 'LOC_PENDING')?.approvedUri, undefined);
    assert.equal(items.find((it) => it.dbAssetId === 'VOICE_EN')?.assetCategory, 'voice');
    const dialogue = items.filter((it) => it.category === 'audio' && it.stemType === 'DX');
    assert.equal(dialogue.length, 3);
    assert.ok(dialogue.every((it) => it.candidates.every((c) => c.stemType === 'DX' && c.slotKey === it.slotKey)));
    assert.deepEqual(new Set(items.filter((it) => it.category === 'audio').map((it) => it.stemType)), new Set(['DX', 'SFX', 'AMB', 'MX']));
    assert.equal(new Set(items.filter((it) => it.category === 'audio').map((it) => it.slotKey)).size, 6);
    const english = dialogue.find((it) => it.language === 'en')!;
    assert.equal(english.status, 'approved');
    assert.equal(english.candidates.length, 2);
    assert.equal(defaultTakeIndex(english.candidates), 0);
    assert.equal(isLockedTake(english.candidates[0]), false);
    const assembly = JSON.parse(buildTruthAssemblePayload(outputs.truth!));
    assert.equal(assembly.source, 'movie_memory.db');
    assert.deepEqual(assembly.clips, ['assets/videos/accepted.mp4']);
    assert.deepEqual(assembly.voice_lines, [{ shotId: shot, file: 'assets/en.wav' }]);
    assert.deepEqual(JSON.parse(buildTruthAssemblePayload(outputs.truth!, 'fr')).voice_lines, [{ shotId: shot, file: 'assets/fr.wav' }]);
    const frenchOnly = { ...outputs.truth!, items: Object.fromEntries(items.filter((it) => !it.language || it.language === 'fr').map((it) => [it.id, it])) };
    assert.deepEqual(JSON.parse(buildTruthAssemblePayload(frenchOnly)).voice_lines, [{ shotId: shot, file: 'assets/fr.wav' }]);
    assert.deepEqual(JSON.parse(buildTruthAssemblePayload(outputs.truth!, 'FR')).voice_lines, [{ shotId: shot, file: 'assets/fr.wav' }]);
    const summary = discoverProjects(root)[0];
    assert.deepEqual(summary.stages.stage4Video, { done: true, label: 'Video Clips', count: 1, total: 1 });
    assert.equal(summary.stages.stage3Keyframes.requiredFN, 0);
    assert.equal(summary.stages.stage5Audio.count, 3);
    assert.deepEqual(summary.stages.stage2Plates, { done: false, label: 'Asset Plates', count: 0, total: 1 });
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});
}

test('previewing a pending take never makes it locked', () => {
  const pending = { id: 'pending', localUri: 'assets/pending.mp4', mediaUrl: '/pending', approvalStatus: 'pending' as const, createdAt: '' };
  assert.equal(defaultTakeIndex([pending]), 0);
  assert.equal(isLockedTake(pending), false);
  assert.equal(takeApprovalLabel(pending), 'Pending');
  assert.equal(takeApprovalLabel({ ...pending, approvalStatus: 'rejected' }), 'Rejected');
});

test('keyframe placeholders distinguish required, unnecessary and unrecorded frame roles', () => {
  const requirements = (mode: Parameters<typeof keyframeRequirement>[0]) =>
    (['0', 'N'] as const).map((side) => keyframeRequirement(mode, side));
  assert.deepEqual(requirements('start_end_frames'), ['Required', 'Required']);
  assert.deepEqual(requirements('start_frame_only'), ['Required', 'Not required']);
  for (const mode of ['reference_images', 'chain_continue', 'text_only'] as const) {
    assert.deepEqual(requirements(mode), ['Not required', 'Not required']);
  }
  assert.deepEqual(requirements('unknown'), ['Unrecorded', 'Unrecorded']);
});

// @ts-check
/**
 * The single production entry for the pure decision modules delivered in batches 2-6. server.mjs imports THIS file
 * (not each module) and calls `invoke(name, input)`. Every name is an explicit allow-list entry: an unknown name is
 * refused, so no caller can reach an arbitrary module. These are pure decisions — they never write a film; callers
 * that need an edit hand the returned ops to the ordinary edit route. Kept free of renderer/model/ACP dependencies.
 */
import * as uiWorkspace from './ui-workspace.mjs';
import * as libraryCollections from './library-collections.mjs';
import * as perfResilience from './perf-resilience.mjs';
import * as trimAdvanced from './trim-advanced.mjs';
import * as keyframesAnim from './keyframes-anim.mjs';
import * as toolActions from './tool-actions.mjs';
import * as colorSuite from './color-suite.mjs';
import * as audioSuite from './audio-suite.mjs';
import * as captionLayout from './caption-layout.mjs';
import * as communityStatus from './community-status.mjs';
import * as previewPerf from './preview-perf.mjs';
import * as advancedEffects from './advanced-effects.mjs';
import * as maskComposite from './mask-composite.mjs';
import * as colorAudioRefine from './color-audio-refine.mjs';
import * as templates from './templates.mjs';
import * as multicam from './multicam.mjs';
import * as parentingMotion from './parenting-motion.mjs';
import * as trackingComposite from './tracking-composite.mjs';
import * as deliveryRefine from './delivery-refine.mjs';
import * as regression from './regression.mjs';
import * as assistCandidates from './assist-candidates.mjs';
import * as assistScope from './assist-scope.mjs';
import { resolveRefineTargets } from './assist-refine.mjs';
import * as uiIsolation from './ui-isolation.mjs';
import * as versionSnapshots from './version-snapshots.mjs';
import * as editMoves from './edit-moves.mjs';
import * as captionSources from './caption-sources.mjs';

/**
 * Five delivered functions take positional arguments; the unified route passes one object. These adapters unwrap
 * named fields and validate them before calling, so a missing field is an explicit INVALID_INPUT instead of a
 * TypeError deep inside the function. Business refusals from the function pass through unchanged.
 * @param {any} input @param {string[]} keys
 */
function requireFields(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('input must be an object'), { code: 'INVALID_INPUT' });
  }
  const missing = keys.filter((k) => input[k] === undefined);
  if (missing.length) throw Object.assign(new Error(`missing: ${missing.join(', ')}`), { code: 'INVALID_INPUT' });
}

/** @type {Record<string, (input: any) => any>} */
const TABLE = {
  // batch 3
  'ui.workspace': uiWorkspace.workspaceLayout,
  'ui.plugins': uiWorkspace.pluginManage,
  'ui.polish': uiWorkspace.uiPolish,
  'library.collections': libraryCollections.collections,
  'library.migrate': libraryCollections.migrateProject,
  'perf.hwPath': perfResilience.hwPath,
  'perf.resources': perfResilience.resourceBudget,
  'perf.exportResume': perfResilience.exportResume,
  'edit.trimMove': trimAdvanced.trimMove,
  'edit.jlCut': trimAdvanced.jlCut,
  'edit.transition': trimAdvanced.transitionBounds,
  'edit.speedCurve': trimAdvanced.speedCurve,
  'edit.nested': trimAdvanced.nestedEdit,
  'anim.keyframes': keyframesAnim.keyframeBatch,
  'anim.curve': keyframesAnim.curveSample,
  'tool.action': toolActions.toolAction,
  'tool.capabilities': toolActions.capabilityTable,
  'color.adjust': colorSuite.colorAdjust,
  'color.scopes': colorSuite.scopes,
  'audio.chain': audioSuite.audioChain,
  'audio.eq': audioSuite.audioEQ,
  'caption.highlight': captionLayout.wordHighlight,
  'caption.safeArea': captionLayout.safeArea,
  // batch 4
  'community.status': communityStatus.communityStatus,
  'preview.cache': previewPerf.previewCache,
  'preview.contention': previewPerf.contention,
  'effect.frameInterp': advancedEffects.frameInterp,
  'effect.adjustLayer': advancedEffects.adjustLayer,
  'anim.spatialPath': advancedEffects.spatialPath,
  'anim.easingPreset': advancedEffects.easingPreset,
  'mask.path': maskComposite.maskPath,
  'mask.animation': maskComposite.maskAnimation,
  'mask.chromaKey': maskComposite.chromaKey,
  'mask.perspective': maskComposite.perspective,
  'color.local': colorAudioRefine.localColor,
  'color.match': colorAudioRefine.shotMatch,
  'audio.dynamics': colorAudioRefine.dynamics,
  'audio.ducking': colorAudioRefine.ducking,
  'template.product': templates.productTemplate,
  'regression.daily': regression.dailyRegression,
  'regression.mixed': regression.mixedEffectsRegression,
  // batch 5
  'multicam.sync': multicam.multicamSync,
  'multicam.export': multicam.multicamExport,
  'anim.parenting': parentingMotion.parenting,
  'anim.motionBlur': parentingMotion.motionBlur,
  'track.correction': trackingComposite.tracking,
  'track.composite': trackingComposite.compositeOrder,
  'color.consistency': deliveryRefine.colorConsistency,
  'audio.bus': deliveryRefine.audioBus,
  'audio.rework': deliveryRefine.audioRework,
  'template.brand': deliveryRefine.brandTemplate,
  'regression.complex': regression.complexRegression,
  // batch 2 (previously unintegrated)
  'assist.draft': assistCandidates.buildDraft,
  'assist.applyShots': (i) => { requireFields(i, ['draft', 'shotIds']); return assistCandidates.applyShots(i.draft, i.shotIds); },
  'assist.rework': assistCandidates.rework,
  'assist.reviewBatch': (i) => { requireFields(i, ['candidates', 'approvedIds', 'context']); return assistCandidates.reviewBatch(i.candidates, i.approvedIds, i.context); },
  'assist.frontMatter': assistScope.frontMatter,
  'assist.installedSkills': assistScope.installedSkills,
  'assist.scope': assistScope.scopeFor,
  'assist.refine': (i) => {
    requireFields(i, ['scope', 'doc']);
    if (!Array.isArray(i.doc?.tracks)) throw new Error('assist.refine: doc.tracks must be an array');
    const r = resolveRefineTargets(i.doc, i);
    return { ok: true, scope: r.scope, total: r.total, targets: r.targets.map((c) => c.id), skipped: r.skipped, unknown: r.unknown };
  },
  'ui.workspaceCreate': uiIsolation.createWorkspace,
  'ui.workspaceSwitch': (i) => { requireFields(i, ['ws', 'project']); return uiIsolation.switchProject(i.ws, i.project); },
  'ui.workspaceSave': (i) => { requireFields(i, ['ws', 'project', 'view']); return uiIsolation.saveView(i.ws, i.project, i.view); },
  'ui.workspaceClose': (i) => { requireFields(i, ['ws', 'project']); return uiIsolation.closeProject(i.ws, i.project); },
  'ui.batchEdit': uiIsolation.batchEdit,
  'ui.taskList': uiIsolation.taskList,
  'version.named': versionSnapshots.namedSnapshot,
  'version.restoreAsNew': versionSnapshots.restoreAsNew,
  'version.previewCopy': versionSnapshots.previewCopy,
  'version.lastComplete': versionSnapshots.lastComplete,
  'edit.planTrim': editMoves.planTrim,
  'edit.takeGroups': editMoves.takeGroups,
  'edit.cutByTranscript': editMoves.cutByTranscript,
  'edit.proxyGate': editMoves.proxyGate,
  'edit.visibleFrames': editMoves.visibleFrames,
  'edit.cacheKey': editMoves.cacheKey,
  'caption.sources': captionSources.captionSources,
  'caption.estimatedTiming': captionSources.estimatedTiming,
  'caption.wordsSurviveRetiming': captionSources.wordsSurviveRetiming,
};

/** @returns {string[]} every callable capability name, sorted — used by the discovery route. */
export function names() {
  return Object.keys(TABLE).sort();
}

/**
 * Call one capability by its allow-listed name.
 * @param {string} name @param {unknown} input
 * @returns {Promise<{ ok: boolean, value?: unknown, reason?: string, message?: string }>}
 */
export async function invoke(name, input) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(TABLE, name)) {
    return { ok: false, reason: 'UNKNOWN_CAPABILITY' };
  }
  try {
    return { ok: true, value: await TABLE[name](input) };
  } catch (/** @type {any} */ e) {
    return { ok: false, reason: e?.code ?? 'INVALID_INPUT', message: e instanceof Error ? e.message : String(e) };
  }
}

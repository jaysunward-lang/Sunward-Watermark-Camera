// Expo reports initial mount once on iOS, even though changing the mode,
// recovering from an interruption or flipping the camera needs a new check.
export type PreviewProbe = {
  sunwardPreviewStatus(video: boolean, front: boolean): Promise<string>;
};

export type CaptureMode = 'picture' | 'video' | 'silent';

// A new iOS view defaults to an unmuted photo session. Apply mute and
// confirm that session before enabling the movie output, even on a remount.
// This avoids briefly attaching an audio input as native props are applied.
export function cameraConfig(mode: CaptureMode, needsPriming: boolean) {
  const priming = mode === 'silent' && needsPriming;
  const video = mode !== 'picture' && !priming;
  return { video, mute: mode !== 'video', priming };
}

export function previewMessage(reason: string) {
  switch (reason) {
    case 'audio': return '麦克风不可用。通话中可以选择「无声录像」，只录画面。';
    case 'video': return '录像通道未就绪，请重新打开相机。';
    case 'photo': return '拍照功能未就绪，请重新打开相机。';
    case 'preview': return '取景画面没有启动，请重新打开相机。';
    default: return '相机未能启动，请检查是否有其他应用正在使用摄像头。';
  }
}

// Keep at most one native call in flight. The deadline also covers a stuck
// native queue. A response from an obsolete mode must never unlock the shutter.
export function watchPreview(
  probe: () => Promise<string>,
  complete: (error?: string) => void,
) {
  let active = true;
  let reason = 'session';
  let retry: ReturnType<typeof setTimeout>;
  const deadline = setTimeout(() => finish(previewMessage(reason)), 8000);
  function cancel() {
    active = false;
    clearTimeout(deadline);
    clearTimeout(retry);
  }
  function finish(error?: string) {
    if (!active) return;
    cancel();
    complete(error);
  }
  async function check() {
    try {
      reason = await probe();
    } catch {
      reason = 'session';
    }
    if (!active) return;
    if (reason === 'ready') finish();
    else retry = setTimeout(check, 160);
  }
  void check();
  return cancel;
}

export type RecordingPhase = 'starting' | 'recording' | 'stopping';
export const MAX_CLIP_SECONDS = 5 * 60;
export function clipTime(seconds: number) {
  const elapsed = Math.min(MAX_CLIP_SECONDS, Math.max(0, Math.floor(seconds)));
  return String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0');
}
type VideoResult = { uri: string } | undefined;
type Recorder = {
  recordAsync(options: { maxDuration: number; progressUpdateInterval: number }): Promise<VideoResult>;
  stopRecording(): void;
};
export class CaptureError extends Error {}

// Only the recorder can confirm elapsed time. If it stalls, ask for a normal
// stop first so a valid short clip still goes through the usual review screen.
export function startClip(
  camera: Recorder,
  update: (phase: RecordingPhase, seconds: number) => void,
  releaseLateFile: (uri: string) => void,
) {
  let phase: RecordingPhase = 'starting';
  let duration = 0;
  let finished = false;
  let stopSent = false;
  let timer: ReturnType<typeof setTimeout>;
  // The platform stops at the recording limit. Allow it time to finalize the file.
  const limit = setTimeout(() => stop(true), (MAX_CLIP_SECONDS + 5) * 1000);
  let resolve: (uri: string) => void;
  let reject: (error: Error) => void;
  const result = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });

  function finish(clip?: VideoResult, error?: unknown) {
    if (finished) {
      if (clip?.uri) releaseLateFile(clip.uri);
      return;
    }
    finished = true;
    clearTimeout(timer);
    clearTimeout(limit);
    if (clip?.uri) resolve(clip.uri);
    else reject(error instanceof Error ? error : new CaptureError('录像没有生成文件，请重新打开相机。'));
  }
  function requestStop() {
    if (stopSent || finished) return;
    stopSent = true;
    try { camera.stopRecording(); } catch (error) { finish(undefined, error); }
  }
  function stop(interrupted = false) {
    if (finished) return;
    if (phase !== 'stopping') {
      phase = 'stopping';
      update(phase, Math.floor(duration));
      clearTimeout(timer);
      timer = setTimeout(() => {
        requestStop();
        finish(undefined, new CaptureError(duration > 0
          ? '录像未能正常结束，请重新打开相机并检查可用空间。'
          : '录像没有启动，请重新打开相机。'));
      }, 6000);
    }
    // A tap before the first frame can be ignored by the native recorder.
    // In that case send the stop as soon as progress confirms a live recording.
    if (duration > 0 || interrupted) requestStop();
  }
  function progress(seconds: number) {
    if (finished || !Number.isFinite(seconds) || seconds <= duration) return;
    const updateClock = phase === 'starting' || Math.floor(seconds) !== Math.floor(duration);
    // A background interruption may have sent stop before the recorder started.
    if (duration === 0 && phase === 'stopping') stopSent = false;
    duration = seconds;
    if (phase === 'stopping') { requestStop(); return; }
    // Confirm the first frames promptly, without re-rendering the whole
    // finder or recreating the watchdog on every fractional progress event.
    if (!updateClock) return;
    phase = 'recording';
    update(phase, Math.floor(duration));
    clearTimeout(timer);
    timer = setTimeout(() => stop(true), 8000);
  }
  update('starting', 0);
  timer = setTimeout(() => stop(true), 6000);
  try {
    camera.recordAsync({ maxDuration: MAX_CLIP_SECONDS, progressUpdateInterval: 0.2 })
      .then(clip => finish(clip), error => finish(undefined, error));
  } catch (error) { finish(undefined, error); }
  return { result, progress, stop };
}

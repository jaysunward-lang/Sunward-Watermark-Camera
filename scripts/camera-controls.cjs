// Extend the Expo native view rather than simulating focus with a UI overlay.
// The installed version is pinned. Stop on an upstream source change.
const fs = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..', 'node_modules', 'expo-camera');
if (require(join(root, 'package.json')).version !== '58.0.15') {
  throw Error('Review camera-controls.cjs against the new Expo Camera native code.');
}
function before(file, anchor, addition) {
  const path = join(root, file);
  const code = fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  if (code.includes(addition)) return;
  if (code.split(anchor).length !== 2) throw Error('Camera patch mismatch: ' + file);
  fs.writeFileSync(path, code.replace(anchor, addition + anchor));
}
function replaceOnce(file, anchor, replacement) {
  const path = join(root, file);
  const code = fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  if (code.includes(replacement)) return;
  if (code.split(anchor).length !== 2) throw Error('Camera patch mismatch: ' + file);
  fs.writeFileSync(path, code.replace(anchor, replacement));
}

// Finish the preset change before trying to add the movie output. Use the
// existing configuration transaction and release the mic on return to photos.
const manager = 'ios/Current/CameraSessionManager.swift';
replaceOnce(manager, `    if delegate.mode == .video {
      if self.videoFileOutput == nil {
        self.setupMovieFileCapture(withSessionConfiguration: false)
      }
      self.updateSessionAudioIsMuted(withSessionConfiguration: false)
      self.updateSessionPreset(preset: delegate.videoQuality.toPreset(), withSessionConfiguration: false)
    } else {
      self.cleanupMovieFileCapture(withSessionConfiguration: false)`, `    if delegate.mode == .video {
      self.updateSessionPreset(preset: delegate.videoQuality.toPreset(), withSessionConfiguration: false)
      if self.videoFileOutput == nil {
        self.setupMovieFileCapture(withSessionConfiguration: false)
      }
      self.updateSessionAudioIsMuted(withSessionConfiguration: false)
    } else {
      self.cleanupMovieFileCapture(withSessionConfiguration: false)
      self.updateSessionAudioIsMuted(withSessionConfiguration: false)`);
replaceOnce(manager, '    if delegate.isMuted {', '    if delegate.isMuted || delegate.mode != .video {');
replaceOnce(manager, '    if !delegate.isMuted && delegate.mode == .video {', `    if !delegate.isMuted && delegate.mode == .video {
      if session.inputs.contains(where: { ($0 as? AVCaptureDeviceInput)?.device.hasMediaType(.audio) == true }) {
        return
      }`);
// onCameraReady fires on initial mount only. Check the actual session on its
// serial queue after prop updates, then inspect the preview layer on main.
before('ios/Current/CameraView.swift', '  func pausePreview() {', `
  func sunwardPreviewStatus(_ video: Bool, front: Bool, promise: Promise) {
    sessionQueue.async {
      let manager = self.sessionManager!
      guard self.session.isRunning, !self.session.isInterrupted,
            self.mode == (video ? CameraMode.video : CameraMode.picture),
            manager.currentDevice?.position == (front ? AVCaptureDevice.Position.front : AVCaptureDevice.Position.back)
      else {
        promise.resolve("session")
        return
      }
      if video {
        guard let output = manager.currentVideoFileOutput,
              output.connection(with: .video)?.isActive == true else {
          promise.resolve("video")
          return
        }
        if !self.isMuted && output.connection(with: .audio)?.isActive != true {
          promise.resolve("audio")
          return
        }
      } else if manager.currentPhotoOutput == nil || manager.currentVideoFileOutput != nil {
        promise.resolve("photo")
        return
      }
      DispatchQueue.main.async {
        let live = self.window != nil && self.previewLayer.isPreviewing
        promise.resolve(live ? "ready" : "preview")
      }
    }
  }

`);
before('ios/CameraViewModule.swift', '      AsyncFunction("pausePreview")', `
      AsyncFunction("sunwardPreviewStatus") { (view: CameraView, video: Bool, front: Bool, promise: Promise) in
        view.sunwardPreviewStatus(video, front: front, promise: promise)
      }

`);
before('ios/Current/CameraSessionManager.swift', '  func updateZoom() {', `
  func sunwardZoomRange() -> [Double] {
    guard let device = captureDeviceInput?.device else { return [1, 1] }
    return [Double(device.activeFormat.videoMaxZoomFactor / minZoomFactor),
            Double(device.maxAvailableVideoZoomFactor / minZoomFactor)]
  }

`);
before('ios/Current/CameraView.swift', '  func pausePreview() {', `
  func sunwardZoomRange() -> [Double] {
    return sessionManager.sunwardZoomRange()
  }

  func sunwardFocus(_ x: Double, _ y: Double) -> Bool {
    guard let device = sessionManager.currentDevice,
      bounds.width > 0, bounds.height > 0, device.isFocusPointOfInterestSupported else {
      return false
    }
    let mode: AVCaptureDevice.FocusMode = device.isFocusModeSupported(.continuousAutoFocus)
      ? .continuousAutoFocus : .autoFocus
    guard device.isFocusModeSupported(mode) else { return false }
    // Preview layer accounts for sensor rotation, aspect-fill crop and front mirroring.
    let tap = CGPoint(x: CGFloat(x) * bounds.width, y: CGFloat(y) * bounds.height)
    let point = previewLayer.captureDevicePointConverted(fromLayerPoint: tap)
    sessionQueue.async {
      do {
        try device.lockForConfiguration()
        defer { device.unlockForConfiguration() }
        device.focusPointOfInterest = point
        device.focusMode = mode
        if device.isExposurePointOfInterestSupported && device.isExposureModeSupported(.continuousAutoExposure) {
          device.exposurePointOfInterest = point
          device.exposureMode = .continuousAutoExposure
        }
      } catch {
        return
      }
    }
    return true
  }

`);
before('ios/CameraViewModule.swift', '      AsyncFunction("pausePreview")', `
      AsyncFunction("sunwardFocus") { (view: CameraView, x: Double, y: Double) -> Bool in
        return view.sunwardFocus(x, y)
      }

      AsyncFunction("sunwardZoomRange") { (view: CameraView) -> [Double] in
        return view.sunwardZoomRange()
      }

`);
const android = 'android/src/main/java/expo/modules/camera/';
before(android + 'ExpoCameraView.kt', '  fun pausePreview() {', `
  fun sunwardFocus(x: Float, y: Float): Boolean {
    val activeCamera = camera ?: return false
    val point = previewView.meteringPointFactory.createPoint(x * previewView.width, y * previewView.height)
    val action = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
      .setAutoCancelDuration(4, java.util.concurrent.TimeUnit.SECONDS).build()
    if (!activeCamera.cameraInfo.isFocusMeteringSupported(action)) return false
    activeCamera.cameraControl.startFocusAndMetering(action)
    return true
  }

`);
before(android + 'CameraViewModule.kt', '      AsyncFunction("pausePreview")', `
      AsyncFunction("sunwardFocus") { view: ExpoCameraView, x: Float, y: Float ->
        view.sunwardFocus(x, y)
      }

      AsyncFunction("sunwardZoomRange") { view: ExpoCameraView ->
        val maximum = view.camera?.cameraInfo?.zoomState?.value?.maxZoomRatio ?: 1f
        listOf(maximum, maximum)
      }

`);

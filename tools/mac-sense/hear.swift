// hear: the small helper behind 「她能听到的」 in Phrolova Companion. It records only the sound that chosen apps
// play (browsers, CapCut), through Core Audio process taps (macOS 14.2+), and writes it to stdout as 16 kHz mono
// 16-bit little-endian PCM. It never opens the microphone and never records any other app. Status goes to stderr,
// one JSON object per line.
//
//   hear processes                  the apps that are audio clients right now (JSON array on stdout)
//   hear permission                 whether system audio recording is allowed: granted | denied | unknown
//                                   (a preflight check; it never asks)
//   hear tap --bundle <id> ...      record the apps whose bundle id is <id> or starts with "<id>." (their helper
//                                   processes, e.g. com.google.Chrome.helper)
//
// The tap is rebuilt when those apps start or stop being audio clients, or the output device changes. The helper
// exits when its stdin closes (the app quit).
//
// Built on the Mac by the app with `swiftc -O` (Xcode command line tools). The tap and aggregate-device setup
// follows Apple's "Capturing system audio with Core Audio taps" and the open-source AudioCap (BSD-2) and
// AudioTee (MIT) projects.

import AudioToolbox
import CoreAudio
import Darwin
import Foundation

// MARK: - output

let errLock = NSLock()

func report(_ fields: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: fields) else { return }
    errLock.lock()
    FileHandle.standardError.write(data)
    FileHandle.standardError.write(Data([0x0A]))
    errLock.unlock()
}

func fail(_ message: String) -> Never {
    report(["event": "error", "message": message])
    exit(1)
}

struct HearError: Error, CustomStringConvertible {
    let description: String
    init(_ d: String) { description = d }
}

// MARK: - Core Audio properties

let systemObject = AudioObjectID(kAudioObjectSystemObject)

func globalAddress(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

func getProperty<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ initial: T) -> T? {
    var address = globalAddress(selector)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(object, &address, 0, nil, &size) == noErr, size > 0 else { return nil }
    var value = initial
    let err = withUnsafeMutablePointer(to: &value) { ptr in
        AudioObjectGetPropertyData(object, &address, 0, nil, &size, ptr)
    }
    return err == noErr ? value : nil
}

func getString(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
    guard let value: CFString = getProperty(object, selector, "" as CFString) else { return nil }
    let s = value as String
    return s.isEmpty ? nil : s
}

func processObjects() -> [AudioObjectID] {
    var address = globalAddress(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(systemObject, &address, 0, nil, &size) == noErr, size > 0 else { return [] }
    var list = [AudioObjectID](repeating: AudioObjectID(kAudioObjectUnknown), count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(systemObject, &address, 0, nil, &size, &list) == noErr else { return [] }
    return list
}

struct AudioClient {
    let object: AudioObjectID
    let pid: pid_t
    let bundle: String?
    let playing: Bool
}

func audioClients() -> [AudioClient] {
    processObjects().map { obj in
        AudioClient(
            object: obj,
            pid: getProperty(obj, kAudioProcessPropertyPID, pid_t(-1)) ?? -1,
            bundle: getString(obj, kAudioProcessPropertyBundleID),
            playing: (getProperty(obj, kAudioProcessPropertyIsRunningOutput, UInt32(0)) ?? 0) != 0
        )
    }
}

// MARK: - permission (TCC preflight: reads the setting, never shows a prompt)

func audioCapturePermission() -> String {
    guard let handle = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW),
          let symbol = dlsym(handle, "TCCAccessPreflight")
    else { return "unknown" }
    typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    let preflight = unsafeBitCast(symbol, to: Preflight.self)
    switch preflight("kTCCServiceAudioCapture" as CFString, nil) {
    case 0: return "granted"
    case 1: return "denied"
    default: return "unknown" // 2: not asked yet (seen on macOS 26); the first tap asks
    }
}

// MARK: - down-mixing to 16 kHz mono PCM16

final class Downmixer {
    let step: Double
    let isFloat: Bool
    let bytes: Int
    let nonInterleaved: Bool
    var sum: Float = 0
    var count = 0
    var phase: Double = 0
    var out: [Int16] = []

    init(format: AudioStreamBasicDescription) {
        let rate = format.mSampleRate > 0 ? format.mSampleRate : 48000
        step = rate / 16000
        isFloat = format.mFormatFlags & kAudioFormatFlagIsFloat != 0
        bytes = max(2, Int(format.mBitsPerChannel) / 8)
        nonInterleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
        out.reserveCapacity(3200)
    }

    @inline(__always) func sample(_ data: UnsafeMutableRawPointer, _ i: Int) -> Float {
        if isFloat {
            return bytes == 8 ? Float(data.load(fromByteOffset: i * 8, as: Double.self)) : data.load(fromByteOffset: i * 4, as: Float.self)
        }
        switch bytes {
        case 2: return Float(data.load(fromByteOffset: i * 2, as: Int16.self)) / 32768
        case 4: return Float(data.load(fromByteOffset: i * 4, as: Int32.self)) / 2_147_483_648
        default: return 0
        }
    }

    func consume(_ list: UnsafePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: list))
        if nonInterleaved {
            let frames = buffers.map { Int($0.mDataByteSize) / bytes }.min() ?? 0
            let n = Float(max(1, buffers.count))
            for f in 0..<frames {
                var v: Float = 0
                for b in buffers { if let data = b.mData { v += sample(data, f) } }
                push(v / n)
            }
        } else {
            guard let b = buffers.first, let data = b.mData else { return }
            let channels = max(1, Int(b.mNumberChannels))
            let frames = Int(b.mDataByteSize) / (bytes * channels)
            for f in 0..<frames {
                var v: Float = 0
                for c in 0..<channels { v += sample(data, f * channels + c) }
                push(v / Float(channels))
            }
        }
        if out.count >= 1600 { flush() }  // 100 ms
    }

    /// Averages the input samples that fall into each output sample (a box filter), which is enough for speech
    @inline(__always) func push(_ v: Float) {
        sum += v
        count += 1
        phase += 1
        if phase >= step {
            phase -= step
            let mean = sum / Float(count)
            sum = 0
            count = 0
            out.append(Int16(max(-1, min(1, mean)) * 32767))
        }
    }

    func flush() {
        guard !out.isEmpty else { return }
        let data = out.withUnsafeBufferPointer { Data(buffer: $0) }
        out.removeAll(keepingCapacity: true)
        FileHandle.standardOutput.write(data)
    }
}

// MARK: - the tap

@available(macOS 14.2, *)
final class Tap {
    let bundles: [String]
    let io = DispatchQueue(label: "hear.io", qos: .userInitiated)
    let control = DispatchQueue(label: "hear.control")
    var tapID = AudioObjectID(kAudioObjectUnknown)
    var deviceID = AudioObjectID(kAudioObjectUnknown)
    var procID: AudioDeviceIOProcID?
    var pids: [pid_t] = []
    var waiting = false
    var pending = false

    init(bundles: [String]) {
        self.bundles = bundles
    }

    func matching() -> [AudioClient] {
        let me = getpid()
        return audioClients().filter { c in
            guard let b = c.bundle, c.pid != me else { return false }
            return bundles.contains { b == $0 || b.hasPrefix($0 + ".") }
        }
    }

    /// Called on `control`: makes the tap match the apps that are audio clients now
    func rebuild(force: Bool) {
        let found = matching()
        let now = found.map { $0.pid }.sorted()
        if !force && now == pids && (tapID != AudioObjectID(kAudioObjectUnknown) || now.isEmpty) { return }
        stop()
        pids = now
        if found.isEmpty {
            if !waiting { report(["event": "waiting"]) }
            waiting = true
            return
        }
        waiting = false
        do {
            try start(found.map { $0.object })
            report(["event": "tapping", "pids": now.map { Int($0) }, "bundles": Array(Set(found.compactMap { $0.bundle })).sorted()])
        } catch {
            report(["event": "error", "message": "\(error)"])
            stop()
        }
    }

    func schedule(force: Bool) {
        if pending { return }
        pending = true
        control.asyncAfter(deadline: .now() + 0.5) {
            self.pending = false
            self.rebuild(force: force)
        }
    }

    func start(_ objects: [AudioObjectID]) throws {
        let description = CATapDescription(stereoMixdownOfProcesses: objects)
        description.uuid = UUID()
        description.muteBehavior = .unmuted
        description.isPrivate = true
        var tap = AudioObjectID(kAudioObjectUnknown)
        var err = AudioHardwareCreateProcessTap(description, &tap)
        guard err == noErr else { throw HearError("AudioHardwareCreateProcessTap failed: \(err)") }
        tapID = tap

        guard let format: AudioStreamBasicDescription = getProperty(tap, kAudioTapPropertyFormat, AudioStreamBasicDescription()) else {
            throw HearError("could not read the tap's format")
        }
        guard let output: AudioDeviceID = getProperty(systemObject, kAudioHardwarePropertyDefaultSystemOutputDevice, AudioDeviceID(kAudioObjectUnknown)),
              let outputUID = getString(output, kAudioDevicePropertyDeviceUID)
        else { throw HearError("no output device") }

        let aggregate: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Phrolova-hear",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceMainSubDeviceKey: outputUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outputUID]],
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: description.uuid.uuidString]],
        ]
        var device = AudioObjectID(kAudioObjectUnknown)
        err = AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &device)
        guard err == noErr else { throw HearError("AudioHardwareCreateAggregateDevice failed: \(err)") }
        deviceID = device

        let mixer = Downmixer(format: format)
        err = AudioDeviceCreateIOProcIDWithBlock(&procID, device, io) { _, inputData, _, _, _ in
            mixer.consume(inputData)
        }
        guard err == noErr else { throw HearError("AudioDeviceCreateIOProcIDWithBlock failed: \(err)") }
        err = AudioDeviceStart(device, procID)
        guard err == noErr else { throw HearError("AudioDeviceStart failed: \(err)") }
    }

    func stop() {
        if deviceID != AudioObjectID(kAudioObjectUnknown) {
            if let procID {
                AudioDeviceStop(deviceID, procID)
                AudioDeviceDestroyIOProcID(deviceID, procID)
            }
            AudioHardwareDestroyAggregateDevice(deviceID)
        }
        procID = nil
        deviceID = AudioObjectID(kAudioObjectUnknown)
        if tapID != AudioObjectID(kAudioObjectUnknown) { AudioHardwareDestroyProcessTap(tapID) }
        tapID = AudioObjectID(kAudioObjectUnknown)
    }

    func run() -> Never {
        report(["event": "permission", "state": audioCapturePermission()])
        var processes = globalAddress(kAudioHardwarePropertyProcessObjectList)
        AudioObjectAddPropertyListenerBlock(systemObject, &processes, control) { _, _ in self.schedule(force: false) }
        var output = globalAddress(kAudioHardwarePropertyDefaultSystemOutputDevice)
        AudioObjectAddPropertyListenerBlock(systemObject, &output, control) { _, _ in self.schedule(force: true) }
        // in case a change notification is missed
        let timer = DispatchSource.makeTimerSource(queue: control)
        timer.schedule(deadline: .now() + 5, repeating: 5)
        timer.setEventHandler { self.rebuild(force: false) }
        timer.resume()
        control.async { self.rebuild(force: true) }
        // the app closes our stdin when it quits or stops listening
        Thread.detachNewThread {
            while !FileHandle.standardInput.availableData.isEmpty {}
            self.control.sync { self.stop() }
            exit(0)
        }
        dispatchMain()
    }
}

// MARK: - main

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "processes":
    guard #available(macOS 14.2, *) else { fail("needs macOS 14.2 or later") }
    let list: [[String: Any]] = audioClients().map { c in
        ["pid": Int(c.pid), "bundle": c.bundle ?? NSNull(), "playing": c.playing]
    }
    let data = (try? JSONSerialization.data(withJSONObject: list, options: [.prettyPrinted, .sortedKeys])) ?? Data("[]".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
case "permission":
    print(audioCapturePermission())
case "tap":
    guard #available(macOS 14.2, *) else { fail("needs macOS 14.2 or later") }
    var bundles: [String] = []
    var i = 1
    while i < args.count {
        if args[i] == "--bundle", i + 1 < args.count {
            bundles.append(args[i + 1])
            i += 2
        } else {
            fail("unknown argument: \(args[i])")
        }
    }
    if bundles.isEmpty { fail("give at least one --bundle") }
    Tap(bundles: bundles).run()
default:
    fail("usage: hear processes | hear permission | hear tap --bundle <id> ...")
}

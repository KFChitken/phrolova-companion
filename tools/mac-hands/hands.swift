// The mouse and keyboard she uses for level 3 (「用鼠标键盘帮你做事」), only while a task you asked for or allowed
// is running. Compiled on first use (xcrun swiftc), like tools/mac-sense/hear.swift, into userData/hands/.
//
// One JSON object per line on stdin, one answer per line on stdout ({"ok":true,...} or {"ok":false,"error":"..."}).
// Coordinates are in points, from the top left of the main display (what CGEvent uses).
//
// ops: trusted {prompt}, screen, cursor, front, move {x,y}, click {x?,y?,button,count,mods}, down, up,
//      drag {x,y,x2,y2,mods}, scroll {x?,y?,dx,dy,mods}, type {text}, key {combo,repeat}, hold {combo,seconds}
//
// Posting events needs the Accessibility permission (系统设置 → 隐私与安全性 → 辅助功能 → 弗洛洛).
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

let source = CGEventSource(stateID: .hidSystemState)

func reply(_ dict: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: dict), let line = String(data: data, encoding: .utf8) {
        print(line)
    }
}

func sleepFor(_ seconds: Double) { usleep(useconds_t(max(0, seconds) * 1_000_000)) }

// US-layout virtual key codes, by the names Claude's computer tool uses (xdotool style) and a few plain ones
let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
    "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "equal": 24, "9": 25,
    "7": 26, "-": 27, "minus": 27, "8": 28, "0": 29, "]": 30, "bracketright": 30, "o": 31, "u": 32, "[": 33,
    "bracketleft": 33, "i": 34, "p": 35, "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39, "apostrophe": 39,
    "k": 40, ";": 41, "semicolon": 41, "\\": 42, "backslash": 42, ",": 43, "comma": 43, "/": 44, "slash": 44, "n": 45,
    "m": 46, ".": 47, "period": 47, "tab": 48, "space": 49, "`": 50, "grave": 50, "backspace": 51, "escape": 53,
    "esc": 53, "f17": 64, "f18": 79, "f19": 80, "f20": 90, "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100,
    "f9": 101, "f11": 103, "f13": 105, "f16": 106, "f14": 107, "f10": 109, "f12": 111, "f15": 113, "help": 114,
    "home": 115, "page_up": 116, "pageup": 116, "prior": 116, "delete": 117, "f4": 118, "end": 119, "f2": 120,
    "page_down": 121, "pagedown": 121, "next": 121, "f1": 122, "left": 123, "right": 124, "down": 125, "up": 126,
    "kp_enter": 76, "kp_0": 82, "kp_1": 83, "kp_2": 84, "kp_3": 85, "kp_4": 86, "kp_5": 87, "kp_6": 88, "kp_7": 89,
    "kp_8": 91, "kp_9": 92
]

let modifierFlags: [String: CGEventFlags] = [
    "shift": .maskShift, "ctrl": .maskControl, "control": .maskControl, "alt": .maskAlternate, "option": .maskAlternate,
    "opt": .maskAlternate, "super": .maskCommand, "cmd": .maskCommand, "command": .maskCommand, "meta": .maskCommand,
    "win": .maskCommand, "fn": .maskSecondaryFn
]

let modifierKeys: [String: CGKeyCode] = [
    "shift": 56, "ctrl": 59, "control": 59, "alt": 58, "option": 58, "opt": 58, "super": 55, "cmd": 55, "command": 55,
    "meta": 55, "win": 55
]

func flags(_ names: [String]) -> CGEventFlags {
    var f: CGEventFlags = []
    for n in names { if let m = modifierFlags[n.lowercased()] { f.insert(m) } }
    return f
}

func modsOf(_ any: Any?) -> [String] {
    if let s = any as? String { return s.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
    if let a = any as? [String] { return a }
    return []
}

func point(_ req: [String: Any], _ xKey: String = "x", _ yKey: String = "y") -> CGPoint? {
    guard let x = req[xKey] as? Double, let y = req[yKey] as? Double else { return nil }
    return CGPoint(x: x, y: y)
}

func cursor() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }

func move(to p: CGPoint) {
    post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
}

func click(at p: CGPoint, button: String, count: Int, mods: [String]) {
    let (downType, upType, btn): (CGEventType, CGEventType, CGMouseButton) = {
        switch button {
        case "right": return (.rightMouseDown, .rightMouseUp, .right)
        case "middle": return (.otherMouseDown, .otherMouseUp, .center)
        default: return (.leftMouseDown, .leftMouseUp, .left)
        }
    }()
    move(to: p)
    sleepFor(0.05)
    let f = flags(mods)
    for i in 1...max(1, min(3, count)) {
        for type in [downType, upType] {
            let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: btn)
            e?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
            e?.flags = f
            post(e)
            sleepFor(0.02)
        }
        sleepFor(0.06)
    }
}

func button(down: Bool) {
    let p = cursor()
    post(CGEvent(mouseEventSource: source, mouseType: down ? .leftMouseDown : .leftMouseUp, mouseCursorPosition: p, mouseButton: .left))
}

func drag(from a: CGPoint, to b: CGPoint, mods: [String]) {
    let f = flags(mods)
    move(to: a)
    sleepFor(0.05)
    let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: a, mouseButton: .left)
    down?.flags = f
    post(down)
    let steps = 20
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        let e = CGEvent(mouseEventSource: source, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)
        e?.flags = f
        post(e)
        sleepFor(0.015)
    }
    let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: b, mouseButton: .left)
    up?.flags = f
    post(up)
}

func scroll(dx: Int32, dy: Int32, mods: [String]) {
    // one "click" of a wheel is a line; Claude's amounts are small numbers of clicks, so a few lines each
    let e = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: dy * 3, wheel2: dx * 3, wheel3: 0)
    e?.flags = flags(mods)
    post(e)
}

func typeText(_ text: String) {
    // typed as text (any language), not as key presses: a few characters per event
    let units = Array(text.utf16)
    var i = 0
    while i < units.count {
        let chunk = Array(units[i..<min(i + 16, units.count)])
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
            chunk.withUnsafeBufferPointer { e?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: $0.baseAddress) }
            post(e)
        }
        sleepFor(0.03)
        i += 16
    }
}

/** "cmd+shift+t", "Return", "ctrl+a": the modifiers and the one key (null when the key is unknown) */
func parseCombo(_ combo: String) -> (mods: [String], key: CGKeyCode?, name: String) {
    var parts = combo.split(separator: "+", omittingEmptySubsequences: false).map { String($0).trimmingCharacters(in: .whitespaces) }
    // "ctrl++" means the plus key
    if combo.hasSuffix("++") { parts = Array(parts.dropLast(2)) + ["+"] }
    let name = parts.last ?? ""
    let mods = parts.dropLast().map { $0.lowercased() }
    let lower = name.lowercased()
    if modifierKeys[lower] != nil && mods.isEmpty { return ([], modifierKeys[lower], lower) }
    return (Array(mods), keyCodes[lower], name)
}

func press(_ combo: String, repeatCount: Int, holdFor seconds: Double? = nil) -> String? {
    let (mods, key, name) = parseCombo(combo)
    let f = flags(mods)
    guard let code = key else {
        // a single character not on the table (a Chinese one, say) is typed
        if mods.isEmpty && name.count == 1 { typeText(name); return nil }
        return "不认识的键：\(name)"
    }
    for m in mods { if let mc = modifierKeys[m] { let e = CGEvent(keyboardEventSource: source, virtualKey: mc, keyDown: true); e?.flags = f; post(e) } }
    for _ in 0..<max(1, min(100, repeatCount)) {
        let d = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
        d?.flags = f
        post(d)
        if let s = seconds { sleepFor(min(300, s)) } else { sleepFor(0.02) }
        let u = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
        u?.flags = f
        post(u)
        sleepFor(0.03)
    }
    for m in mods.reversed() { if let mc = modifierKeys[m] { post(CGEvent(keyboardEventSource: source, virtualKey: mc, keyDown: false)) } }
    return nil
}

func axString(_ el: AXUIElement, _ attr: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
    return v as? String
}

func front() -> [String: Any] {
    var out: [String: Any] = ["ok": true]
    if let app = NSWorkspace.shared.frontmostApplication {
        out["bundle"] = app.bundleIdentifier ?? ""
        out["app"] = app.localizedName ?? ""
    }
    let system = AXUIElementCreateSystemWide()
    var focused: CFTypeRef?
    if AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused) == .success, let f = focused {
        let el = f as! AXUIElement
        out["role"] = axString(el, kAXRoleAttribute) ?? ""
        out["subrole"] = axString(el, kAXSubroleAttribute) ?? ""
    }
    return out
}

/// The app whose ordinary window is on top at a point (floating panels such as her own pet, the Dock and menus are
/// skipped: they are not where a click lands for long). Reading window bounds needs no permission; names are not read.
func appAt(_ p: CGPoint) -> [String: Any] {
    var out: [String: Any] = ["ok": true, "bundle": "", "app": ""]
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return out }
    for w in list {
        guard (w[kCGWindowLayer as String] as? Int) == 0,
              let b = w[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: b as CFDictionary),
              rect.contains(p),
              let pid = w[kCGWindowOwnerPID as String] as? Int32 else { continue }
        if let alpha = w[kCGWindowAlpha as String] as? Double, alpha <= 0 { continue }
        if let app = NSRunningApplication(processIdentifier: pid) {
            out["bundle"] = app.bundleIdentifier ?? ""
            out["app"] = app.localizedName ?? ""
        }
        return out
    }
    return out
}

while let line = readLine() {
    guard let data = line.data(using: .utf8), let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let op = req["op"] as? String else {
        reply(["ok": false, "error": "bad request"])
        continue
    }
    switch op {
    case "trusted":
        let prompt = (req["prompt"] as? Bool) ?? false
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
        reply(["ok": true, "trusted": AXIsProcessTrustedWithOptions(opts)])
    case "screen":
        let b = CGDisplayBounds(CGMainDisplayID())
        reply(["ok": true, "w": b.width, "h": b.height])
    case "cursor":
        let p = cursor()
        reply(["ok": true, "x": p.x, "y": p.y])
    case "front":
        reply(front())
    case "at":
        reply(appAt(point(req) ?? cursor()))
    case "move":
        guard let p = point(req) else { reply(["ok": false, "error": "no point"]); continue }
        move(to: p)
        reply(["ok": true])
    case "click":
        click(at: point(req) ?? cursor(), button: (req["button"] as? String) ?? "left", count: (req["count"] as? Int) ?? 1, mods: modsOf(req["mods"]))
        reply(["ok": true])
    case "down", "up":
        button(down: op == "down")
        reply(["ok": true])
    case "drag":
        guard let a = point(req), let b = point(req, "x2", "y2") else { reply(["ok": false, "error": "no points"]); continue }
        drag(from: a, to: b, mods: modsOf(req["mods"]))
        reply(["ok": true])
    case "scroll":
        if let p = point(req) { move(to: p); sleepFor(0.05) }
        scroll(dx: Int32((req["dx"] as? Int) ?? 0), dy: Int32((req["dy"] as? Int) ?? 0), mods: modsOf(req["mods"]))
        reply(["ok": true])
    case "type":
        typeText((req["text"] as? String) ?? "")
        reply(["ok": true])
    case "key", "hold":
        let err = press((req["combo"] as? String) ?? "", repeatCount: (req["repeat"] as? Int) ?? 1, holdFor: op == "hold" ? ((req["seconds"] as? Double) ?? 1) : nil)
        if let err = err { reply(["ok": false, "error": err]) } else { reply(["ok": true]) }
    default:
        reply(["ok": false, "error": "unknown op \(op)"])
    }
}

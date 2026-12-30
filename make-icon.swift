import AppKit

// Draws the app icon (1024 px) and writes it as a PNG. Usage: make-icon out.png
let px = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
    isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: px, height: px)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// Rounded-square body with the standard Mac icon margins. With --square (phone home screens and browser tabs, which
// round the corners themselves) the colour fills the whole picture and the drawing is a little larger.
let square = CommandLine.arguments.contains("--square")
let body = square ? NSBezierPath(rect: NSRect(x: 0, y: 0, width: 1024, height: 1024)) : NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(srgbRed: 0.09, green: 0.49, blue: 0.47, alpha: 1), ending: NSColor(srgbRed: 0.05, green: 0.30, blue: 0.36, alpha: 1))!.draw(in: body, angle: -90)

if square {
    let t = NSAffineTransform()
    t.translateX(by: 512, yBy: 512)
    t.scale(by: 1.14)
    t.translateX(by: -512, yBy: -512)
    t.concat()
}
let centre = NSPoint(x: 512, y: 512)
// Faint full ring, then a bright three-quarter ring: the day's readiness.
let track = NSBezierPath()
track.appendArc(withCenter: centre, radius: 250, startAngle: 0, endAngle: 360)
track.lineWidth = 58
NSColor.white.withAlphaComponent(0.22).setStroke()
track.stroke()
let ring = NSBezierPath()
ring.appendArc(withCenter: centre, radius: 250, startAngle: 90, endAngle: 90 - 280, clockwise: true)
ring.lineWidth = 58
ring.lineCapStyle = .round
NSColor.white.setStroke()
ring.stroke()

// A heartbeat line through the middle.
let pulse = NSBezierPath()
pulse.move(to: NSPoint(x: 352, y: 512))
pulse.line(to: NSPoint(x: 432, y: 512))
pulse.line(to: NSPoint(x: 474, y: 600))
pulse.line(to: NSPoint(x: 538, y: 418))
pulse.line(to: NSPoint(x: 584, y: 512))
pulse.line(to: NSPoint(x: 672, y: 512))
pulse.lineWidth = 40
pulse.lineCapStyle = .round
pulse.lineJoinStyle = .round
NSColor(srgbRed: 1.0, green: 0.83, blue: 0.45, alpha: 1).setStroke()
pulse.stroke()

NSGraphicsContext.restoreGraphicsState()
let out = CommandLine.arguments.dropFirst().first(where: { !$0.hasPrefix("--") }) ?? "icon-1024.png"
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))

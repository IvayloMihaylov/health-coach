import Cocoa
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

// Health Coach: a small native Mac app. One window (a web view showing the bundled screen), a Settings menu,
// and a clock that asks the screen to refresh every hour. Uses only frameworks that ship with macOS.

private let scheme = "coach"
private let canvasLight = NSColor(srgbRed: 0xF5 / 255.0, green: 0xF4 / 255.0, blue: 0xEF / 255.0, alpha: 1)

/// Serves the bundled screen (HTML, CSS, JS) to the web view. Nothing in the window is loaded from the internet.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private let types = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "json": "application/json", "svg": "image/svg+xml", "png": "image/png",
    ]
    init(root: URL) { self.root = root.standardizedFileURL }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let fileURL = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        guard fileURL.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: fileURL) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let headers = [
            "Content-Type": types[fileURL.pathExtension.lowercased()] ?? "application/octet-stream",
            "Content-Length": String(data.count), "Cache-Control": "no-cache",
        ]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// In developer test runs the window sits off screen so it never appears on the desktop.
final class CoachWindow: NSWindow {
    var allowOffscreen = false
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        allowOffscreen ? frameRect : super.constrainFrameRect(frameRect, to: screen)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate {
    private var window: CoachWindow!
    private var webView: WKWebView!
    private var timer: Timer?
    private var activity: NSObjectProtocol?
    private var uiTest: (script: String, output: String)?
    private var uiTestStarted = false
    private var pageReady = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        var size = NSSize(width: 1240, height: 880)
        if let i = args.firstIndex(of: "--ui-test"), args.count > i + 2 {
            uiTest = (args[i + 1], args[i + 2])
            if let j = args.firstIndex(of: "--size"), args.count > j + 1 {
                let parts = args[j + 1].split(separator: "x").compactMap { Double($0) }
                if parts.count == 2 { size = NSSize(width: parts[0], height: parts[1]) }
            }
        }
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        if testDataDir != nil, let look = env["COACH_APPEARANCE"] { NSApp.appearance = NSAppearance(named: look == "dark" ? .darkAqua : .aqua) }
        buildMenus()

        let config = WKWebViewConfiguration()
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web")
        config.setURLSchemeHandler(BundleSchemeHandler(root: webRoot), forURLScheme: scheme)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "native")
        config.websiteDataStore = .nonPersistent()
        if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }  // keep refreshing while the window is hidden

        webView = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.autoresizingMask = [.width, .height]
        webView.allowsMagnification = false

        window = CoachWindow(
            contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = appName
        window.minSize = NSSize(width: 520, height: 560)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.backgroundColor = NSColor(name: nil) { ap in
            ap.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(srgbRed: 0x16 / 255.0, green: 0x18 / 255.0, blue: 0x1B / 255.0, alpha: 1) : canvasLight
        }
        webView.underPageBackgroundColor = window.backgroundColor
        window.contentView = webView
        if uiTest != nil {
            window.allowOffscreen = true
            window.setFrameOrigin(NSPoint(x: -30000, y: -30000))
            window.orderFront(nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 150) {
                FileHandle.standardError.write("ui-test timed out\n".data(using: .utf8)!)
                exit(2)
            }
        } else {
            window.center()
            window.setFrameAutosaveName("MainWindow")
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        webView.load(URLRequest(url: URL(string: "\(scheme)://app/index.html")!))

        guard uiTest == nil else { return }
        // The screen decides whether an hour has passed; this just nudges it every few minutes and on wake.
        timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in self?.tick("timer") }
        timer?.tolerance = 30
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) { self?.tick("wake") }
        }
        // Stops macOS putting the hourly refresh to sleep when the window is closed. The Mac can still sleep normally.
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep], reason: "Hourly Garmin and weather refresh")
    }

    private func tick(_ why: String) {
        guard pageReady else { return }
        webView.evaluateJavaScript("window.Coach && Coach.tick('\(why)')", completionHandler: nil)
    }

    func applicationDidBecomeActive(_ notification: Notification) { tick("active") }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    // MARK: Requests from the screen

    private func reply(_ handler: @escaping (Any?, String?) -> Void, _ value: [String: Any]) {
        DispatchQueue.main.async { handler(value, nil) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == scheme,
            let m = message.body as? [String: Any], let op = m["op"] as? String
        else { return replyHandler(nil, "Bad request") }
        let str: (String) -> String = { (m[$0] as? String) ?? "" }

        switch op {
        case "info":
            var info: [String: Any] = ["version": appVersion, "keys": KeyStore.shared.status(), "login": loginState(), "test": uiTest != nil]
            if let now = env["COACH_NOW"], !now.isEmpty { info["now"] = now }
            replyHandler(info, nil)

        case "store.get":
            replyHandler(["value": Store.get(str("name")) as Any], nil)
        case "store.set":
            replyHandler(["ok": Store.set(str("name"), str("value"))], nil)

        case "keys.status":
            replyHandler(KeyStore.shared.status(), nil)
        case "keys.set":
            let name = str("name")
            let value = str("value").trimmingCharacters(in: .whitespacesAndNewlines)
            let ok = KeyStore.shared.set(name, value.isEmpty ? nil : value)
            Task {
                if name == "garmin" { await GarminClient.shared.forget() }
                var st = KeyStore.shared.status()
                st["ok"] = ok
                self.reply(replyHandler, st)
            }

        case "garmin.get":
            let query = (m["query"] as? [String: String]) ?? [:]
            Task { self.reply(replyHandler, await GarminClient.shared.get(path: str("path"), query: query)) }
        case "garmin.test":
            Task { self.reply(replyHandler, await GarminClient.shared.test()) }

        case "intervals.test":
            Task { self.reply(replyHandler, await IntervalsClient.shared.test()) }
        case "intervals.push":
            let known = (m["knownId"] as? NSNumber)?.intValue
            Task { self.reply(replyHandler, await IntervalsClient.shared.push(payload: str("payload"), knownId: known)) }
        case "intervals.remove":
            guard let id = (m["id"] as? NSNumber)?.intValue else { return replyHandler(["ok": false, "error": "No workout to remove."], nil) }
            Task { self.reply(replyHandler, await IntervalsClient.shared.remove(id: id)) }

        case "net.get":
            guard var url = URL(string: str("url")), url.scheme == "https", let host = url.host, Net.allowedHosts.contains(host) else {
                return replyHandler(["ok": false, "error": "not_allowed"], nil)
            }
            // Developer tests only: send the forecast and radar requests to a local stand-in server.
            if testDataDir != nil, host == "api.open-meteo.com", let base = env["COACH_WEATHER_BASE"], !base.isEmpty,
                let swapped = URL(string: base + url.path + "?" + (url.query ?? "")) { url = swapped }
            if testDataDir != nil, host == "api.rainviewer.com", let base = env["COACH_RADAR_BASE"], !base.isEmpty,
                let swapped = URL(string: base + url.path) { url = swapped }
            Task {
                let r = await Net.send("GET", url, headers: ["Accept": "application/json"])
                self.reply(replyHandler, ["ok": r.status >= 200 && r.status < 300, "status": r.status, "body": r.status == 0 ? "" : r.text])
            }

        case "net.image":
            // One small picture (a radar or map tile), handed to the screen as text so nothing in the window loads from the internet.
            guard var url = URL(string: str("url")), url.scheme == "https", let host = url.host, Net.imageHostAllowed(host) else {
                return replyHandler(["ok": false, "error": "not_allowed"], nil)
            }
            if testDataDir != nil, let base = env["COACH_RADAR_BASE"], !base.isEmpty, let swapped = URL(string: base + url.path) { url = swapped }
            Task {
                let r = await Net.send("GET", url, headers: ["Accept": "image/png,image/jpeg,image/*"], timeout: 20)
                // Trust the file itself, not the label on it: PNG and JPEG files start with fixed bytes.
                let head = [UInt8](r.body.prefix(4))
                let type = head.starts(with: [0x89, 0x50, 0x4E, 0x47]) ? "image/png" : (head.starts(with: [0xFF, 0xD8]) ? "image/jpeg" : "")
                guard r.status >= 200, r.status < 300, !type.isEmpty, r.body.count < 1_500_000 else {
                    return self.reply(replyHandler, ["ok": false, "status": r.status])
                }
                self.reply(replyHandler, ["ok": true, "type": type, "data": r.body.base64EncodedString()])
            }

        case "ai.ask":
            Task {
                self.reply(replyHandler, await AIClient.shared.ask(
                    provider: str("provider"), geminiModel: str("geminiModel"), openaiModel: str("openaiModel"), system: str("system"), user: str("user")))
            }
        case "ai.models":
            Task { self.reply(replyHandler, await AIClient.shared.models(provider: str("provider"))) }

        case "cal.status":
            let st = CalendarBridge.shared.status()
            replyHandler(["status": st, "calendars": st == "granted" ? CalendarBridge.shared.calendars() : []], nil)
        case "cal.request":
            CalendarBridge.shared.request { st in
                self.reply(replyHandler, ["status": st, "calendars": st == "granted" ? CalendarBridge.shared.calendars() : []])
            }
        case "cal.events":
            let (id, from, to) = (str("id"), str("from"), str("to"))
            DispatchQueue.global(qos: .userInitiated).async { self.reply(replyHandler, CalendarBridge.shared.events(calendarId: id, from: from, to: to)) }
        case "cal.busy":
            let (ids, from, to) = ((m["ids"] as? [String]) ?? [], str("from"), str("to"))
            DispatchQueue.global(qos: .userInitiated).async { self.reply(replyHandler, CalendarBridge.shared.busy(ids: ids, from: from, to: to)) }
        case "cal.apply":
            let id = str("id")
            let create = (m["create"] as? [[String: Any]]) ?? [], update = (m["update"] as? [[String: Any]]) ?? [], remove = (m["remove"] as? [String]) ?? []
            DispatchQueue.global(qos: .userInitiated).async {
                self.reply(replyHandler, CalendarBridge.shared.apply(calendarId: id, create: create, update: update, remove: remove))
            }
        case "pane":
            let panes = [
                "accounts": "x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension",
                "calendarPrivacy": "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
            ]
            if let p = panes[str("which")], let url = URL(string: p) { NSWorkspace.shared.open(url) }
            replyHandler(["ok": true], nil)

        case "open":
            if let url = URL(string: str("url")), url.scheme == "https" { NSWorkspace.shared.open(url) }
            replyHandler(["ok": true], nil)
        case "dataFolder":
            NSWorkspace.shared.open(dataDir)
            replyHandler(["ok": true], nil)
        case "login.set":
            replyHandler(setLogin((m["enabled"] as? Bool) ?? false), nil)
        case "export":
            exportBackup(str("content"), kind: str("kind"), replyHandler)
        case "import":
            importBackup(replyHandler)
        case "log":
            logLine("screen: " + String(str("text").prefix(600)))
            replyHandler(["ok": true], nil)
        default:
            replyHandler(nil, "Unknown request")
        }
    }

    // MARK: Open at login

    private func loginState() -> [String: Any] {
        if #available(macOS 13.0, *) {
            return ["supported": true, "enabled": SMAppService.mainApp.status == .enabled]
        }
        return ["supported": false, "enabled": false]
    }
    private func setLogin(_ on: Bool) -> [String: Any] {
        guard #available(macOS 13.0, *) else { return ["ok": false, "supported": false, "enabled": false] }
        var problem = ""
        do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { problem = error.localizedDescription }
        var out = loginState()
        out["ok"] = problem.isEmpty
        if !problem.isEmpty { out["error"] = problem }
        return out
    }

    // MARK: Backup

    private func exportBackup(_ content: String, kind: String = "", _ reply: @escaping (Any?, String?) -> Void) {
        let ics = kind == "ics"
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        func write(_ url: URL) {
            do { try content.data(using: .utf8)!.write(to: url, options: .atomic); reply(["saved": true, "name": url.lastPathComponent], nil) } catch { reply(["saved": false, "error": "Could not save the file."], nil) }
        }
        if let p = env["COACH_EXPORT_PATH"], !p.isEmpty { return write(URL(fileURLWithPath: ics ? p + ".ics" : p)) }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = ics ? "health-coach-workouts-\(f.string(from: Date())).ics" : "health-coach-backup-\(f.string(from: Date())).json"
        panel.allowedContentTypes = ics ? [UTType(filenameExtension: "ics") ?? .data] : [.json]
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { r in
            if r == .OK, let url = panel.url { write(url) } else { reply(["saved": false], nil) }
        }
    }
    private func importBackup(_ reply: @escaping (Any?, String?) -> Void) {
        func read(_ url: URL) {
            if let d = try? Data(contentsOf: url), d.count < 5_000_000, let s = String(data: d, encoding: .utf8) { reply(["content": s], nil) } else { reply(["error": "Could not read that file."], nil) }
        }
        if let p = env["COACH_IMPORT_PATH"], !p.isEmpty { return read(URL(fileURLWithPath: p)) }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.allowsMultipleSelection = false
        panel.message = "Choose an Health Coach backup file"
        panel.beginSheetModal(for: window) { r in
            if r == .OK, let url = panel.url { read(url) } else { reply([:], nil) }
        }
    }

    // MARK: Web view behaviour

    /// Stay inside the app; any other link opens in the normal browser.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if url.scheme == scheme || url.scheme == "about" { return decisionHandler(.allow) }
        if url.scheme == "https" { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageReady = true
        guard let test = uiTest, !uiTestStarted else { return }
        uiTestStarted = true
        let source = (try? String(contentsOfFile: test.script, encoding: .utf8)) ?? "return 'no script'"
        webView.callAsyncJavaScript(source, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): print("RESULT: \(value)")
            case .failure(let error): print("SCRIPT ERROR: \(error.localizedDescription) \((error as NSError).userInfo)")
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                let cfg = WKSnapshotConfiguration()
                cfg.afterScreenUpdates = true
                webView.takeSnapshot(with: cfg) { image, _ in
                    if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                        try? png.write(to: URL(fileURLWithPath: test.output))
                    }
                    exit(0)
                }
            }
        }
    }

    /// If the web view's helper process ever stops, reload the screen instead of leaving a blank window.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        logLine("web content process ended; reloading")
        pageReady = false
        webView.load(URLRequest(url: URL(string: "\(scheme)://app/index.html")!))
    }

    // MARK: Menus

    private func js(_ code: String) {
        if !window.isVisible { window.makeKeyAndOrderFront(nil) }
        webView.evaluateJavaScript("window.Coach && \(code)", completionHandler: nil)
    }
    @objc private func menuSettings() { js("Coach.openSettings()") }
    @objc private func menuRefresh() { js("Coach.refresh(true)") }
    @objc private func menuAsk() { js("Coach.focusAsk()") }
    @objc private func menuHelp() { js("Coach.openHelp()") }
    @objc private func menuExport() { js("Coach.exportBackup()") }
    @objc private func menuCalendar() { js("Coach.syncCalendar()") }
    @objc private func menuGarminPage() { NSWorkspace.shared.open(URL(string: "https://connect.garmin.com/app/settings/personalApiToken")!) }
    @objc private func showDataFolder() { NSWorkspace.shared.open(dataDir) }
    @objc private func showWindow() { window.makeKeyAndOrderFront(nil) }
    @objc private func zoomIn() { webView.pageZoom = min(webView.pageZoom + 0.1, 2.0) }
    @objc private func zoomOut() { webView.pageZoom = max(webView.pageZoom - 0.1, 0.6) }
    @objc private func zoomReset() { webView.pageZoom = 1.0 }

    private func buildMenus() {
        let main = NSMenu()
        func item(_ title: String, _ action: Selector?, _ key: String = "", target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.target = target
            return i
        }
        func add(_ menu: NSMenu) { let holder = NSMenuItem(); holder.submenu = menu; main.addItem(holder) }

        let app = NSMenu()
        app.addItem(item("About \(appName)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))))
        app.addItem(.separator())
        app.addItem(item("Settings…", #selector(menuSettings), ",", target: self))
        app.addItem(.separator())
        app.addItem(item("Hide \(appName)", #selector(NSApplication.hide(_:)), "h"))
        let others = item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h")
        others.keyEquivalentModifierMask = [.command, .option]
        app.addItem(others)
        app.addItem(item("Show All", #selector(NSApplication.unhideAllApplications(_:))))
        app.addItem(.separator())
        app.addItem(item("Quit \(appName)", #selector(NSApplication.terminate(_:)), "q"))
        add(app)

        let file = NSMenu(title: "File")
        file.addItem(item("Ask for a Workout…", #selector(menuAsk), "n", target: self))
        file.addItem(.separator())
        file.addItem(item("Update Everything", #selector(menuRefresh), "r", target: self))
        file.addItem(item("Sync Calendar Now", #selector(menuCalendar), "k", target: self))
        file.addItem(.separator())
        file.addItem(item("Export Backup…", #selector(menuExport), "e", target: self))
        file.addItem(item("Show Data Folder in Finder", #selector(showDataFolder), target: self))
        file.addItem(.separator())
        file.addItem(item("Close Window", #selector(NSWindow.performClose(_:)), "w"))
        add(file)

        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo", Selector(("undo:")), "z"))
        let redo = item("Redo", Selector(("redo:")), "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(redo)
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        edit.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
        add(edit)

        let view = NSMenu(title: "View")
        view.addItem(item("Actual Size", #selector(zoomReset), "0", target: self))
        view.addItem(item("Zoom In", #selector(zoomIn), "+", target: self))
        view.addItem(item("Zoom Out", #selector(zoomOut), "-", target: self))
        add(view)

        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
        windowMenu.addItem(item("Zoom", #selector(NSWindow.performZoom(_:))))
        windowMenu.addItem(.separator())
        windowMenu.addItem(item(appName, #selector(showWindow), "1", target: self))
        add(windowMenu)
        NSApp.windowsMenu = windowMenu

        let help = NSMenu(title: "Help")
        help.addItem(item("How the Coach Decides", #selector(menuHelp), "?", target: self))
        help.addItem(item("Garmin Personal API Key Page", #selector(menuGarminPage), target: self))
        add(help)
        NSApp.helpMenu = help

        NSApp.mainMenu = main
    }
}

// MARK: - Entry point

if CommandLine.arguments.contains("--calendar-selftest") {
    print(CalendarBridge.shared.selfTest())
    exit(0)
}
if CommandLine.arguments.contains("--calendar-status") {   // developer check; never shows a permission prompt
    print(CalendarBridge.shared.status())
    exit(0)
}
if CommandLine.arguments.contains("--keychain-selftest") {
    print(KeyStore.selfTest())
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(CommandLine.arguments.contains("--ui-test") ? .accessory : .regular)
app.run()

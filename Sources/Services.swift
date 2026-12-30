import Foundation
import Security

// Health Coach - everything that talks to the outside world or to disk.
// The window (a web view) never sees an API key: it asks this layer to fetch, and gets data back.

let appName = "Health Coach"
let bundleID = "local.healthcoach"
let env = ProcessInfo.processInfo.environment

/// A separate data folder (set by tests) keeps test runs away from the real settings and the Keychain.
let testDataDir: URL? = {
    if let p = env["COACH_DATA_DIR"], !p.isEmpty { return URL(fileURLWithPath: p, isDirectory: true) }
    return nil
}()
let dataDir: URL = {
    if let t = testDataDir { return t }
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    return base.appendingPathComponent(appName, isDirectory: true)
}()

func logLine(_ text: String) {
    let url = dataDir.appendingPathComponent("coach.log")
    let stamp = ISO8601DateFormatter().string(from: Date())
    guard let data = "\(stamp) \(text)\n".data(using: .utf8) else { return }
    try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
    if let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? Int, size > 1_000_000 {
        try? FileManager.default.removeItem(at: url)
    }
    if let h = try? FileHandle(forWritingTo: url) {
        defer { try? h.close() }
        _ = try? h.seekToEnd()
        try? h.write(contentsOf: data)
    } else {
        try? data.write(to: url)
    }
}

// MARK: - Small JSON files (settings, last readings, suggestion log)

enum Store {
    static let names: Set<String> = ["settings", "cache", "log", "ai", "sent", "ask"]

    static func url(_ name: String) -> URL { dataDir.appendingPathComponent("\(name).json") }

    static func get(_ name: String) -> String? {
        guard names.contains(name), let d = try? Data(contentsOf: url(name)) else { return nil }
        return String(data: d, encoding: .utf8)
    }

    @discardableResult
    static func set(_ name: String, _ value: String) -> Bool {
        guard names.contains(name), let d = value.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) != nil else { return false }
        do {
            try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
            try d.write(to: url(name), options: .atomic)
            return true
        } catch { return false }
    }
}

// MARK: - API keys: macOS Keychain (one item), never written to the settings file

final class KeyStore {
    static let shared = KeyStore()
    static let names = ["garmin", "gemini", "openai", "intervals"]
    private let service = bundleID
    private let account = "api-keys"
    private var cache: [String: String]?
    private(set) var lastError: String?
    private let lock = NSLock()

    private var fileURL: URL? { testDataDir?.appendingPathComponent("keys.json") }

    private func load() -> [String: String] {
        if let c = cache { return c }
        var out: [String: String] = [:]
        lastError = nil
        if let f = fileURL {
            if let d = try? Data(contentsOf: f), let j = try? JSONSerialization.jsonObject(with: d) as? [String: String] { out = j }
        } else {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            if status == errSecSuccess, let d = item as? Data, let j = try? JSONSerialization.jsonObject(with: d) as? [String: String] {
                out = j
            } else if status != errSecItemNotFound && status != errSecSuccess {
                lastError = "The Mac's Keychain did not allow access to your saved keys (code \(status)). Open Settings and enter them again."
                return out  // not cached: try again next time
            }
        }
        cache = out
        return out
    }

    private func save(_ keys: [String: String]) -> Bool {
        guard let d = try? JSONSerialization.data(withJSONObject: keys) else { return false }
        if let f = fileURL {
            do {
                try FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
                try d.write(to: f, options: .atomic)
                try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: f.path)
            } catch { lastError = "Could not save the key."; return false }
        } else {
            let match: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
            var status: OSStatus
            if keys.isEmpty {
                status = SecItemDelete(match as CFDictionary)
                if status == errSecItemNotFound { status = errSecSuccess }
            } else {
                status = SecItemUpdate(match as CFDictionary, [kSecValueData as String: d] as CFDictionary)
                if status == errSecItemNotFound {
                    var add = match
                    add[kSecValueData as String] = d
                    add[kSecAttrLabel as String] = "\(appName) API keys"
                    status = SecItemAdd(add as CFDictionary, nil)
                }
            }
            if status != errSecSuccess {
                lastError = "The Mac's Keychain refused to save the key (code \(status))."
                return false
            }
        }
        lastError = nil
        cache = keys
        return true
    }

    func get(_ name: String) -> String? {
        lock.lock(); defer { lock.unlock() }
        let v = load()[name]
        return (v?.isEmpty ?? true) ? nil : v
    }

    func set(_ name: String, _ value: String?) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard KeyStore.names.contains(name) else { return false }
        var keys = load()
        if lastError != nil && cache == nil { keys = [:] }  // unreadable item: replace it
        if let v = value, !v.isEmpty { keys[name] = v } else { keys.removeValue(forKey: name) }
        return save(keys)
    }

    func status() -> [String: Any] {
        lock.lock(); defer { lock.unlock() }
        let keys = load()
        var out: [String: Any] = ["storage": fileURL == nil ? "keychain" : "file"]
        for n in KeyStore.names {
            let v = keys[n] ?? ""
            out[n] = ["set": !v.isEmpty, "hint": v.count >= 8 ? String(v.suffix(4)) : ""]
        }
        if let e = lastError { out["error"] = e }
        return out
    }

    /// Developer check: writes, reads and removes a throwaway Keychain item under a different account name.
    static func selfTest() -> String {
        let match: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: bundleID, kSecAttrAccount as String: "self-test"]
        SecItemDelete(match as CFDictionary)
        var add = match
        add[kSecValueData as String] = "ok".data(using: .utf8)!
        let a = SecItemAdd(add as CFDictionary, nil)
        var read = match
        read[kSecReturnData as String] = true
        var item: CFTypeRef?
        let r = SecItemCopyMatching(read as CFDictionary, &item)
        let value = (item as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        let d = SecItemDelete(match as CFDictionary)
        return "add=\(a) read=\(r) value=\(value) delete=\(d)"
    }
}

// MARK: - HTTP

struct HTTPResult {
    var status: Int      // 0 = could not connect
    var body: Data
    var headers: [AnyHashable: Any]
    var text: String { String(data: body, encoding: .utf8) ?? "" }
}

enum Net {
    static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 30
        c.timeoutIntervalForResource = 120
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.httpCookieStorage = nil
        c.urlCache = nil
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    static func send(_ method: String, _ url: URL, headers: [String: String] = [:], body: Data? = nil, timeout: TimeInterval = 30) async -> HTTPResult {
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("\(appName.replacingOccurrences(of: " ", with: ""))/\(appVersion) (macOS)", forHTTPHeaderField: "User-Agent")
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        req.httpBody = body
        do {
            let (data, resp) = try await session.data(for: req)
            let http = resp as? HTTPURLResponse
            return HTTPResult(status: http?.statusCode ?? 0, body: data, headers: http?.allHeaderFields ?? [:])
        } catch {
            return HTTPResult(status: 0, body: Data(error.localizedDescription.utf8), headers: [:])
        }
    }

    /// The window may only read public weather and place look-ups through this app.
    static let allowedHosts: Set<String> = ["api.open-meteo.com", "geocoding-api.open-meteo.com", "api.postcodes.io", "api.rainviewer.com"]

    /// Pictures the window may ask for: rain radar tiles (RainViewer) and the plain map behind them (Esri).
    static func imageHostAllowed(_ host: String) -> Bool {
        host == "server.arcgisonline.com" || host == "rainviewer.com" || host.hasSuffix(".rainviewer.com")
    }
}

let appVersion = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.0"

func jsonString(_ obj: Any) -> String {
    guard JSONSerialization.isValidJSONObject(obj), let d = try? JSONSerialization.data(withJSONObject: obj) else { return "null" }
    return String(data: d, encoding: .utf8) ?? "null"
}

// MARK: - Garmin Connect Personal API

actor GarminClient {
    static let shared = GarminClient()
    private let base: String = (env["COACH_GARMIN_BASE"].flatMap { $0.isEmpty ? nil : $0 } ?? "https://personal.connectapi.garmin.com").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    private let tokenPath = "/personalapitoken-service/personal-api/personal-api-key/token"
    private var token: String?
    private var tokenExp: TimeInterval = 0
    private var tokenForKey: String?
    private var tokenTask: Task<(String?, String), Never>?
    private var backoffUntil: Date?

    func forget() { token = nil; tokenExp = 0; tokenForKey = nil; backoffUntil = nil }

    private func jwtExpiry(_ jwt: String) -> TimeInterval {
        let parts = jwt.split(separator: ".")
        guard parts.count == 3 else { return Date().timeIntervalSince1970 + 23 * 3600 }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        if let d = Data(base64Encoded: b64), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let e = j["exp"] as? Double { return e }
        return Date().timeIntervalSince1970 + 23 * 3600
    }

    /// Swaps the personal key for Garmin's 24-hour access token. Returns (token, problem).
    private func fetchToken(_ key: String) async -> (String?, String) {
        guard let url = URL(string: base + tokenPath) else { return (nil, "network") }
        let r = await Net.send("POST", url, headers: ["Authorization": "ApiKey \(key)", "Accept": "*/*"], body: Data())
        if r.status == 0 { return (nil, "network") }
        if r.status == 401 || r.status == 403 { return (nil, "rejected") }
        if r.status == 429 { noteRateLimit(r); return (nil, "rate_limited") }
        let t = r.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard r.status == 200, t.split(separator: ".").count == 3, !t.contains(" ") else {
            logLine("garmin token: unexpected reply, status \(r.status)")
            return (nil, "http_\(r.status)")
        }
        token = t
        tokenExp = jwtExpiry(t)
        tokenForKey = key
        return (t, "")
    }

    private func currentToken(force: Bool = false) async -> (String?, String) {
        guard let key = KeyStore.shared.get("garmin") else { return (nil, "no_key") }
        if !force, let t = token, tokenForKey == key, tokenExp - Date().timeIntervalSince1970 > 3600 { return (t, "") }
        if let running = tokenTask { return await running.value }
        let task = Task { await self.fetchToken(key) }
        tokenTask = task
        let out = await task.value
        tokenTask = nil
        return out
    }

    private func noteRateLimit(_ r: HTTPResult) {
        var wait: TimeInterval = 15 * 60
        if let s = r.headers["Retry-After"] as? String, let n = TimeInterval(s) { wait = min(max(n, 60), 6 * 3600) }
        backoffUntil = Date().addingTimeInterval(wait)
        logLine("garmin: rate limited, pausing for \(Int(wait)) s")
    }

    private static let safePath = try! NSRegularExpression(pattern: "^/[A-Za-z0-9._~/-]+$")

    /// GET one Personal API page. Reply: ok/status/json (as text), or error = no_key | rejected | rate_limited | network | http_NNN.
    func get(path: String, query: [String: String]) async -> [String: Any] {
        guard GarminClient.safePath.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)) != nil, !path.contains(".."), !path.contains("//") else {
            return ["ok": false, "error": "bad_path"]
        }
        if let until = backoffUntil, until > Date() {
            return ["ok": false, "error": "rate_limited", "retryAfter": Int(until.timeIntervalSinceNow)]
        }
        var comps = URLComponents(string: base + path)
        if !query.isEmpty { comps?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        guard let url = comps?.url else { return ["ok": false, "error": "bad_path"] }

        for attempt in 0..<2 {
            let (tok, problem) = await currentToken(force: attempt == 1)
            guard let t = tok else { return ["ok": false, "error": problem] }
            let r = await Net.send("GET", url, headers: ["Authorization": "Bearer \(t)", "Accept": "*/*"])
            if r.status == 401 && attempt == 0 { continue }  // token ended early: get a new one once
            if r.status == 0 { return ["ok": false, "error": "network"] }
            if r.status == 401 || r.status == 403 { return ["ok": false, "error": r.status == 401 ? "rejected" : "http_403", "status": r.status] }
            if r.status == 429 { noteRateLimit(r); return ["ok": false, "error": "rate_limited", "retryAfter": Int(backoffUntil?.timeIntervalSinceNow ?? 900)] }
            if r.status == 204 || (r.status == 200 && r.body.isEmpty) { return ["ok": true, "status": r.status, "json": "null"] }
            if r.status >= 200 && r.status < 300 {
                guard r.body.count < 8_000_000, (try? JSONSerialization.jsonObject(with: r.body, options: [.fragmentsAllowed])) != nil else {
                    return ["ok": false, "error": "not_json", "status": r.status]
                }
                return ["ok": true, "status": r.status, "json": r.text]
            }
            return ["ok": false, "error": "http_\(r.status)", "status": r.status]
        }
        return ["ok": false, "error": "rejected"]
    }

    /// Used by the "Test" button: can we sign in, and does a simple page come back?
    func test() async -> [String: Any] {
        forget()
        let (tok, problem) = await currentToken(force: true)
        guard tok != nil else { return ["ok": false, "error": problem] }
        let r = await get(path: "/userprofile-service/userprofile/settings", query: [:])
        if (r["ok"] as? Bool) == true { return ["ok": true, "expires": Int(tokenExp)] }
        let problem2 = (r["error"] as? String) ?? "unknown"
        // Garmin accepted the key (it issued a token); a missing profile page alone is not a key problem.
        if problem2.hasPrefix("http_") || problem2 == "not_json" { return ["ok": true, "expires": Int(tokenExp), "note": problem2] }
        return ["ok": false, "error": problem2]
    }
}

// MARK: - Intervals.icu (the bridge that puts a planned workout on the Garmin watch)

/// Garmin's Personal API can only read. Intervals.icu can write: a planned workout on its calendar is uploaded
/// to Garmin Connect when "Upload planned workouts" is ticked in Intervals.icu. Personal API keys use HTTP Basic
/// authentication with the literal user name "API_KEY"; athlete id 0 means "the owner of this key".
actor IntervalsClient {
    static let shared = IntervalsClient()
    private let base: String = (env["COACH_INTERVALS_BASE"].flatMap { $0.isEmpty ? nil : $0 } ?? "https://intervals.icu").trimmingCharacters(in: CharacterSet(charactersIn: "/"))

    private func headers(_ key: String, json: Bool = false) -> [String: String] {
        var h = [
            "Authorization": "Basic " + Data("API_KEY:\(key)".utf8).base64EncodedString(),
            "Accept": "application/json",
            // Intervals.icu sits behind Cloudflare, which turns away unusual clients: look like a normal Mac browser.
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) HealthCoach/\(appVersion)"
        ]
        if json { h["Content-Type"] = "application/json" }
        return h
    }

    /// The exact message Intervals.icu gave, with the status code, plus a plain hint for the common cases.
    private func problem(_ r: HTTPResult) -> String {
        if r.status == 0 { return "Could not reach Intervals.icu (\(r.text)). Check the internet connection." }
        var detail = ""
        if let o = (try? JSONSerialization.jsonObject(with: r.body)) as? [String: Any] {
            let e = (o["error"] as? String) ?? "", m = (o["message"] as? String) ?? ""
            detail = e.isEmpty ? m : (m.isEmpty || m == e ? e : "\(e): \(m)")
        }
        if detail.isEmpty {
            var t = r.text
            if t.contains("<") { t = t.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression) }
            t = t.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
            detail = String(t.prefix(300))
        }
        var text = "Intervals.icu answered \(r.status)" + (detail.isEmpty ? "" : ": \(detail)")
        switch r.status {
        case 401: text += ". The API key was not accepted: copy it again from Intervals.icu, Settings, Developer Settings."
        case 403: text += ". Access was refused for this key."
        case 429: text += ". Too many requests: wait a few minutes and try again."
        default: break
        }
        return text
    }

    private func url(_ path: String, _ query: [String: String] = [:]) -> URL? {
        guard var c = URLComponents(string: base + path) else { return nil }
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        return c.url
    }

    /// "Test Intervals.icu Connection": GET /api/v1/athlete/0
    func test() async -> [String: Any] {
        guard let key = KeyStore.shared.get("intervals") else { return ["ok": false, "error": "no_key"] }
        guard let u = url("/api/v1/athlete/0") else { return ["ok": false, "error": "bad address"] }
        let r = await Net.send("GET", u, headers: headers(key), timeout: 25)
        guard r.status == 200 else { logLine("intervals test failed: status \(r.status)"); return ["ok": false, "error": problem(r)] }
        var out: [String: Any] = ["ok": true]
        if let o = (try? JSONSerialization.jsonObject(with: r.body)) as? [String: Any] {
            if let n = (o["name"] as? String) ?? (o["firstname"] as? String), !n.isEmpty { out["name"] = n }
            if let id = o["id"] { out["athlete"] = "\(id)" }
            // Is Intervals.icu set to pass planned workouts on to Garmin? (absent on some accounts: then unknown)
            if let up = o["icu_garmin_upload_workouts"] as? Bool { out["garminUpload"] = up }
            if let linked = o["icu_garmin_training"] as? Bool { out["garminLinked"] = linked }
        }
        return out
    }

    /// Sends one planned workout. If this app already put the same workout (same external_id) on that day, that
    /// event is updated instead, so pressing the button twice never leaves two copies.
    func push(payload: String, knownId: Int?) async -> [String: Any] {
        guard let key = KeyStore.shared.get("intervals") else { return ["ok": false, "error": "no_key"] }
        guard let body = payload.data(using: .utf8), let obj = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
            let ext = obj["external_id"] as? String, let start = obj["start_date_local"] as? String, start.count >= 10
        else { return ["ok": false, "error": "The workout could not be prepared for sending."] }
        let day = String(start.prefix(10))

        var existing: Int? = nil
        if let u = url("/api/v1/athlete/0/events", ["oldest": day, "newest": day]) {
            let r = await Net.send("GET", u, headers: headers(key), timeout: 25)
            if r.status == 401 || r.status == 403 { return ["ok": false, "status": r.status, "error": problem(r)] }
            if r.status == 200, let list = (try? JSONSerialization.jsonObject(with: r.body)) as? [[String: Any]] {
                for e in list {
                    guard let id = (e["id"] as? NSNumber)?.intValue else { continue }
                    if (e["external_id"] as? String) == ext { existing = id; break }
                    if let k = knownId, k == id { existing = id }
                }
            }
        }

        var r: HTTPResult
        var updated = false
        if let id = existing, let u = url("/api/v1/athlete/0/events/\(id)") {
            r = await Net.send("PUT", u, headers: headers(key, json: true), body: body, timeout: 30)
            updated = r.status >= 200 && r.status < 300
            if r.status == 404, let u2 = url("/api/v1/athlete/0/events") { r = await Net.send("POST", u2, headers: headers(key, json: true), body: body, timeout: 30) }
        } else {
            guard let u = url("/api/v1/athlete/0/events") else { return ["ok": false, "error": "bad address"] }
            r = await Net.send("POST", u, headers: headers(key, json: true), body: body, timeout: 30)
        }
        guard r.status >= 200 && r.status < 300 else {
            logLine("intervals push failed: status \(r.status)")
            return ["ok": false, "status": r.status, "error": problem(r)]
        }
        var out: [String: Any] = ["ok": true, "updated": updated]
        if let e = (try? JSONSerialization.jsonObject(with: r.body)) as? [String: Any] {
            if let id = (e["id"] as? NSNumber)?.intValue { out["id"] = id }
            if let errs = e["push_errors"] as? [Any], !errs.isEmpty { out["pushErrors"] = errs.map { "\($0)" } }
            if let secs = (e["moving_time"] as? NSNumber)?.intValue { out["movingTime"] = secs }
            if let doc = e["workout_doc"] as? [String: Any], let steps = doc["steps"] as? [Any] { out["steps"] = steps.count }
        }
        return out
    }

    /// Takes a workout this app sent off the Intervals.icu calendar again.
    func remove(id: Int) async -> [String: Any] {
        guard let key = KeyStore.shared.get("intervals") else { return ["ok": false, "error": "no_key"] }
        guard let u = url("/api/v1/athlete/0/events/\(id)") else { return ["ok": false, "error": "bad address"] }
        let r = await Net.send("DELETE", u, headers: headers(key), timeout: 25)
        if (r.status >= 200 && r.status < 300) || r.status == 404 { return ["ok": true] }
        return ["ok": false, "status": r.status, "error": problem(r)]
    }
}

// MARK: - The AI coach (Gemini first, OpenAI as the alternative)

actor AIClient {
    static let shared = AIClient()
    private let geminiBase = (env["COACH_GEMINI_BASE"].flatMap { $0.isEmpty ? nil : $0 } ?? "https://generativelanguage.googleapis.com").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    private let openaiBase = (env["COACH_OPENAI_BASE"].flatMap { $0.isEmpty ? nil : $0 } ?? "https://api.openai.com").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    private var geminiWorking: String?   // a model found to work this session
    private var openaiWorking: String?
    private let geminiDefault = "gemini-flash-latest"   // Google's alias that always points at the current Flash model

    private func errorText(_ r: HTTPResult, _ who: String) -> String {
        if r.status == 0 { return "Could not reach \(who). Check the internet connection." }
        var msg = ""
        if let j = try? JSONSerialization.jsonObject(with: r.body) as? [String: Any], let e = j["error"] as? [String: Any], let m = e["message"] as? String { msg = m }
        if msg.count > 220 { msg = String(msg.prefix(220)) + "…" }
        if r.status == 400, msg.lowercased().contains("api key") { return "\(who) did not accept the API key. Check it was copied in full." }
        switch r.status {
        case 401, 403: return "\(who) did not accept the API key." + (msg.isEmpty ? "" : " (\(msg))")
        case 429: return "\(who) says the key is over its limit or has no credit." + (msg.isEmpty ? "" : " (\(msg))")
        default: return "\(who) answered with error \(r.status)." + (msg.isEmpty ? "" : " (\(msg))")
        }
    }

    /// Every piece of text in a reply, skipping the model's private reasoning. Works for any of the reply layouts.
    private func collectText(_ any: Any, into out: inout [String], depth: Int = 0) {
        if depth > 12 { return }
        if let d = any as? [String: Any] {
            if (d["thought"] as? Bool) == true { return }
            if let t = d["type"] as? String, t.contains("reasoning") || t.contains("thought") { return }
            if let s = d["text"] as? String, !s.isEmpty { out.append(s) }
            for (k, v) in d where k != "text" && k != "usage" && k != "usageMetadata" { collectText(v, into: &out, depth: depth + 1) }
        } else if let a = any as? [Any] {
            for v in a { collectText(v, into: &out, depth: depth + 1) }
        }
    }
    private func replyText(_ body: Data) -> String? {
        guard let j = try? JSONSerialization.jsonObject(with: body) else { return nil }
        var parts: [String] = []
        if let d = j as? [String: Any] {
            // Prefer the documented places, then fall back to anything that looks like text.
            if let c = d["candidates"] { collectText(c, into: &parts) }
            else if let o = d["output"] { collectText(o, into: &parts) }
            else if let c = d["choices"] as? [[String: Any]] {
                for ch in c { if let m = ch["message"] as? [String: Any], let s = m["content"] as? String { parts.append(s) } }
            }
            if parts.isEmpty { collectText(d, into: &parts) }
        }
        let text = parts.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    // ---- Gemini ----

    private func geminiHeaders(_ key: String) -> [String: String] { ["x-goog-api-key": key, "Content-Type": "application/json"] }

    func geminiModels(_ key: String) async -> (models: [String], error: String?) {
        guard let url = URL(string: "\(geminiBase)/v1beta/models?pageSize=1000") else { return ([], "bad address") }
        let r = await Net.send("GET", url, headers: geminiHeaders(key))
        guard r.status == 200, let j = try? JSONSerialization.jsonObject(with: r.body) as? [String: Any], let list = j["models"] as? [[String: Any]] else {
            return ([], errorText(r, "Google Gemini"))
        }
        let skip = ["image", "tts", "live", "audio", "embedding", "aqa", "robotics", "computer", "veo", "imagen", "lyria", "omni", "banana", "learnlm", "customtools", "guard"]
        var out: [String] = []
        for m in list {
            guard let name = (m["name"] as? String)?.replacingOccurrences(of: "models/", with: "") else { continue }
            let methods = (m["supportedGenerationMethods"] as? [String]) ?? []
            if !methods.isEmpty && !methods.contains("generateContent") { continue }
            let lower = name.lowercased()
            if !lower.hasPrefix("gemini") || skip.contains(where: { lower.contains($0) }) { continue }
            out.append(name)
        }
        return (out.sorted { geminiRank($0) > geminiRank($1) }, nil)
    }

    /// Higher is better for this job: a current, stable Flash model.
    private func geminiRank(_ name: String) -> Double {
        let n = name.lowercased()
        var score = 0.0
        if n == geminiDefault { return 10_000 }
        if n.contains("flash") { score += 1000 }
        if n.contains("lite") { score -= 300 }
        if n.contains("preview") || n.contains("exp") { score -= 200 }
        if n.contains("latest") { score += 50 }
        if let r = n.range(of: #"\d+(\.\d+)?"#, options: .regularExpression), let v = Double(n[r]) { score += min(v, 99) * 10 }
        return score
    }

    private func geminiGenerate(_ key: String, model: String, system: String, user: String) async -> HTTPResult {
        let body: [String: Any] = [
            "systemInstruction": ["parts": [["text": system]]],
            "contents": [["role": "user", "parts": [["text": user]]]],
        ]
        let url = URL(string: "\(geminiBase)/v1beta/models/\(model):generateContent")!
        return await Net.send("POST", url, headers: geminiHeaders(key), body: try? JSONSerialization.data(withJSONObject: body), timeout: 110)
    }
    private func geminiInteraction(_ key: String, model: String, system: String, user: String) async -> HTTPResult {
        let body: [String: Any] = ["model": model, "input": user, "system_instruction": system]
        let url = URL(string: "\(geminiBase)/v1beta/interactions")!
        return await Net.send("POST", url, headers: geminiHeaders(key), body: try? JSONSerialization.data(withJSONObject: body), timeout: 110)
    }

    private func askGemini(_ key: String, chosen: String, system: String, user: String) async -> [String: Any] {
        var tried: [String] = []
        var candidates: [String] = []
        if chosen != "auto" && !chosen.isEmpty { candidates.append(chosen) }
        if let w = geminiWorking { candidates.append(w) }
        candidates.append(geminiDefault)
        var last: HTTPResult?
        var listed = false
        var i = 0
        while i < candidates.count && tried.count < 5 {
            let model = candidates[i]; i += 1
            if tried.contains(model) { continue }
            tried.append(model)
            var r = await geminiGenerate(key, model: model, system: system, user: user)
            if r.status == 200, let t = replyText(r.body) { geminiWorking = model; return ["ok": true, "text": t, "provider": "gemini", "model": model] }
            if r.status == 404 || r.status == 405 || r.status == 410 {
                // The older endpoint may have been retired for this model: try Google's newer one.
                let r2 = await geminiInteraction(key, model: model, system: system, user: user)
                if r2.status == 200, let t = replyText(r2.body) { geminiWorking = model; return ["ok": true, "text": t, "provider": "gemini", "model": model] }
                if r2.status != 404 && r2.status != 400 && r2.status != 405 { r = r2 }
            }
            last = r
            if r.status == 401 || r.status == 403 || r.status == 429 || r.status == 0 { break }   // not a model problem
            if !listed {   // model missing or refused: ask Google which models this key can use
                listed = true
                let found = await geminiModels(key)
                candidates.append(contentsOf: found.models.prefix(3))
            }
        }
        logLine("gemini failed: status \(last?.status ?? -1), tried \(tried.joined(separator: ", "))")
        return ["ok": false, "provider": "gemini", "error": last.map { errorText($0, "Google Gemini") } ?? "Google Gemini gave no answer."]
    }

    // ---- OpenAI ----

    func openaiModels(_ key: String) async -> (models: [String], error: String?) {
        guard let url = URL(string: "\(openaiBase)/v1/models") else { return ([], "bad address") }
        let r = await Net.send("GET", url, headers: ["Authorization": "Bearer \(key)"])
        guard r.status == 200, let j = try? JSONSerialization.jsonObject(with: r.body) as? [String: Any], let list = j["data"] as? [[String: Any]] else {
            return ([], errorText(r, "OpenAI"))
        }
        let skip = ["audio", "realtime", "image", "tts", "transcribe", "search", "embedding", "moderation", "codex", "research", "instruct", "live", "whisper", "dall", "sora", "computer", "guard"]
        var out: [(String, Double)] = []
        for m in list {
            guard let id = m["id"] as? String else { continue }
            let n = id.lowercased()
            guard n.hasPrefix("gpt-") || n.hasPrefix("chat") || n.hasPrefix("o"), !skip.contains(where: { n.contains($0) }) else { continue }
            if n.range(of: #"-\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil { continue }   // dated copies of the same model
            out.append((id, openaiRank(n, created: (m["created"] as? Double) ?? 0)))
        }
        return (out.sorted { $0.1 > $1.1 }.map { $0.0 }, nil)
    }

    /// Higher is better for this job: a current, inexpensive general model.
    private func openaiRank(_ n: String, created: Double) -> Double {
        var score = 0.0
        if n.hasPrefix("gpt-") { score += 1000 }
        if n.contains("mini") || n.contains("terra") { score += 400 }
        if n.contains("nano") { score += 150 }
        if n.contains("pro") { score -= 500 }
        if n.contains("preview") { score -= 200 }
        if let r = n.range(of: #"\d+(\.\d+)?"#, options: .regularExpression), let v = Double(n[r]) { score += min(v, 99) * 10 }
        return score + created / 1e10
    }

    private func askOpenAI(_ key: String, chosen: String, system: String, user: String) async -> [String: Any] {
        var model = chosen
        if model == "auto" || model.isEmpty {
            if let w = openaiWorking { model = w } else {
                let found = await openaiModels(key)
                guard let first = found.models.first else { return ["ok": false, "provider": "openai", "error": found.error ?? "OpenAI listed no usable models for this key."] }
                model = first
            }
        }
        let headers = ["Authorization": "Bearer \(key)", "Content-Type": "application/json"]
        let body1: [String: Any] = ["model": model, "instructions": system, "input": user]
        var r = await Net.send("POST", URL(string: "\(openaiBase)/v1/responses")!, headers: headers, body: try? JSONSerialization.data(withJSONObject: body1), timeout: 110)
        if r.status == 200, let t = replyText(r.body) { openaiWorking = model; return ["ok": true, "text": t, "provider": "openai", "model": model] }
        if r.status == 404 || r.status == 400 || r.status == 405 {
            let body2: [String: Any] = ["model": model, "messages": [["role": "system", "content": system], ["role": "user", "content": user]]]
            let r2 = await Net.send("POST", URL(string: "\(openaiBase)/v1/chat/completions")!, headers: headers, body: try? JSONSerialization.data(withJSONObject: body2), timeout: 110)
            if r2.status == 200, let t = replyText(r2.body) { openaiWorking = model; return ["ok": true, "text": t, "provider": "openai", "model": model] }
            if r2.status != 404 { r = r2 }
        }
        logLine("openai failed: status \(r.status), model \(model)")
        return ["ok": false, "provider": "openai", "error": errorText(r, "OpenAI")]
    }

    // ---- Entry points ----

    func ask(provider: String, geminiModel: String, openaiModel: String, system: String, user: String) async -> [String: Any] {
        let gKey = KeyStore.shared.get("gemini"), oKey = KeyStore.shared.get("openai")
        var order: [String] = []
        switch provider {
        case "off": return ["ok": false, "error": "off"]
        case "gemini": order = ["gemini"]
        case "openai": order = ["openai"]
        default: order = ["gemini", "openai"]
        }
        var firstError: [String: Any]?
        for p in order {
            if p == "gemini", let k = gKey {
                let r = await askGemini(k, chosen: geminiModel, system: system, user: user)
                if (r["ok"] as? Bool) == true { return r }
                if firstError == nil { firstError = r }
            } else if p == "openai", let k = oKey {
                let r = await askOpenAI(k, chosen: openaiModel, system: system, user: user)
                if (r["ok"] as? Bool) == true { return r }
                if firstError == nil { firstError = r }
            }
        }
        return firstError ?? ["ok": false, "error": "no_key"]
    }

    func models(provider: String) async -> [String: Any] {
        if provider == "gemini" {
            guard let k = KeyStore.shared.get("gemini") else { return ["ok": false, "error": "no_key"] }
            let r = await geminiModels(k)
            return r.error == nil ? ["ok": true, "models": r.models] : ["ok": false, "error": r.error!]
        }
        guard let k = KeyStore.shared.get("openai") else { return ["ok": false, "error": "no_key"] }
        let r = await openaiModels(k)
        return r.error == nil ? ["ok": true, "models": r.models] : ["ok": false, "error": r.error!]
    }
}

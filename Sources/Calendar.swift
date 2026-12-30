import EventKit
import Foundation

// Health Coach - calendar access. Uses the calendars already set up on this Mac (System Settings, Internet Accounts),
// which is how Google, iCloud and Exchange calendars are reached without any extra sign-in inside the app.
// The app only ever changes or removes events that carry its own tag line in the notes.

final class CalendarBridge {
    static let shared = CalendarBridge()
    static let tag = "[Health Coach | "

    private var store = EKEventStore()
    private let lock = NSLock()
    private let fmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()

    private func date(_ s: String) -> Date? { fmt.timeZone = .current; return fmt.date(from: s) }
    private func text(_ d: Date) -> String { fmt.timeZone = .current; return fmt.string(from: d) }

    // MARK: Permission

    func status() -> String {
        if testDataDir != nil { return (fake()["status"] as? String) ?? "notDetermined" }
        switch EKEventStore.authorizationStatus(for: .event).rawValue {
        case 0: return "notDetermined"
        case 1: return "restricted"
        case 2: return "denied"
        case 3: return "granted"
        case 4: return "writeOnly"
        default: return "denied"
        }
    }

    func request(_ done: @escaping (String) -> Void) {
        if testDataDir != nil {
            var f = fake()
            if (f["status"] as? String) != "denied" { f["status"] = "granted" }
            saveFake(f)
            return done(status())
        }
        let finish: (Bool, Error?) -> Void = { _, error in
            if let e = error { logLine("calendar permission: \(e.localizedDescription)") }
            self.lock.lock(); self.store = EKEventStore(); self.lock.unlock()   // a fresh store sees the newly allowed calendars
            done(self.status())
        }
        if #available(macOS 14.0, *) { store.requestFullAccessToEvents(completion: finish) } else { store.requestAccess(to: .event, completion: finish) }
    }

    // MARK: Reading

    func calendars() -> [[String: Any]] {
        if testDataDir != nil { return (fake()["calendars"] as? [[String: Any]]) ?? [] }
        guard status() == "granted" else { return [] }
        lock.lock(); defer { lock.unlock() }
        return store.calendars(for: .event).map { c in
            let kind: String
            switch c.type {
            case .subscription: kind = "subscribed"
            case .birthday: kind = "birthdays"
            default: kind = "normal"
            }
            return [
                "id": c.calendarIdentifier, "title": c.title, "account": c.source?.title ?? "",
                "writable": c.allowsContentModifications && !c.isImmutable && c.type != .birthday && c.type != .subscription, "kind": kind,
            ]
        }.sorted { (($0["account"] as? String) ?? "", ($0["title"] as? String) ?? "") < (($1["account"] as? String) ?? "", ($1["title"] as? String) ?? "") }
    }

    /// The app's own events in one calendar between two local times.
    func events(calendarId: String, from: String, to: String) -> [String: Any] {
        if testDataDir != nil {
            let all = (fake()["events"] as? [[String: Any]]) ?? []
            let mine = all.filter { ($0["calendarId"] as? String) == calendarId && (($0["notes"] as? String) ?? "").contains(CalendarBridge.tag) && (($0["start"] as? String) ?? "") >= from && (($0["start"] as? String) ?? "") <= to }
            return ["ok": true, "events": mine]
        }
        guard status() == "granted" else { return ["ok": false, "error": "no_access"] }
        guard let a = date(from), let b = date(to) else { return ["ok": false, "error": "bad_dates"] }
        lock.lock(); defer { lock.unlock() }
        guard let cal = store.calendar(withIdentifier: calendarId) else { return ["ok": false, "error": "calendar_missing"] }
        let found = store.events(matching: store.predicateForEvents(withStart: a, end: b, calendars: [cal]))
        let mine: [[String: Any]] = found.filter { ($0.notes ?? "").contains(CalendarBridge.tag) }.map {
            ["id": $0.eventIdentifier ?? "", "title": $0.title ?? "", "start": text($0.startDate), "end": text($0.endDate), "notes": $0.notes ?? ""]
        }
        return ["ok": true, "events": mine]
    }

    /// Other people's and the user's own appointments, so sessions can be planned around them. Never the app's own events.
    func busy(ids: [String], from: String, to: String) -> [String: Any] {
        if testDataDir != nil {
            let all = (fake()["events"] as? [[String: Any]]) ?? []
            let hits = all.filter { ids.contains(($0["calendarId"] as? String) ?? "") && !((($0["notes"] as? String) ?? "").contains(CalendarBridge.tag)) && ($0["allDay"] as? Bool) != true && ($0["free"] as? Bool) != true }
                .map { ["start": $0["start"] ?? "", "end": $0["end"] ?? "", "title": $0["title"] ?? ""] }
            return ["ok": true, "events": hits]
        }
        guard status() == "granted" else { return ["ok": false, "error": "no_access"] }
        guard let a = date(from), let b = date(to) else { return ["ok": false, "error": "bad_dates"] }
        lock.lock(); defer { lock.unlock() }
        let cals = ids.compactMap { store.calendar(withIdentifier: $0) }
        if cals.isEmpty { return ["ok": true, "events": [[String: Any]]()] }
        let found = store.events(matching: store.predicateForEvents(withStart: a, end: b, calendars: cals))
        let hits: [[String: Any]] = found.filter { e in
            if e.isAllDay || e.availability == .free || e.status == .canceled { return false }
            if (e.notes ?? "").contains(CalendarBridge.tag) { return false }
            if let me = e.attendees?.first(where: { $0.isCurrentUser }), me.participantStatus == .declined { return false }
            return true
        }.map { ["start": text($0.startDate), "end": text($0.endDate), "title": $0.title ?? ""] }
        return ["ok": true, "events": hits]
    }

    // MARK: Writing

    func apply(calendarId: String, create: [[String: Any]], update: [[String: Any]], remove: [String]) -> [String: Any] {
        if testDataDir != nil { return applyFake(calendarId, create, update, remove) }
        guard status() == "granted" else { return ["ok": false, "error": "no_access"] }
        lock.lock(); defer { lock.unlock() }
        guard let cal = store.calendar(withIdentifier: calendarId), cal.allowsContentModifications else { return ["ok": false, "error": "calendar_missing"] }
        var created = 0, updated = 0, removed = 0, failed = 0, problem = ""
        func fill(_ e: EKEvent, _ d: [String: Any]) -> Bool {
            guard let s = date((d["start"] as? String) ?? ""), let en = date((d["end"] as? String) ?? ""), en > s,
                let notes = d["notes"] as? String, notes.contains(CalendarBridge.tag)
            else { return false }
            e.title = (d["title"] as? String) ?? "Workout"
            e.startDate = s
            e.endDate = en
            e.isAllDay = false
            e.notes = notes
            return true
        }
        for d in create {
            let e = EKEvent(eventStore: store)
            e.calendar = cal
            guard fill(e, d) else { failed += 1; continue }
            do { try store.save(e, span: .thisEvent, commit: false); created += 1 } catch { failed += 1; problem = error.localizedDescription }
        }
        for d in update {
            // only ever an event this app made
            guard let id = d["id"] as? String, let e = store.event(withIdentifier: id), (e.notes ?? "").contains(CalendarBridge.tag), fill(e, d) else { failed += 1; continue }
            do { try store.save(e, span: .thisEvent, commit: false); updated += 1 } catch { failed += 1; problem = error.localizedDescription }
        }
        for id in remove {
            guard let e = store.event(withIdentifier: id), (e.notes ?? "").contains(CalendarBridge.tag) else { continue }
            do { try store.remove(e, span: .thisEvent, commit: false); removed += 1 } catch { failed += 1; problem = error.localizedDescription }
        }
        do { try store.commit() } catch {
            store.reset()
            logLine("calendar save failed: \(error.localizedDescription)")
            return ["ok": false, "error": error.localizedDescription]
        }
        if failed > 0 { logLine("calendar: \(failed) change(s) failed. \(problem)") }
        var out: [String: Any] = ["ok": failed == 0 || created + updated + removed > 0, "created": created, "updated": updated, "removed": removed, "failed": failed]
        if !problem.isEmpty { out["error"] = problem }
        return out
    }

    // MARK: Developer self-test

    /// Checks the real calendar code path: lists calendars, then adds, reads back, changes and removes one tagged event
    /// dated in 2001, in a calendar stored only on this Mac (so nothing syncs anywhere). Prints counts, never event contents.
    func selfTest() -> String {
        var out = ["status=\(status())"]
        guard status() == "granted" else { return out.joined(separator: "\n") }
        let cals = store.calendars(for: .event)
        out.append("calendars=\(cals.count) writable=\(cals.filter { $0.allowsContentModifications }.count)")
        for c in cals { out.append("  [\(c.source?.title ?? "?") / type \(c.source?.sourceType.rawValue ?? -1)] \(c.title) writable=\(c.allowsContentModifications) kind=\(c.type.rawValue)") }
        let ids = cals.map { $0.calendarIdentifier }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd'T'HH:mm"; f.locale = Locale(identifier: "en_US_POSIX")
        let b = busy(ids: ids, from: f.string(from: Date()), to: f.string(from: Date().addingTimeInterval(7 * 86400)))
        out.append("busy next 7 days: ok=\(b["ok"] ?? "?") events=\((b["events"] as? [[String: Any]])?.count ?? -1)")
        var temp: EKCalendar?
        var local = cals.first(where: { $0.source?.sourceType == .local && $0.allowsContentModifications })
        if local == nil, let src = store.sources.first(where: { $0.sourceType == .local }) {
            // no calendar stored on this Mac: make a temporary one, and delete it again at the end
            let c = EKCalendar(for: .event, eventStore: store)
            c.title = "Health Coach self-test (temporary)"
            c.source = src
            do { try store.saveCalendar(c, commit: true); temp = c; local = c; out.append("temporary on-this-Mac calendar created") } catch { out.append("could not create a temporary calendar: \(error.localizedDescription)") }
        }
        defer { if let t = temp { do { try store.removeCalendar(t, commit: true); print("temporary calendar removed") } catch { print("TEMP CALENDAR NOT REMOVED: \(error.localizedDescription)") } } }
        guard let local = local else {
            out.append("no on-this-Mac calendar: write test skipped")
            return out.joined(separator: "\n")
        }
        let id = local.calendarIdentifier
        let notes = "self-test\n\n\(CalendarBridge.tag)plan:2001-01-02 | test]"
        let made = apply(calendarId: id, create: [["title": "Health Coach self-test", "start": "2001-01-02T10:00", "end": "2001-01-02T10:30", "notes": notes]], update: [], remove: [])
        out.append("create: \(made)")
        let read = (events(calendarId: id, from: "2001-01-01T00:00", to: "2001-01-04T00:00")["events"] as? [[String: Any]]) ?? []
        out.append("read back: \(read.count) start=\(read.first?["start"] ?? "-") end=\(read.first?["end"] ?? "-") tagKept=\(((read.first?["notes"] as? String) ?? "").contains("plan:2001-01-02"))")
        if let eid = read.first?["id"] as? String {
            let up = apply(calendarId: id, create: [], update: [["id": eid, "title": "Health Coach self-test moved", "start": "2001-01-02T11:00", "end": "2001-01-02T11:45", "notes": notes]], remove: [])
            let again = (events(calendarId: id, from: "2001-01-01T00:00", to: "2001-01-04T00:00")["events"] as? [[String: Any]]) ?? []
            out.append("update: \(up) now start=\(again.first?["start"] ?? "-") title=\(again.first?["title"] ?? "-") count=\(again.count)")
            let rm = apply(calendarId: id, create: [], update: [], remove: again.compactMap { $0["id"] as? String })
            let left = (events(calendarId: id, from: "2001-01-01T00:00", to: "2001-01-04T00:00")["events"] as? [[String: Any]]) ?? []
            out.append("remove: \(rm) left=\(left.count)")
        }
        return out.joined(separator: "\n")
    }

    // MARK: Stand-in calendar for developer tests (a JSON file; the real calendar is never touched in test runs)

    private var fakeURL: URL { testDataDir!.appendingPathComponent("fake-calendar.json") }
    private func fake() -> [String: Any] {
        if let d = try? Data(contentsOf: fakeURL), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { return j }
        return [
            "status": "notDetermined",
            "calendars": [
                ["id": "g-work", "title": "Workouts", "account": "Google", "writable": true, "kind": "normal"],
                ["id": "g-main", "title": "me@example.com", "account": "Google", "writable": true, "kind": "normal"],
                ["id": "x-main", "title": "Calendar", "account": "Exchange", "writable": true, "kind": "normal"],
                ["id": "hol", "title": "UK Holidays", "account": "Other", "writable": false, "kind": "subscribed"],
            ],
            "events": [[String: Any]](),
        ]
    }
    private func saveFake(_ f: [String: Any]) {
        if let d = try? JSONSerialization.data(withJSONObject: f, options: [.prettyPrinted, .sortedKeys]) { try? d.write(to: fakeURL, options: .atomic) }
    }
    private func applyFake(_ calendarId: String, _ create: [[String: Any]], _ update: [[String: Any]], _ remove: [String]) -> [String: Any] {
        var f = fake()
        var events = (f["events"] as? [[String: Any]]) ?? []
        var n = (f["next"] as? Int) ?? 1
        for d in create { var e = d; e["id"] = "fake-\(n)"; e["calendarId"] = calendarId; n += 1; events.append(e) }
        var updated = 0, removed = 0
        for d in update {
            if let i = events.firstIndex(where: { ($0["id"] as? String) == (d["id"] as? String) && (($0["notes"] as? String) ?? "").contains(CalendarBridge.tag) }) {
                var e = d; e["calendarId"] = events[i]["calendarId"]; events[i] = e; updated += 1
            }
        }
        for id in remove {
            let before = events.count
            events.removeAll { ($0["id"] as? String) == id && (($0["notes"] as? String) ?? "").contains(CalendarBridge.tag) }
            removed += before - events.count
        }
        f["events"] = events
        f["next"] = n
        saveFake(f)
        return ["ok": true, "created": create.count, "updated": updated, "removed": removed, "failed": 0]
    }
}

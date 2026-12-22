import Foundation
import Security
import CryptoKit

enum KeyFingerprint {
    /// Normalizes a raw API key identically to LessonFlow.user.js (trimmed, 8..4096 printable ASCII).
    static func normalize(_ rawKey: String) -> String? {
        let trimmed = rawKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 8, trimmed.count <= 4096 else { return nil }
        for scalar in trimmed.unicodeScalars {
            if scalar.value < 0x21 || scalar.value > 0x7E { return nil }
        }
        return trimmed
    }

    /// Computes full 64-char lowercase SHA-256 hex digest of normalized UTF-8 key bytes.
    static func sha256FullHex(of rawKey: String) -> String? {
        guard let trimmed = normalize(rawKey) else { return nil }
        let digest = SHA256.hash(data: Data(trimmed.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Computes the standard 4-4-4 uppercase SHA-256 prefix over normalized UTF-8 API key bytes.
    /// Display-only cross-device identifier; never used alone for security verification.
    static func sha256Fingerprint(of rawKey: String) -> String? {
        guard let fullHex = sha256FullHex(of: rawKey), fullHex.count >= 12 else { return nil }
        let top12 = String(fullHex.prefix(12)).uppercased()
        let idx4 = top12.index(top12.startIndex, offsetBy: 4)
        let idx8 = top12.index(top12.startIndex, offsetBy: 8)
        return "\(top12[..<idx4])-\(top12[idx4..<idx8])-\(top12[idx8...])"
    }
}

/// Non-secret short-lived single-use ticket created by SafariWebExtensionHandler and consumed by the Host App.
/// Stored at a per-request Keychain account ("reveal-ticket:<requestId>") so deleting request A can never delete
/// a concurrently issued request B across separate processes. Never stores plaintext API keys.
struct RevealTicket: Codable, Equatable {
    let requestId: String
    let account: String
    let profileId: String?
    let expectedFingerprint: String
    let expectedKeyVer: String
    let expectedFullDigest: String
    let createdAt: TimeInterval
    let expiresAt: TimeInterval
    let sequence: UInt64

    init(
        requestId: String,
        account: String,
        profileId: String?,
        expectedFingerprint: String,
        expectedKeyVer: String,
        expectedFullDigest: String = "",
        createdAt: TimeInterval,
        expiresAt: TimeInterval,
        sequence: UInt64 = 0
    ) {
        self.requestId = requestId
        self.account = account
        self.profileId = profileId
        self.expectedFingerprint = expectedFingerprint
        self.expectedKeyVer = expectedKeyVer
        self.expectedFullDigest = expectedFullDigest
        self.createdAt = createdAt
        self.expiresAt = expiresAt
        self.sequence = sequence
    }

    enum CodingKeys: String, CodingKey {
        case requestId, account, profileId, expectedFingerprint, expectedKeyVer, expectedFullDigest, createdAt, expiresAt, sequence
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.requestId = try c.decode(String.self, forKey: .requestId)
        self.account = try c.decode(String.self, forKey: .account)
        self.profileId = try c.decodeIfPresent(String.self, forKey: .profileId)
        self.expectedFingerprint = try c.decode(String.self, forKey: .expectedFingerprint)
        self.expectedKeyVer = try c.decode(String.self, forKey: .expectedKeyVer)
        self.expectedFullDigest = try c.decodeIfPresent(String.self, forKey: .expectedFullDigest) ?? ""
        self.createdAt = try c.decode(TimeInterval.self, forKey: .createdAt)
        self.expiresAt = try c.decode(TimeInterval.self, forKey: .expiresAt)
        self.sequence = try c.decodeIfPresent(UInt64.self, forKey: .sequence) ?? 0
    }
}

enum TicketConsumeResult: Equatable {
    case consumed(RevealTicket)
    case missingOrMismatch
    case deleteFailed(OSStatus)
}

protocol KeychainBackend {
    func copyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus
    func update(_ query: CFDictionary, _ attributesToUpdate: CFDictionary) -> OSStatus
    func add(_ attributes: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus
    func delete(_ query: CFDictionary) -> OSStatus
}

struct SystemKeychainBackend: KeychainBackend {
    func copyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
        SecItemCopyMatching(query, result)
    }

    func update(_ query: CFDictionary, _ attributesToUpdate: CFDictionary) -> OSStatus {
        SecItemUpdate(query, attributesToUpdate)
    }

    func add(_ attributes: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
        SecItemAdd(attributes, result)
    }

    func delete(_ query: CFDictionary) -> OSStatus {
        SecItemDelete(query)
    }
}

/// Per-macOS-user Keychain store shared between the LessonFlow macOS Host App and Safari Web Extension.
/// - Uses SecItemUpdate first (only SecItemAdd on errSecItemNotFound) so failed updates never erase existing secrets.
/// - Assigns a native write-instance key version ("v1:<full-sha256>:<instance-uuid>") whenever a key is added,
///   rotated (including A -> B -> A), or re-imported after deletion, while preserving version on metadata-only updates.
/// - Stores each single-use reveal ticket under its own account ("reveal-ticket:<requestId>") with a monotonic
///   cross-process sequence so consuming request A can never delete a concurrently created request B.
/// - When signed with a shared keychain-access-groups entitlement (resolved via Info.plist LFKeychainAccessGroup),
///   attaches both kSecAttrAccessGroup and kSecUseDataProtectionKeychain = true as required on macOS.
/// - Isolates Safari 17+ (macOS 14+) browser profiles via optional profileId (from SFExtensionProfileKey).
/// - Uses kSecAttrAccessibleWhenUnlockedThisDeviceOnly so keys stay local to this user and Mac.
final class KeychainStore {
    static let defaultService = "local.lessonflow.deepseek"
    static let revealTicketPrefix = "reveal-ticket:"
    static let revealTicketAccount = "reveal-ticket:current"

    let service: String
    let accessGroup: String?
    private let backend: KeychainBackend

    init(
        service: String? = nil,
        accessGroup: String? = nil,
        backend: KeychainBackend = SystemKeychainBackend()
    ) {
        let info = Bundle.main.infoDictionary
        let resolvedService = service
            ?? (info?["LFKeychainService"] as? String)
            ?? KeychainStore.defaultService
        self.service = resolvedService.contains("$(") || resolvedService.isEmpty
            ? KeychainStore.defaultService
            : resolvedService

        let rawGroup = accessGroup ?? (info?["LFKeychainAccessGroup"] as? String)
        if let g = rawGroup, !g.isEmpty, !g.contains("$(") {
            self.accessGroup = g
        } else {
            self.accessGroup = nil
        }
        self.backend = backend
    }

    static func revealTicketAccount(for requestId: String) -> String {
        "\(revealTicketPrefix)\(requestId)"
    }

    /// Validates that a Keychain account slot represents a unique non-empty HTTPS origin and non-empty user ID.
    static func isValidUserAccount(_ account: String) -> Bool {
        guard account.hasPrefix("deepseek:"), account.count > "deepseek:".count else {
            return false
        }
        let suffix = String(account.dropFirst("deepseek:".count))
        guard let data = suffix.data(using: .utf8),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [String],
              arr.count == 2 else {
            return false
        }
        let origin = arr[0].trimmingCharacters(in: .whitespacesAndNewlines)
        let userId = arr[1].trimmingCharacters(in: .whitespacesAndNewlines)
        guard origin.hasPrefix("https://"),
              let url = URL(string: origin),
              let host = url.host,
              !host.isEmpty,
              !userId.isEmpty,
              userId.count <= 128 else {
            return false
        }
        return true
    }

    func scopedAccount(_ account: String, profileId: String? = nil) -> String {
        guard let pid = profileId, !pid.isEmpty else { return account }
        return "profile:\(pid)::\(account)"
    }

    private func baseQuery(account: String? = nil) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if let account = account {
            query[kSecAttrAccount as String] = account
        }
        if let group = accessGroup {
            query[kSecAttrAccessGroup as String] = group
            query[kSecUseDataProtectionKeychain as String] = true
        }
        return query
    }

    func getSecret(account: String, profileId: String? = nil) -> [String: Any] {
        let scoped = scopedAccount(account, profileId: profileId)
        var query = baseQuery(account: scoped)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = backend.copyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound {
            return ["ok": true, "found": false]
        }
        guard status == errSecSuccess,
              let data = item as? Data,
              let json = try? JSONSerialization.jsonObject(with: data) else {
            return ["ok": false, "error": "KEYCHAIN_READ_\(status)"]
        }
        return ["ok": true, "found": true, "value": json]
    }

    /// Computes the authoritative native key version for the stored secret at (account, profileId).
    /// Format: "v1:<64-hex-sha256>:<instance-uuid>" (or "v1:<64-hex-sha256>:legacy" for pre-v1.0.1 raw records).
    func currentKeyVersion(account: String, profileId: String? = nil) -> String? {
        let reply = getSecret(account: account, profileId: profileId)
        guard reply["ok"] as? Bool == true,
              reply["found"] as? Bool == true,
              let payload = reply["value"] as? [String: Any],
              let rawKey = payload["key"] as? String,
              let fullHex = KeyFingerprint.sha256FullHex(of: rawKey) else {
            return nil
        }
        let expectedPrefix = "v1:\(fullHex):"
        if let ver = payload["nativeKeyVer"] as? String,
           ver.hasPrefix(expectedPrefix),
           ver.count > expectedPrefix.count {
            return ver
        }
        return "\(expectedPrefix)legacy"
    }

    func setSecret(account: String, value: Any, profileId: String? = nil) -> [String: Any] {
        var preparedValue = value
        if account.hasPrefix("deepseek:"),
           var dict = value as? [String: Any],
           let rawKey = dict["key"] as? String,
           let normalized = KeyFingerprint.normalize(rawKey),
           let fullHex = KeyFingerprint.sha256FullHex(of: normalized) {
            let expectedPrefix = "v1:\(fullHex):"
            var resolvedVer: String? = nil
            let existing = getSecret(account: account, profileId: profileId)
            if existing["ok"] as? Bool == true,
               existing["found"] as? Bool == true,
               let oldPayload = existing["value"] as? [String: Any],
               let oldKey = oldPayload["key"] as? String,
               KeyFingerprint.normalize(oldKey) == normalized,
               let oldVer = oldPayload["nativeKeyVer"] as? String,
               oldVer.hasPrefix(expectedPrefix),
               oldVer.count > expectedPrefix.count {
                // Metadata-only update for the same live key instance: preserve native version.
                resolvedVer = oldVer
            }
            // New key, rotated key (including A -> B -> A), or re-imported after deletion gets a fresh UUID.
            dict["nativeKeyVer"] = resolvedVer ?? "\(expectedPrefix)\(UUID().uuidString.lowercased())"
            preparedValue = dict
        }

        guard JSONSerialization.isValidJSONObject(preparedValue),
              let data = try? JSONSerialization.data(withJSONObject: preparedValue) else {
            return ["ok": false, "error": "INVALID_SECRET_PAYLOAD"]
        }
        let scoped = scopedAccount(account, profileId: profileId)
        let query = baseQuery(account: scoped)
        let updateAttrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        let updateStatus = backend.update(query as CFDictionary, updateAttrs as CFDictionary)
        if updateStatus == errSecSuccess {
            return ["ok": true]
        }
        if updateStatus != errSecItemNotFound {
            return ["ok": false, "error": "KEYCHAIN_UPDATE_\(updateStatus)"]
        }
        var addAttrs = query
        addAttrs[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        addAttrs[kSecValueData as String] = data
        let addStatus = backend.add(addAttrs as CFDictionary, nil)
        return addStatus == errSecSuccess
            ? ["ok": true]
            : ["ok": false, "error": "KEYCHAIN_WRITE_\(addStatus)"]
    }

    func deleteSecret(account: String, profileId: String? = nil) -> [String: Any] {
        let scoped = scopedAccount(account, profileId: profileId)
        let query = baseQuery(account: scoped)
        let status = backend.delete(query as CFDictionary)
        return (status == errSecSuccess || status == errSecItemNotFound)
            ? ["ok": true]
            : ["ok": false, "error": "KEYCHAIN_DELETE_\(status)"]
    }

    private func listRevealTicketAccounts() -> [String] {
        var listQuery = baseQuery()
        listQuery[kSecReturnAttributes as String] = true
        listQuery[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = backend.copyMatching(listQuery as CFDictionary, &result)
        guard status == errSecSuccess, let rows = result as? [[String: Any]] else {
            return []
        }
        return rows.compactMap { row in
            guard let acct = row[kSecAttrAccount as String] as? String,
                  acct.hasPrefix(KeychainStore.revealTicketPrefix) else {
                return nil
            }
            return acct
        }
    }

    private func loadTicketAtAccount(_ account: String) -> RevealTicket? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = backend.copyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return try? JSONDecoder().decode(RevealTicket.self, from: data)
    }

    func loadAllRevealTickets() -> [(account: String, ticket: RevealTicket)] {
        listRevealTicketAccounts().compactMap { acct in
            guard let ticket = loadTicketAtAccount(acct) else { return nil }
            return (acct, ticket)
        }
    }

    private func isNewerTicket(_ lhs: RevealTicket, than rhs: RevealTicket) -> Bool {
        if lhs.sequence != rhs.sequence { return lhs.sequence > rhs.sequence }
        if lhs.createdAt != rhs.createdAt { return lhs.createdAt > rhs.createdAt }
        return lhs.requestId > rhs.requestId
    }

    func saveRevealTicket(_ ticket: RevealTicket) -> Bool {
        guard !ticket.requestId.isEmpty else { return false }
        let existing = loadAllRevealTickets()
        let maxSeq = existing.map(\.ticket.sequence).max() ?? 0
        let assignedSeq = max(ticket.sequence, maxSeq + 1)
        let stamped = RevealTicket(
            requestId: ticket.requestId,
            account: ticket.account,
            profileId: ticket.profileId,
            expectedFingerprint: ticket.expectedFingerprint,
            expectedKeyVer: ticket.expectedKeyVer,
            expectedFullDigest: ticket.expectedFullDigest,
            createdAt: ticket.createdAt,
            expiresAt: ticket.expiresAt,
            sequence: assignedSeq
        )
        guard let data = try? JSONEncoder().encode(stamped) else { return false }
        let targetAcct = KeychainStore.revealTicketAccount(for: stamped.requestId)
        let query = baseQuery(account: targetAcct)
        let updateAttrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        let updateStatus = backend.update(query as CFDictionary, updateAttrs as CFDictionary)
        let written: Bool
        if updateStatus == errSecSuccess {
            written = true
        } else if updateStatus == errSecItemNotFound {
            var addAttrs = query
            addAttrs[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            addAttrs[kSecValueData as String] = data
            written = backend.add(addAttrs as CFDictionary, nil) == errSecSuccess
        } else {
            written = false
        }
        guard written else { return false }

        // Clean up strictly older superseded ticket accounts after the new ticket is safely stored.
        for item in existing where item.account != targetAcct && item.ticket.sequence < assignedSeq {
            _ = backend.delete(baseQuery(account: item.account) as CFDictionary)
        }
        return true
    }

    func loadRevealTicket() -> RevealTicket? {
        let all = loadAllRevealTickets().map(\.ticket)
        return all.max(by: { isNewerTicket($1, than: $0) })
    }

    @discardableResult
    func deleteRevealTicket() -> Bool {
        let accounts = listRevealTicketAccounts()
        if accounts.isEmpty { return true }
        var ok = true
        for acct in accounts {
            let status = backend.delete(baseQuery(account: acct) as CFDictionary)
            if status != errSecSuccess && status != errSecItemNotFound {
                ok = false
            }
        }
        return ok
    }

    /// Consumes ONLY the specific per-request ticket account ("reveal-ticket:<expectedRequestId>").
    /// - Never deletes a concurrently created newer ticket B (different Keychain account).
    /// - Rejects if ticket is missing, already superseded by a newer sequence (before OR after delete),
    ///   or if Keychain deletion fails (!= errSecSuccess) or readback still finds it.
    func consumeRevealTicket(expectedRequestId: String) -> TicketConsumeResult {
        guard !expectedRequestId.isEmpty else { return .missingOrMismatch }
        let allBefore = loadAllRevealTickets()
        guard let targetEntry = allBefore.first(where: { $0.ticket.requestId == expectedRequestId }) else {
            return .missingOrMismatch
        }
        let target = targetEntry.ticket
        if allBefore.contains(where: { $0.ticket.requestId != expectedRequestId && isNewerTicket($0.ticket, than: target) }) {
            return .missingOrMismatch
        }

        let query = baseQuery(account: targetEntry.account)
        let status = backend.delete(query as CFDictionary)
        if status == errSecItemNotFound {
            return .missingOrMismatch
        }
        guard status == errSecSuccess else {
            return .deleteFailed(status)
        }

        let allAfter = loadAllRevealTickets()
        if allAfter.contains(where: { $0.ticket.requestId == expectedRequestId }) {
            return .deleteFailed(errSecInternalError)
        }
        // If another process created a newer ticket B concurrently right before deletion, treat A as superseded.
        if allAfter.contains(where: { isNewerTicket($0.ticket, than: target) }) {
            return .missingOrMismatch
        }
        return .consumed(target)
    }

    /// Creates a short-lived single-use reveal ticket bound to the caller's exact Safari profile,
    /// non-empty unique user account slot, full SHA-256 digest, and authoritative native key version.
    /// Never returns plaintext secret material.
    func createRevealRequest(
        account: String,
        profileId: String?,
        expectedFingerprint: String,
        expectedKeyVer: String,
        now: Date = Date(),
        ttl: TimeInterval = 60
    ) -> [String: Any] {
        guard KeychainStore.isValidUserAccount(account),
              !expectedFingerprint.isEmpty,
              !expectedKeyVer.isEmpty else {
            return ["ok": false, "error": "INVALID_REVEAL_REQUEST"]
        }
        let secretReply = getSecret(account: account, profileId: profileId)
        guard secretReply["ok"] as? Bool == true,
              secretReply["found"] as? Bool == true,
              let payload = secretReply["value"] as? [String: Any],
              let rawKey = payload["key"] as? String,
              let actualFullHex = KeyFingerprint.sha256FullHex(of: rawKey),
              let actualFp = KeyFingerprint.sha256Fingerprint(of: rawKey),
              let actualVer = currentKeyVersion(account: account, profileId: profileId) else {
            return ["ok": false, "error": "SECRET_NOT_FOUND"]
        }
        guard actualFp == expectedFingerprint, actualVer == expectedKeyVer else {
            return ["ok": false, "error": "KEY_VERSION_MISMATCH"]
        }
        let created = now.timeIntervalSince1970
        let clampedTtl = min(max(ttl, 10), 120)
        let expires = created + clampedTtl
        let ticket = RevealTicket(
            requestId: UUID().uuidString,
            account: account,
            profileId: profileId,
            expectedFingerprint: actualFp,
            expectedKeyVer: actualVer,
            expectedFullDigest: actualFullHex,
            createdAt: created,
            expiresAt: expires
        )
        guard saveRevealTicket(ticket) else {
            return ["ok": false, "error": "REVEAL_TICKET_WRITE_FAILED"]
        }
        return [
            "ok": true,
            "requestId": ticket.requestId,
            "expiresAt": Int(expires * 1000),
        ]
    }

    /// Clears either a single Safari profile's secrets (when profileId is non-nil and allProfiles is false),
    /// default-profile-only secrets (when profileId is nil and allProfiles is false),
    /// or every secret under this service across all profiles (when allProfiles is true, used by Host App).
    func clearAll(profileId: String? = nil, allProfiles: Bool = true) -> [String: Any] {
        if allProfiles {
            let status = backend.delete(baseQuery() as CFDictionary)
            return (status == errSecSuccess || status == errSecItemNotFound)
                ? ["ok": true]
                : ["ok": false, "error": "KEYCHAIN_CLEAR_\(status)"]
        }

        var listQuery = baseQuery()
        listQuery[kSecReturnAttributes as String] = true
        listQuery[kSecMatchLimit as String] = kSecMatchLimitAll

        var result: CFTypeRef?
        let listStatus = backend.copyMatching(listQuery as CFDictionary, &result)
        if listStatus == errSecItemNotFound {
            return ["ok": true]
        }
        guard listStatus == errSecSuccess, let rows = result as? [[String: Any]] else {
            return ["ok": false, "error": "KEYCHAIN_LIST_\(listStatus)"]
        }

        let targetPrefix = profileId.flatMap { $0.isEmpty ? nil : "profile:\($0)::" }
        for row in rows {
            guard let acct = row[kSecAttrAccount as String] as? String else { continue }
            if acct.hasPrefix(KeychainStore.revealTicketPrefix) { continue }
            let matches: Bool
            if let prefix = targetPrefix {
                matches = acct.hasPrefix(prefix)
            } else {
                matches = !acct.hasPrefix("profile:")
            }
            if matches {
                let delStatus = backend.delete(baseQuery(account: acct) as CFDictionary)
                if delStatus != errSecSuccess && delStatus != errSecItemNotFound {
                    return ["ok": false, "error": "KEYCHAIN_CLEAR_\(delStatus)"]
                }
            }
        }
        return ["ok": true]
    }
}

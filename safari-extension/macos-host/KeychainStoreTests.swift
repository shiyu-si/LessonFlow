import Foundation
import Security

/// Pure in-memory mock backend for KeychainStore unit tests. Never touches the real macOS Keychain.
/// Models kSecAttrAccessGroup, kSecUseDataProtectionKeychain, kSecAttrService, and kSecAttrAccount isolation.
final class MockKeychainBackend: KeychainBackend {
    struct Entry {
        let service: String
        let group: String
        let account: String
        var data: Data
        var dataProtection: Bool
    }

    var items: [String: Entry] = [:]
    var updateCalls = 0
    var addCalls = 0
    var deleteCalls = 0
    var injectedUpdateFailure: OSStatus? = nil
    var injectedDeleteFailure: OSStatus? = nil
    var beforeDelete: (() -> Void)? = nil

    private func groupOf(_ dict: [String: Any]) -> String {
        dict[kSecAttrAccessGroup as String] as? String ?? "<default>"
    }

    private func compositeKey(service: String, group: String, account: String) -> String {
        "\(group)::\(service)::\(account)"
    }

    func copyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
        guard let dict = query as? [String: Any],
              let service = dict[kSecAttrService as String] as? String else {
            return errSecParam
        }
        let group = groupOf(dict)
        if dict[kSecAttrAccessGroup as String] != nil &&
            (dict[kSecUseDataProtectionKeychain as String] as? Bool) != true {
            return errSecMissingEntitlement
        }

        if let account = dict[kSecAttrAccount as String] as? String {
            let key = compositeKey(service: service, group: group, account: account)
            guard let entry = items[key] else { return errSecItemNotFound }
            result?.pointee = entry.data as CFData
            return errSecSuccess
        }

        if (dict[kSecReturnAttributes as String] as? Bool) == true {
            let matched: [[String: Any]] = items.values
                .filter { $0.service == service && $0.group == group }
                .map { [kSecAttrAccount as String: $0.account, kSecAttrService as String: $0.service] }
            if matched.isEmpty { return errSecItemNotFound }
            result?.pointee = matched as CFArray
            return errSecSuccess
        }

        return errSecParam
    }

    func update(_ query: CFDictionary, _ attributesToUpdate: CFDictionary) -> OSStatus {
        updateCalls += 1
        if let failStatus = injectedUpdateFailure {
            return failStatus
        }
        guard let q = query as? [String: Any],
              let a = attributesToUpdate as? [String: Any],
              let service = q[kSecAttrService as String] as? String,
              let account = q[kSecAttrAccount as String] as? String,
              let data = a[kSecValueData as String] as? Data else {
            return errSecParam
        }
        if q[kSecAttrAccessGroup as String] != nil &&
            (q[kSecUseDataProtectionKeychain as String] as? Bool) != true {
            return errSecMissingEntitlement
        }
        let key = compositeKey(service: service, group: groupOf(q), account: account)
        guard var existing = items[key] else { return errSecItemNotFound }
        existing.data = data
        items[key] = existing
        return errSecSuccess
    }

    func add(_ attributes: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
        addCalls += 1
        guard let a = attributes as? [String: Any],
              let service = a[kSecAttrService as String] as? String,
              let account = a[kSecAttrAccount as String] as? String,
              let data = a[kSecValueData as String] as? Data else {
            return errSecParam
        }
        let hasGroup = a[kSecAttrAccessGroup as String] != nil
        let dp = (a[kSecUseDataProtectionKeychain as String] as? Bool) == true
        if hasGroup && !dp {
            return errSecMissingEntitlement
        }
        let group = groupOf(a)
        let key = compositeKey(service: service, group: group, account: account)
        if items[key] != nil { return errSecDuplicateItem }
        items[key] = Entry(service: service, group: group, account: account, data: data, dataProtection: dp)
        return errSecSuccess
    }

    func delete(_ query: CFDictionary) -> OSStatus {
        beforeDelete?()
        deleteCalls += 1
        if let failStatus = injectedDeleteFailure {
            return failStatus
        }
        guard let q = query as? [String: Any],
              let service = q[kSecAttrService as String] as? String else {
            return errSecParam
        }
        if q[kSecAttrAccessGroup as String] != nil &&
            (q[kSecUseDataProtectionKeychain as String] as? Bool) != true {
            return errSecMissingEntitlement
        }
        let group = groupOf(q)
        if let account = q[kSecAttrAccount as String] as? String {
            let key = compositeKey(service: service, group: group, account: account)
            guard items.removeValue(forKey: key) != nil else { return errSecItemNotFound }
            return errSecSuccess
        }
        let before = items.count
        items = items.filter { !($0.value.service == service && $0.value.group == group) }
        return items.count < before ? errSecSuccess : errSecItemNotFound
    }
}

/// Simulated device-owner authenticator for unit tests (never triggers real macOS Touch ID / password dialog).
final class MockDeviceOwnerAuthenticator: DeviceOwnerAuthenticator {
    var nextOutcome: DeviceOwnerAuthOutcome = .success
    var authCalls = 0
    var lastReason = ""
    var beforeComplete: (() -> Void)? = nil

    func authenticate(reason: String, completion: @escaping (DeviceOwnerAuthOutcome) -> Void) {
        authCalls += 1
        lastReason = reason
        beforeComplete?()
        completion(nextOutcome)
    }
}

func assertTrue(_ cond: Bool, _ msg: String) {
    if !cond {
        fputs("FAIL KeychainStoreTests: \(msg)\n", stderr)
        exit(1)
    }
}

@main
struct KeychainStoreTestRunner {
    static func main() {
        let mock = MockKeychainBackend()
        let testService = "local.lessonflow.test.deepseek"
        let sharedGroup = "TESTTEAM01.local.lessonflow.test.shared"
        let hostStore = KeychainStore(service: testService, accessGroup: sharedGroup, backend: mock)
        let extStore = KeychainStore(service: testService, accessGroup: sharedGroup, backend: mock)
        let otherGroupStore = KeychainStore(service: testService, accessGroup: "OTHERTEAM.local.lessonflow.other", backend: mock)
        let acct = "deepseek:[\"https://mooc1.chaoxing.com\",\"test-user-1\"]"

        // 1. Host writes using shared access group + Data Protection Keychain; Extension reads same secret
        let r1 = hostStore.setSecret(account: acct, value: ["key": "fake-v1-secret", "courses": ["c1"]])
        assertTrue(r1["ok"] as? Bool == true, "host first write should succeed")
        assertTrue(mock.updateCalls == 1 && mock.addCalls == 1 && mock.deleteCalls == 0, "first write tries update then add without delete")
        let readByExt = extStore.getSecret(account: acct)
        assertTrue(readByExt["found"] as? Bool == true, "extension must read secret written by host in same access group")
        assertTrue((readByExt["value"] as? [String: Any])?["key"] as? String == "fake-v1-secret", "extension value must match host write")
        assertTrue(otherGroupStore.getSecret(account: acct)["found"] as? Bool == false, "different access group must be isolated")
        print("PASS KeychainStore: shared accessGroup host write -> extension read & group isolation")

        // 2. Extension overwrites via SecItemUpdate (no delete, no add)
        let r2 = extStore.setSecret(account: acct, value: ["key": "fake-v2-secret", "courses": ["c1", "c2"]])
        assertTrue(r2["ok"] as? Bool == true, "extension overwrite should succeed via SecItemUpdate")
        assertTrue(mock.updateCalls == 2 && mock.addCalls == 1 && mock.deleteCalls == 0, "overwrite must use SecItemUpdate without add or delete")
        let readByHost = hostStore.getSecret(account: acct)
        assertTrue((readByHost["value"] as? [String: Any])?["key"] as? String == "fake-v2-secret", "host must read extension update")
        print("PASS KeychainStore: extension overwrite via SecItemUpdate")

        // 3. Injected update failure MUST preserve old value and never delete
        mock.injectedUpdateFailure = errSecAuthFailed
        let r3 = extStore.setSecret(account: acct, value: ["key": "fake-v3-secret", "courses": []])
        assertTrue(r3["ok"] as? Bool == false, "failed update must return ok=false")
        assertTrue((r3["error"] as? String)?.hasPrefix("KEYCHAIN_UPDATE_") == true, "failed update must report update error")
        assertTrue(mock.deleteCalls == 0 && mock.addCalls == 1, "failed update must never delete or add")
        let readAfterFail = hostStore.getSecret(account: acct)
        assertTrue(readAfterFail["found"] as? Bool == true, "old value must still exist after update failure")
        assertTrue((readAfterFail["value"] as? [String: Any])?["key"] as? String == "fake-v2-secret", "old value fake-v2-secret must stay intact")
        mock.injectedUpdateFailure = nil
        print("PASS KeychainStore: failed update preserves old value")

        // 4. Safari Profile isolation (SFExtensionProfileKey UUID A vs UUID B vs Default)
        let profA = "11111111-1111-1111-1111-111111111111"
        let profB = "22222222-2222-2222-2222-222222222222"
        assertTrue(extStore.setSecret(account: acct, value: ["key": "fake-profA-key", "courses": []], profileId: profA)["ok"] as? Bool == true, "profile A write")
        assertTrue(extStore.setSecret(account: acct, value: ["key": "fake-profB-key", "courses": []], profileId: profB)["ok"] as? Bool == true, "profile B write")
        assertTrue((extStore.getSecret(account: acct, profileId: profA)["value"] as? [String: Any])?["key"] as? String == "fake-profA-key", "profile A reads A")
        assertTrue((extStore.getSecret(account: acct, profileId: profB)["value"] as? [String: Any])?["key"] as? String == "fake-profB-key", "profile B reads B")
        assertTrue((extStore.getSecret(account: acct, profileId: nil)["value"] as? [String: Any])?["key"] as? String == "fake-v2-secret", "default profile stays isolated")

        // Clearing Profile A only must NOT affect Profile B or Default profile
        assertTrue(extStore.clearAll(profileId: profA, allProfiles: false)["ok"] as? Bool == true, "clear profile A")
        assertTrue(extStore.getSecret(account: acct, profileId: profA)["found"] as? Bool == false, "profile A cleared")
        assertTrue(extStore.getSecret(account: acct, profileId: profB)["found"] as? Bool == true, "profile B preserved")
        assertTrue(extStore.getSecret(account: acct, profileId: nil)["found"] as? Bool == true, "default profile preserved")
        print("PASS KeychainStore: Safari profile isolation and per-profile clear")

        // 5. Host clearAll(allProfiles: true) removes all profiles and default items
        let cleared = hostStore.clearAll(profileId: nil, allProfiles: true)
        assertTrue(cleared["ok"] as? Bool == true, "host clearAll should succeed")
        assertTrue(extStore.getSecret(account: acct, profileId: profB)["found"] as? Bool == false, "profile B cleared by host clearAll")
        assertTrue(extStore.getSecret(account: acct, profileId: nil)["found"] as? Bool == false, "default cleared by host clearAll")
        assertTrue(mock.items.isEmpty, "all entries in test service must be cleared")
        print("PASS KeychainStore: host clearAll removes all profiles")

        // =========================================================================
        // v1.0.1 Simulated LocalAuthentication & R1/R4/R5/R6 Native Reveal Tests (6 - 16)
        // =========================================================================
        var fakeNow = Date(timeIntervalSince1970: 1_700_000_000)
        var windowActive = true
        let keyA = "sk-demo-userA-1111222233339f2a"
        let keyB = "sk-demo-userB-9999888877779f2a"
        let acctA = "deepseek:[\"https://mooc1.chaoxing.com\",\"userA\"]"
        let acctB = "deepseek:[\"https://mooc1.chaoxing.com\",\"userB\"]"
        let emptyUserAcct = "deepseek:[\"https://mooc1.chaoxing.com\",\"\"]"

        // 6. SHA-256 fingerprint & full digest normalization
        let fpA = KeyFingerprint.sha256Fingerprint(of: keyA)!
        let fpATrimmed = KeyFingerprint.sha256Fingerprint(of: "  \(keyA)\n")
        let fpB = KeyFingerprint.sha256Fingerprint(of: keyB)!
        assertTrue(fpA == fpATrimmed, "whitespace-trimmed key must produce identical SHA-256 fingerprint")
        assertTrue(fpA.count == 14 && fpA != fpB, "same-tail different keys must produce distinct 4-4-4 fingerprints")
        assertTrue(KeyFingerprint.sha256Fingerprint(of: "short") == nil, "invalid short key must return nil fingerprint")
        print("PASS KeyReveal: SHA-256 4-4-4 fingerprint normalization & collision separation")

        // Seed two profiles / two users to verify zero cross-user or first-item leakage
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyA, "courses": []], profileId: profA)["ok"] as? Bool == true, "seed A")
        assertTrue(extStore.setSecret(account: acctB, value: ["key": keyB, "courses": []], profileId: profB)["ok"] as? Bool == true, "seed B")
        assertTrue(extStore.setSecret(account: emptyUserAcct, value: ["key": keyA, "courses": []], profileId: nil)["ok"] as? Bool == true, "seed empty user slot")
        let verA = extStore.currentKeyVersion(account: acctA, profileId: profA)!
        let verB = extStore.currentKeyVersion(account: acctB, profileId: profB)!
        assertTrue(verA.hasPrefix("v1:") && verA != verB, "native key versions must be distinct authoritative digests")

        // Pure metadata update preserves native key version
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyA, "courses": ["c1"], "meta": ["nickname": "主钥"]], profileId: profA)["ok"] as? Bool == true, "metadata update")
        assertTrue(extStore.currentKeyVersion(account: acctA, profileId: profA) == verA, "metadata-only update must preserve nativeKeyVer")

        let mockAuth = MockDeviceOwnerAuthenticator()
        let revealCtrl = KeyRevealController(
            store: hostStore,
            authenticator: mockAuth,
            revealDuration: 10.0,
            nowProvider: { fakeNow },
            useRunLoopTimer: false,
            isWindowActiveProvider: { windowActive }
        )

        func issueAndConfirmA(_ versionOverride: String? = nil) -> [String: Any] {
            revealCtrl.hideImmediately(reason: .manualHide)
            let v = versionOverride ?? extStore.currentKeyVersion(account: acctA, profileId: profA)!
            let r = extStore.createRevealRequest(account: acctA, profileId: profA, expectedFingerprint: fpA, expectedKeyVer: v, now: fakeNow)
            revealCtrl.refreshPendingTicket()
            return r
        }

        // 7. R1: Empty user slot & malformed accounts strictly rejected
        let emptyUserReq = extStore.createRevealRequest(
            account: emptyUserAcct,
            profileId: nil,
            expectedFingerprint: fpA,
            expectedKeyVer: extStore.currentKeyVersion(account: emptyUserAcct, profileId: nil)!,
            now: fakeNow
        )
        assertTrue(emptyUserReq["ok"] as? Bool == false && emptyUserReq["error"] as? String == "INVALID_REVEAL_REQUEST", "empty-user slot must be rejected at ticket creation")
        let emptyUserTicket = RevealTicket(
            requestId: "empty-u",
            account: emptyUserAcct,
            profileId: nil,
            expectedFingerprint: fpA,
            expectedKeyVer: verA,
            createdAt: fakeNow.timeIntervalSince1970,
            expiresAt: fakeNow.timeIntervalSince1970 + 60
        )
        assertTrue(hostStore.saveRevealTicket(emptyUserTicket), "seed forged empty-user ticket")
        assertTrue(revealCtrl.refreshPendingTicket() == nil, "refreshPendingTicket must reject empty-user ticket")
        revealCtrl.authenticateAndReveal()
        assertTrue(revealCtrl.revealedKey == nil, "must never reveal empty-user ticket")
        print("PASS KeyReveal(R1): empty-user slot and malformed account strictly rejected")

        // 8. No pending ticket -> NEVER grabs first item or enumerates profiles
        var revealedFlag = false
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .noPendingRequest, "must not reveal without explicit confirmed ticket")
        assertTrue(mockAuth.authCalls == 0, "must not prompt auth when no ticket exists")
        print("PASS KeyReveal: refuses reveal without explicit ticket (never picks first keychain item)")

        // 9. Extension creates reveal ticket -> reply contains NO plaintext; wrong profile/fingerprint/version rejected
        let badProfileReq = extStore.createRevealRequest(account: acctA, profileId: profB, expectedFingerprint: fpA, expectedKeyVer: verA, now: fakeNow)
        assertTrue(badProfileReq["ok"] as? Bool == false, "wrong profile must be rejected")
        let badFpReq = extStore.createRevealRequest(account: acctA, profileId: profA, expectedFingerprint: fpB, expectedKeyVer: verA, now: fakeNow)
        assertTrue(badFpReq["ok"] as? Bool == false && badFpReq["error"] as? String == "KEY_VERSION_MISMATCH", "wrong fingerprint must be rejected")
        let badVerReq = extStore.createRevealRequest(account: acctA, profileId: profA, expectedFingerprint: fpA, expectedKeyVer: "wrong-version", now: fakeNow)
        assertTrue(badVerReq["ok"] as? Bool == false && badVerReq["error"] as? String == "KEY_VERSION_MISMATCH", "unrelated expectedKeyVer must be rejected")

        let reqReply = issueAndConfirmA()
        assertTrue(reqReply["ok"] as? Bool == true, "valid reveal request should succeed")
        assertTrue(reqReply["key"] == nil && reqReply["value"] == nil && reqReply["secret"] == nil, "extension reply must NEVER include plaintext key")
        assertTrue(!"\(reqReply)".contains(keyA) && !"\(reqReply)".contains(keyB), "extension reply must NEVER leak plaintext key")
        print("PASS KeyReveal: single-use ticket binds profile+user+full-digest+version and returns zero plaintext to web")

        // 10. Simulated LocalAuthentication cancel / failure / unavailable -> NEVER reveal
        for (outcome, expectedErr): (DeviceOwnerAuthOutcome, RevealError) in [
            (.cancelled, .authCancelled),
            (.failed("wrong password"), .authFailed),
            (.unavailable("no biometrics/passcode"), .authUnavailable),
        ] {
            mockAuth.nextOutcome = outcome
            revealCtrl.authenticateAndReveal { revealedFlag = $0 }
            assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == expectedErr, "expected \(expectedErr)")
        }
        assertTrue(mockAuth.authCalls == 3, "each attempt must invoke fresh authentication")
        print("PASS KeyReveal: simulated auth cancel, failure, and unavailable never reveal plaintext")

        // 11. Control A auth success -> reveals exact user A key, consumes ticket (no replay), hides at 10s timeout
        mockAuth.nextOutcome = .success
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(revealedFlag && revealCtrl.revealedKey == keyA && revealCtrl.remainingSeconds == 10, "auth success must reveal exact keyA")
        assertTrue(hostStore.loadRevealTicket() == nil, "single-use ticket must be consumed immediately")
        fakeNow = fakeNow.addingTimeInterval(5)
        revealCtrl.tick()
        assertTrue(revealCtrl.revealedKey == keyA && revealCtrl.remainingSeconds == 5, "key remains visible before 10s")
        fakeNow = fakeNow.addingTimeInterval(6)
        revealCtrl.tick()
        assertTrue(revealCtrl.revealedKey == nil && revealCtrl.lastHideReason == .timeout, "must auto-hide at 10s timeout")
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .noPendingRequest, "consumed ticket cannot be replayed")
        print("PASS KeyReveal: auth success reveals exact key, enforces 10s timeout, and prevents ticket replay")

        // 12. R4: Hide events DURING in-flight authentication invalidate late .success + inactive window check
        let hideCases: [(String, (KeyRevealController) -> Void, RevealHideReason)] = [
            ("lostFocus", { $0.handleAppLostFocus() }, .lostFocus),
            ("backgrounded", { $0.handleAppBackgrounded() }, .backgrounded),
            ("screenLocked", { $0.handleScreenLocked() }, .screenLocked),
            ("windowClosed", { $0.handleWindowClosed() }, .windowClosed),
        ]
        for (label, trigger, _) in hideCases {
            assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue for R4 \(label)")
            mockAuth.beforeComplete = { trigger(revealCtrl) }
            revealCtrl.authenticateAndReveal { revealedFlag = $0 }
            mockAuth.beforeComplete = nil
            assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .interruptedByHide, "R4 \(label) during auth must block late success")
        }
        // Inactive window on completion also blocks reveal
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue for inactive window")
        mockAuth.beforeComplete = { windowActive = false }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        mockAuth.beforeComplete = nil
        windowActive = true
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .interruptedByHide, "R4 inactive window on completion must block reveal")
        print("PASS KeyReveal(R4): in-flight hide events (focus/background/lock/close) & inactive window invalidate late auth success")

        // 13. R5: UI-confirmed ticket A replaced by B before auth OR during auth -> rejects and preserves B!
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "confirm A in UI")
        assertTrue(extStore.createRevealRequest(account: acctB, profileId: profB, expectedFingerprint: fpB, expectedKeyVer: verB, now: fakeNow)["ok"] as? Bool == true, "profile B writes ticket B")
        let ticketBBefore = hostStore.loadRevealTicket()!
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .targetChanged, "R5 UI A replaced by B before auth must reject")
        assertTrue(hostStore.loadRevealTicket()?.requestId == ticketBBefore.requestId, "R6 rejecting stale A must NOT delete newer ticket B")

        // Also test target swap DURING auth dialog
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "confirm A before mid-auth swap")
        var midSwapTicketId = ""
        mockAuth.beforeComplete = {
            let rB = extStore.createRevealRequest(account: acctB, profileId: profB, expectedFingerprint: fpB, expectedKeyVer: verB, now: fakeNow)
            midSwapTicketId = rB["requestId"] as? String ?? ""
        }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        mockAuth.beforeComplete = nil
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .targetChanged, "R5 mid-auth ticket swap must reject")
        assertTrue(hostStore.loadRevealTicket()?.requestId == midSwapTicketId, "R6 mid-auth rejection must NOT delete newer ticket B")
        hostStore.deleteRevealTicket()
        print("PASS KeyReveal(R5): UI-bound ticket prevents A->B target swap before/during auth without deleting B")

        // 14. R5: Key rotation A -> B -> A and Delete A -> Re-import A invalidate prior ticket (even with identical fingerprint!)
        let verBeforeRotate = extStore.currentKeyVersion(account: acctA, profileId: profA)!
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue ticket for A before A->B->A")
        let keyTemp = "sk-demo-temp-rotation-555566667777"
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyTemp, "courses": []], profileId: profA)["ok"] as? Bool == true, "rotate A -> temp")
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyA, "courses": []], profileId: profA)["ok"] as? Bool == true, "rotate temp -> A")
        let verAfterRotate = extStore.currentKeyVersion(account: acctA, profileId: profA)!
        assertTrue(verAfterRotate != verBeforeRotate, "A -> B -> A must assign a fresh nativeKeyVer UUID")
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .keyChanged, "A -> B -> A must invalidate old ticket despite identical display fingerprint")

        // Delete A -> Re-import A
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue ticket before delete -> reimport")
        let verBeforeDel = extStore.currentKeyVersion(account: acctA, profileId: profA)!
        assertTrue(extStore.deleteSecret(account: acctA, profileId: profA)["ok"] as? Bool == true, "delete A")
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyA, "courses": []], profileId: profA)["ok"] as? Bool == true, "re-import A")
        let verAfterReimport = extStore.currentKeyVersion(account: acctA, profileId: profA)!
        assertTrue(verAfterReimport != verBeforeDel, "delete -> re-import A must assign a fresh nativeKeyVer UUID")
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .keyChanged, "delete -> re-import A must invalidate old ticket")
        print("PASS KeyReveal(R5): rotate A->B->A and delete->reimport A both mint fresh nativeKeyVer and reject stale tickets")

        // 15. R6: Ticket consumption delete failure (errSecAuthFailed) MUST reject every attempt
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue ticket for R6")
        mock.injectedDeleteFailure = errSecAuthFailed
        for attempt in 1...2 {
            revealCtrl.authenticateAndReveal { revealedFlag = $0 }
            assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .ticketConsumptionFailed, "R6 delete failure attempt \(attempt) must refuse reveal")
            revealCtrl.refreshPendingTicket()
        }
        mock.injectedDeleteFailure = nil
        hostStore.deleteRevealTicket()
        print("PASS KeyReveal(R6): failed single-use ticket consumption strictly refuses reveal across repeated attempts")

        // 16. Immediate hide while revealed (focus/background/lock/close/key rotation) + expired ticket (> 60s)
        for (label, trigger, expectedReason) in hideCases {
            assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue for visible \(label)")
            revealCtrl.authenticateAndReveal { revealedFlag = $0 }
            assertTrue(revealedFlag && revealCtrl.revealedKey == keyA, "revealed before \(label)")
            trigger(revealCtrl)
            assertTrue(revealCtrl.revealedKey == nil && revealCtrl.lastHideReason == expectedReason, "\(label) must hide immediately")
        }
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue for expiry")
        fakeNow = fakeNow.addingTimeInterval(61)
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .requestExpired, "expired ticket must be rejected")
        print("PASS KeyReveal: immediate hide when revealed & 60s ticket expiry verified")

        // 17. R6: Concurrent interleave between two KeychainStore instances during delete preserves B and rejects A
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue A before concurrent B")
        mock.beforeDelete = {
            mock.beforeDelete = nil
            let rB = extStore.createRevealRequest(
                account: acctB,
                profileId: profB,
                expectedFingerprint: fpB,
                expectedKeyVer: extStore.currentKeyVersion(account: acctB, profileId: profB)!,
                now: fakeNow
            )
            assertTrue(rB["ok"] as? Bool == true && extStore.loadRevealTicket()?.account == acctB, "B must be written before A delete")
        }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .targetChanged, "superseded A must be rejected")
        assertTrue(extStore.loadRevealTicket()?.account == acctB, "concurrently issued B must be preserved")
        hostStore.deleteRevealTicket()

        // Also test non-deleting concurrent insert (B written directly at higher sequence without deleting A)
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue A before non-deleting concurrent B")
        let ticketA = hostStore.loadRevealTicket()!
        mock.beforeDelete = {
            mock.beforeDelete = nil
            let directB = RevealTicket(
                requestId: "direct-concurrent-B",
                account: acctB,
                profileId: profB,
                expectedFingerprint: fpB,
                expectedKeyVer: extStore.currentKeyVersion(account: acctB, profileId: profB)!,
                expectedFullDigest: KeyFingerprint.sha256FullHex(of: keyB)!,
                createdAt: fakeNow.timeIntervalSince1970,
                expiresAt: fakeNow.timeIntervalSince1970 + 60,
                sequence: ticketA.sequence + 1
            )
            let dataB = try! JSONEncoder().encode(directB)
            let addAttrs: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: testService,
                kSecAttrAccessGroup as String: sharedGroup,
                kSecUseDataProtectionKeychain as String: true,
                kSecAttrAccount as String: KeychainStore.revealTicketAccount(for: directB.requestId),
                kSecValueData as String: dataB,
            ]
            assertTrue(mock.add(addAttrs as CFDictionary, nil) == errSecSuccess, "inject direct B")
        }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .targetChanged, "post-delete sequence check must reject superseded A")
        assertTrue(extStore.loadRevealTicket()?.requestId == "direct-concurrent-B", "direct concurrent B must remain intact")
        hostStore.deleteRevealTicket()
        print("PASS KeyReveal(R6): per-request ticket account & sequence check preserve concurrent B and reject superseded A")

        // 18. R5: Key rotation OR ticket expiry during consumption rejected before setting revealedKey
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue A before mid-consume rotation")
        mock.beforeDelete = {
            mock.beforeDelete = nil
            let rot = extStore.setSecret(account: acctA, value: ["key": keyB, "courses": []], profileId: profA)
            assertTrue(rot["ok"] as? Bool == true, "rotate keyA -> keyB during consume")
        }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .keyChanged, "post-consume live secret check must reject rotated key")

        // Restore keyA and test expiry during consumption
        assertTrue(extStore.setSecret(account: acctA, value: ["key": keyA, "courses": []], profileId: profA)["ok"] as? Bool == true, "restore keyA")
        assertTrue(issueAndConfirmA()["ok"] as? Bool == true, "issue A before mid-consume expiry")
        mock.beforeDelete = {
            mock.beforeDelete = nil
            fakeNow = fakeNow.addingTimeInterval(61)
        }
        revealCtrl.authenticateAndReveal { revealedFlag = $0 }
        assertTrue(!revealedFlag && revealCtrl.revealedKey == nil && revealCtrl.lastError == .requestExpired, "post-consume expiry check must reject expired ticket")
        print("PASS KeyReveal(R5): post-consume live key version & expiry verification reject mid-consumption changes")
    }
}

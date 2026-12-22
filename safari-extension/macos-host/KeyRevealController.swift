import Foundation
import LocalAuthentication
import Combine

enum DeviceOwnerAuthOutcome: Equatable {
    case success
    case cancelled
    case failed(String)
    case unavailable(String)
}

protocol DeviceOwnerAuthenticator {
    func authenticate(reason: String, completion: @escaping (DeviceOwnerAuthOutcome) -> Void)
}

/// Production macOS LocalAuthentication device-owner authenticator.
/// Allocates a brand-new LAContext for every single reveal attempt and invalidates it afterward
/// so system authentication is never reused or cached across reveals.
final class LocalAuthenticationDeviceAuthenticator: DeviceOwnerAuthenticator {
    func authenticate(reason: String, completion: @escaping (DeviceOwnerAuthOutcome) -> Void) {
        let context = LAContext()
        context.localizedCancelTitle = "取消"
        var policyError: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
            let msg = policyError?.localizedDescription ?? "系统设备所有者认证不可用"
            context.invalidate()
            completion(.unavailable(msg))
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
            defer { context.invalidate() }
            if ok {
                completion(.success)
                return
            }
            if let laErr = error as? LAError {
                switch laErr.code {
                case .userCancel, .systemCancel, .appCancel:
                    completion(.cancelled)
                    return
                case .biometryNotAvailable, .passcodeNotSet, .biometryNotEnrolled:
                    completion(.unavailable(laErr.localizedDescription))
                    return
                default:
                    completion(.failed(laErr.localizedDescription))
                    return
                }
            }
            completion(.failed(error?.localizedDescription ?? "身份认证未通过"))
        }
    }
}

enum RevealHideReason: String, Equatable {
    case timeout
    case lostFocus
    case backgrounded
    case screenLocked
    case windowClosed
    case keyChanged
    case manualHide
    case cleared
}

enum RevealError: String, Equatable, Error {
    case noPendingRequest
    case requestExpired
    case ambiguousIdentity
    case targetChanged
    case authCancelled
    case authFailed
    case authUnavailable
    case interruptedByHide
    case ticketConsumptionFailed
    case secretNotFound
    case keyChanged
}

/// Native macOS Host App controller for short-lived, device-owner-authenticated full API key reveal.
/// Enforces:
/// 1. Only reveals the exact UI-confirmed single-use ticket (bound to Safari profile + unique non-empty user +
///    full SHA-256 digest + authoritative native key version); never enumerates or picks "first key".
/// 2. Re-authenticates via LocalAuthentication deviceOwnerAuthentication before every reveal.
/// 3. Hide events (focus loss, background, screen lock, window close) invalidate both visible secrets AND
///    any in-flight authentication attempt; window active state is re-checked before display.
/// 4. Requires strictly verified single-use ticket consumption (Keychain delete == errSecSuccess + absent)
///    before revealing; delete failure or target mismatch always refuses display without deleting newer tickets.
/// 5. Plaintext key stays strictly in native memory; never returned to web pages or Safari extension.
final class KeyRevealController: ObservableObject {
    static let defaultRevealDuration: TimeInterval = 10.0

    @Published private(set) var revealedKey: String? = nil
    @Published private(set) var remainingSeconds: Int = 0
    @Published private(set) var pendingTicket: RevealTicket? = nil
    @Published private(set) var statusMessage: String = ""
    @Published private(set) var lastHideReason: RevealHideReason? = nil
    @Published private(set) var lastError: RevealError? = nil
    @Published private(set) var isAuthenticating: Bool = false

    private let store: KeychainStore
    private let authenticator: DeviceOwnerAuthenticator
    private let revealDuration: TimeInterval
    private let nowProvider: () -> Date
    private let useRunLoopTimer: Bool
    private let isWindowActiveProvider: (() -> Bool)?

    private var activeTicket: RevealTicket? = nil
    private var revealExpiresAt: Date? = nil
    private var timer: Timer? = nil
    private var authAttemptId: UInt64 = 0

    init(
        store: KeychainStore,
        authenticator: DeviceOwnerAuthenticator = LocalAuthenticationDeviceAuthenticator(),
        revealDuration: TimeInterval = KeyRevealController.defaultRevealDuration,
        nowProvider: @escaping () -> Date = Date.init,
        useRunLoopTimer: Bool = true,
        isWindowActiveProvider: (() -> Bool)? = nil
    ) {
        self.store = store
        self.authenticator = authenticator
        self.revealDuration = max(1.0, revealDuration)
        self.nowProvider = nowProvider
        self.useRunLoopTimer = useRunLoopTimer
        self.isWindowActiveProvider = isWindowActiveProvider
    }

    deinit {
        stopTimer()
    }

    /// Refreshes the currently pending single-use reveal ticket from the shared Keychain.
    /// Automatically discards expired or invalid-identity tickets.
    @discardableResult
    func refreshPendingTicket() -> RevealTicket? {
        guard let ticket = store.loadRevealTicket() else {
            pendingTicket = nil
            return nil
        }
        let now = nowProvider().timeIntervalSince1970
        guard isValidTicketIdentity(ticket) else {
            _ = store.consumeRevealTicket(expectedRequestId: ticket.requestId)
            pendingTicket = nil
            return nil
        }
        if now > ticket.expiresAt {
            _ = store.consumeRevealTicket(expectedRequestId: ticket.requestId)
            pendingTicket = nil
            return nil
        }
        pendingTicket = ticket
        return ticket
    }

    private func isValidTicketIdentity(_ ticket: RevealTicket) -> Bool {
        guard KeychainStore.isValidUserAccount(ticket.account),
              !ticket.requestId.isEmpty,
              !ticket.expectedFingerprint.isEmpty,
              !ticket.expectedKeyVer.isEmpty else {
            return false
        }
        return true
    }

    private func verifyTicketMatchesLiveSecret(_ ticket: RevealTicket) -> Result<String, RevealError> {
        let secretRes = store.getSecret(account: ticket.account, profileId: ticket.profileId)
        guard secretRes["ok"] as? Bool == true,
              secretRes["found"] as? Bool == true,
              let payload = secretRes["value"] as? [String: Any],
              let rawKey = payload["key"] as? String,
              let normalized = KeyFingerprint.normalize(rawKey),
              let actualFullHex = KeyFingerprint.sha256FullHex(of: normalized),
              let actualFp = KeyFingerprint.sha256Fingerprint(of: normalized),
              let actualVer = store.currentKeyVersion(account: ticket.account, profileId: ticket.profileId) else {
            return .failure(.secretNotFound)
        }
        guard actualFp == ticket.expectedFingerprint,
              actualVer == ticket.expectedKeyVer,
              (ticket.expectedFullDigest.isEmpty || ticket.expectedFullDigest == actualFullHex) else {
            return .failure(.keyChanged)
        }
        return .success(normalized)
    }

    /// Requires a UI-confirmed, non-expired single-use reveal ticket and fresh device-owner authentication.
    func authenticateAndReveal(
        expectedRequestId: String? = nil,
        completion: ((Bool) -> Void)? = nil
    ) {
        if isAuthenticating {
            completion?(false)
            return
        }
        if revealedKey != nil {
            hideImmediately(reason: .manualHide)
        }
        lastError = nil

        // R5: Bind strictly to the ticket already refreshed and confirmed in the Host UI.
        guard let confirmedTicket = self.pendingTicket else {
            if let unconfirmed = store.loadRevealTicket() {
                if !isValidTicketIdentity(unconfirmed) {
                    _ = store.consumeRevealTicket(expectedRequestId: unconfirmed.requestId)
                    lastError = .ambiguousIdentity
                    statusMessage = "查看请求的身份标识无效或缺少唯一用户标识，已拒绝展示。"
                } else if nowProvider().timeIntervalSince1970 > unconfirmed.expiresAt {
                    _ = store.consumeRevealTicket(expectedRequestId: unconfirmed.requestId)
                    lastError = .requestExpired
                    statusMessage = "该单次查看请求已过期（超过 60 秒），请在课程页重新发起。"
                } else {
                    lastError = .noPendingRequest
                    statusMessage = "请先点击「刷新查看请求」核对目标身份与指纹后再进行认证。"
                }
            } else {
                lastError = .noPendingRequest
                statusMessage = "未检测到有效的查看请求。请先在目标学习通页面的课序「设置 → DeepSeek API 管理」中点击「在 macOS 宿主中认证查看完整密钥」。"
            }
            completion?(false)
            return
        }
        if let expectedId = expectedRequestId, confirmedTicket.requestId != expectedId {
            pendingTicket = nil
            lastError = .targetChanged
            statusMessage = "界面确认的查看请求已变化，请先刷新并重新核对目标请求。"
            completion?(false)
            return
        }
        guard isValidTicketIdentity(confirmedTicket) else {
            _ = store.consumeRevealTicket(expectedRequestId: confirmedTicket.requestId)
            pendingTicket = nil
            lastError = .ambiguousIdentity
            statusMessage = "查看请求的身份标识无效或无法唯一确定，已拒绝展示。"
            completion?(false)
            return
        }
        let nowTs = nowProvider().timeIntervalSince1970
        if nowTs > confirmedTicket.expiresAt {
            _ = store.consumeRevealTicket(expectedRequestId: confirmedTicket.requestId)
            pendingTicket = nil
            lastError = .requestExpired
            statusMessage = "该单次查看请求已过期（超过 60 秒），请在课程页重新发起。"
            completion?(false)
            return
        }
        // R5: Pre-auth check that Keychain still holds the EXACT same confirmed ticket (no silent swap to B).
        guard let liveTicket = store.loadRevealTicket(), liveTicket == confirmedTicket else {
            pendingTicket = nil
            lastError = .targetChanged
            statusMessage = "待处理查看请求已被其他配置或会话替换，已拒绝认证，请先刷新并重新核对目标。"
            completion?(false)
            return
        }
        // R5: Pre-auth check of authoritative native key version & full SHA-256 digest.
        if case .failure(let err) = verifyTicketMatchesLiveSecret(confirmedTicket) {
            pendingTicket = nil
            lastError = err
            statusMessage = err == .secretNotFound
                ? "未找到该身份对应的已保存密钥（可能已被删除）。"
                : "密钥版本已变化，已拒绝认证，请在课程页重新发起查看请求。"
            completion?(false)
            return
        }
        // R4: Check window active/visible before starting authentication.
        if let activeCheck = isWindowActiveProvider, !activeCheck() {
            lastError = .interruptedByHide
            statusMessage = "当前窗口非活动或不可见，已取消认证。"
            completion?(false)
            return
        }

        authAttemptId &+= 1
        let currentAttempt = authAttemptId
        isAuthenticating = true
        statusMessage = "正在请求 macOS 设备所有者身份认证…"
        let reason = "验证设备所有者身份以短时查看课序 DeepSeek API 密钥（指纹 \(confirmedTicket.expectedFingerprint)）"

        authenticator.authenticate(reason: reason) { [weak self] outcome in
            let finalize = {
                guard let self = self else {
                    completion?(false)
                    return
                }
                self.isAuthenticating = false
                // R4: If any hide/focus-loss/background/lock/close event invalidated this in-flight attempt, abort!
                if currentAttempt != self.authAttemptId {
                    self.revealedKey = nil
                    self.lastError = .interruptedByHide
                    self.statusMessage = "认证期间窗口失焦、切后台、锁屏或关闭，已取消显示密钥。"
                    completion?(false)
                    return
                }
                if let activeCheck = self.isWindowActiveProvider, !activeCheck() {
                    self.revealedKey = nil
                    self.lastError = .interruptedByHide
                    self.statusMessage = "窗口当前非活动或不可见，已取消显示密钥。"
                    completion?(false)
                    return
                }
                switch outcome {
                case .cancelled:
                    self.lastError = .authCancelled
                    self.statusMessage = "已取消系统认证，未显示密钥。"
                    completion?(false)
                case .unavailable(let detail):
                    self.lastError = .authUnavailable
                    self.statusMessage = "当前环境无法进行系统设备所有者认证（\(detail)），禁止降级显示。"
                    completion?(false)
                case .failed(let detail):
                    self.lastError = .authFailed
                    self.statusMessage = "系统身份认证失败（\(detail)），未显示密钥。"
                    completion?(false)
                case .success:
                    self.completeRevealAfterAuth(
                        confirmedTicket: confirmedTicket,
                        attemptId: currentAttempt,
                        completion: completion
                    )
                }
            }
            if self?.useRunLoopTimer == true && !Thread.isMainThread {
                DispatchQueue.main.async(execute: finalize)
            } else {
                finalize()
            }
        }
    }

    private func completeRevealAfterAuth(
        confirmedTicket: RevealTicket,
        attemptId: UInt64,
        completion: ((Bool) -> Void)?
    ) {
        // R4: Re-verify in-flight attempt has not been invalidated and window is still active.
        guard attemptId == authAttemptId, (isWindowActiveProvider?() ?? true) else {
            revealedKey = nil
            lastError = .interruptedByHide
            statusMessage = "认证期间窗口状态已变化，已取消显示密钥。"
            completion?(false)
            return
        }

        // R5: Re-verify Keychain still holds the EXACT UI-confirmed ticket (requestId, account, profileId, version, expiry).
        guard let currentTicket = store.loadRevealTicket(),
              currentTicket == confirmedTicket,
              isValidTicketIdentity(currentTicket) else {
            pendingTicket = nil
            lastError = .targetChanged
            statusMessage = "查看请求已失效或已被其他请求替换，请重新刷新核对。"
            completion?(false)
            return
        }
        let now = nowProvider()
        if now.timeIntervalSince1970 > currentTicket.expiresAt {
            _ = store.consumeRevealTicket(expectedRequestId: currentTicket.requestId)
            pendingTicket = nil
            lastError = .requestExpired
            statusMessage = "查看请求已过期，请重新发起。"
            completion?(false)
            return
        }

        // R5: Re-verify live secret matches exact profile + user + full SHA-256 digest + authoritative native key version.
        let secretCheck = verifyTicketMatchesLiveSecret(currentTicket)
        guard case .success = secretCheck else {
            if case .failure(let err) = secretCheck {
                lastError = err
            } else {
                lastError = .keyChanged
            }
            _ = store.consumeRevealTicket(expectedRequestId: currentTicket.requestId)
            pendingTicket = nil
            statusMessage = lastError == .secretNotFound
                ? "未找到该身份对应的已保存密钥（可能已被删除）。"
                : "密钥版本已变化，已拒绝展示，请在课程页重新发起查看请求。"
            completion?(false)
            return
        }

        // R6: Must strictly succeed in consuming THIS exact per-request ticket before revealing!
        let consumeResult = store.consumeRevealTicket(expectedRequestId: currentTicket.requestId)
        guard case .consumed(let consumedTicket) = consumeResult else {
            pendingTicket = nil
            switch consumeResult {
            case .missingOrMismatch:
                lastError = .targetChanged
                statusMessage = "单次查看请求已被其他会话消费或替换，已拒绝展示。"
            case .deleteFailed:
                lastError = .ticketConsumptionFailed
                statusMessage = "无法确认消费单次查看票据（钥匙串删除失败），为保证单次约束已拒绝展示。"
            case .consumed:
                break
            }
            completion?(false)
            return
        }

        // Post-consumption final verification: re-check attempt validity, window state, expiry, AND live secret instance!
        guard attemptId == authAttemptId, (isWindowActiveProvider?() ?? true) else {
            revealedKey = nil
            pendingTicket = nil
            lastError = .interruptedByHide
            statusMessage = "消费票据期间窗口状态已变化，已取消显示密钥。"
            completion?(false)
            return
        }
        let postNow = nowProvider()
        guard postNow.timeIntervalSince1970 <= consumedTicket.expiresAt else {
            revealedKey = nil
            pendingTicket = nil
            lastError = .requestExpired
            statusMessage = "查看请求在消费后已过期，已拒绝展示。"
            completion?(false)
            return
        }
        let postSecretCheck = verifyTicketMatchesLiveSecret(consumedTicket)
        guard case .success(let finalNormalizedKey) = postSecretCheck else {
            revealedKey = nil
            pendingTicket = nil
            if case .failure(let err) = postSecretCheck {
                lastError = err
            } else {
                lastError = .keyChanged
            }
            statusMessage = lastError == .secretNotFound
                ? "消费票据期间密钥已被删除，已拒绝展示。"
                : "消费票据期间密钥版本已变化，已拒绝展示。"
            completion?(false)
            return
        }

        pendingTicket = nil
        revealedKey = finalNormalizedKey
        activeTicket = consumedTicket
        revealExpiresAt = postNow.addingTimeInterval(revealDuration)
        remainingSeconds = Int(ceil(revealDuration))
        lastHideReason = nil
        lastError = nil
        statusMessage = "已通过系统认证，完整密钥仅在此原生窗口短时展示 \(remainingSeconds) 秒。"
        startTimer()
        completion?(true)
    }

    /// Periodic tick (called by RunLoop timer in production and directly in unit tests).
    func tick() {
        guard revealedKey != nil, let expiresAt = revealExpiresAt else {
            stopTimer()
            return
        }
        let now = nowProvider()
        let left = expiresAt.timeIntervalSince(now)
        if left <= 0 {
            hideImmediately(reason: .timeout)
            return
        }
        if let activeCheck = isWindowActiveProvider, !activeCheck() {
            hideImmediately(reason: .lostFocus)
            return
        }
        // Check if the underlying key was deleted, rotated (including A -> B -> A), or re-imported while revealed
        if let ticket = activeTicket {
            if case .failure = verifyTicketMatchesLiveSecret(ticket) {
                hideImmediately(reason: .keyChanged)
                return
            }
        }
        remainingSeconds = max(1, Int(ceil(left)))
    }

    func hideImmediately(reason: RevealHideReason) {
        stopTimer()
        let wasShown = revealedKey != nil
        let wasAuthenticating = isAuthenticating
        if wasAuthenticating {
            authAttemptId &+= 1
            lastError = .interruptedByHide
        }
        revealedKey = nil
        activeTicket = nil
        revealExpiresAt = nil
        remainingSeconds = 0
        lastHideReason = reason
        if wasShown || wasAuthenticating || reason == .cleared {
            switch reason {
            case .timeout:
                statusMessage = "已达到 10 秒自动隐藏时限，密钥已隐藏。"
            case .lostFocus:
                statusMessage = "窗口失焦，密钥已立即隐藏（在途认证已作废）。"
            case .backgrounded:
                statusMessage = "应用切入后台，密钥已立即隐藏（在途认证已作废）。"
            case .screenLocked:
                statusMessage = "系统锁屏或休眠，密钥已立即隐藏（在途认证已作废）。"
            case .windowClosed:
                statusMessage = "窗口关闭，密钥已立即隐藏（在途认证已作废）。"
            case .keyChanged:
                statusMessage = "检测到密钥已变更或删除，已立即隐藏。"
            case .manualHide:
                statusMessage = "已手动隐藏完整密钥。"
            case .cleared:
                statusMessage = "钥匙串已清除，密钥与查看请求均已撤销。"
            }
        }
    }

    func handleAppLostFocus() {
        if revealedKey != nil || isAuthenticating {
            hideImmediately(reason: .lostFocus)
        }
    }

    func handleAppBackgrounded() {
        if revealedKey != nil || isAuthenticating {
            hideImmediately(reason: .backgrounded)
        }
    }

    func handleScreenLocked() {
        if revealedKey != nil || isAuthenticating {
            hideImmediately(reason: .screenLocked)
        }
    }

    func handleWindowClosed() {
        if revealedKey != nil || isAuthenticating {
            hideImmediately(reason: .windowClosed)
        }
    }

    func handleKeychainChanged() {
        if revealedKey != nil {
            tick()
        }
        refreshPendingTicket()
    }

    private func startTimer() {
        stopTimer()
        guard useRunLoopTimer else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            self?.tick()
        }
    }

    private func stopTimer() {
        timer?.invalidate()
        timer = nil
    }
}

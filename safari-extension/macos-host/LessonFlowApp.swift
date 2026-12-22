import SwiftUI
import SafariServices
import AppKit

@main
struct LessonFlowHostApp: App {
    var body: some Scene {
        WindowGroup("课序 · LessonFlow") {
            ContentView()
                .frame(minWidth: 500, minHeight: 460)
        }
    }
}

struct ContentView: View {
    @State private var enabledText = "正在检测 Safari 扩展状态…"
    @State private var statusMessage = ""
    @StateObject private var revealController: KeyRevealController
    private let store: KeychainStore

    init() {
        let sharedStore = KeychainStore()
        self.store = sharedStore
        // Verify on real macOS whether system LocalAuthentication sheet briefly resigns key window;
        // real-machine checklist tracks validating normal Touch ID/password focus transitions.
        _revealController = StateObject(
            wrappedValue: KeyRevealController(
                store: sharedStore,
                isWindowActiveProvider: {
                    NSApp.isActive && !NSApp.isHidden && (NSApp.keyWindow?.isVisible ?? true)
                }
            )
        )
    }

    private var extensionBundleID: String {
        let configured = Bundle.main.object(forInfoDictionaryKey: "LFExtensionBundleIdentifier") as? String
        if let id = configured, !id.isEmpty, !id.contains("$(") {
            return id
        }
        return "local.lessonflow.macos.host.Extension"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("课序 · LessonFlow for Safari")
                .font(.title2.bold())
            Text(enabledText)
                .foregroundStyle(.secondary)
            Text("1. 若曾使用 Userscripts 版课序，请先停用旧脚本以防双重运行。\n2. 点击下方按钮打开 Safari 扩展设置并启用「课序 · LessonFlow」。\n3. 在 Safari「设置 → 网站」中仅对学习通课程域名授权。\n4. DeepSeek 密钥按当前 macOS 用户保存在本机数据保护钥匙串，不写入网页存储。")
                .font(.callout)
            Text("钥匙串服务：\(store.service) · 共享组：\(store.accessGroup ?? "默认（未签名开发态）")")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack {
                Button("打开 Safari 扩展设置") {
                    SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleID) { error in
                        DispatchQueue.main.async {
                            statusMessage = error == nil ? "已打开 Safari 扩展偏好设置" : "无法打开 Safari 设置"
                        }
                    }
                }
                Button("清除本机全部钥匙串密钥", role: .destructive) {
                    revealController.hideImmediately(reason: .cleared)
                    let res = store.clearAll(profileId: nil, allProfiles: true)
                    revealController.refreshPendingTicket()
                    statusMessage = (res["ok"] as? Bool == true)
                        ? "已清除当前 macOS 用户在全部 Safari 配置中的课序密钥"
                        : "清除失败（\(res["error"] as? String ?? "未知错误")）"
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                Text("完整 API 密钥安全查看（仅限本原生窗口）")
                    .font(.headline)
                Text("为避免跨配置或跨用户混用，完整密钥不会在学习通网页或扩展弹窗中显示。请先在目标课程页「设置 → DeepSeek API 管理」点击发起单次查看请求，再于 60 秒内通过 Touch ID / 本机密码验证查看（10 秒后及失焦/切后台/锁屏/关闭时立即隐藏）。")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                if let ticket = revealController.pendingTicket {
                    Text("待处理单次请求 · 指纹 \(ticket.expectedFingerprint) · 配置隔离：\(ticket.profileId == nil ? "默认配置" : "独立 Safari 配置")")
                        .font(.caption)
                        .foregroundStyle(.primary)
                } else {
                    Text("当前无待处理的单次查看请求")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                HStack {
                    Button("刷新查看请求") {
                        revealController.refreshPendingTicket()
                    }
                    Button("认证并查看完整密钥（10 秒）") {
                        if let confirmed = revealController.pendingTicket {
                            revealController.authenticateAndReveal(expectedRequestId: confirmed.requestId)
                        } else {
                            revealController.authenticateAndReveal()
                        }
                    }
                    .disabled(revealController.isAuthenticating || revealController.pendingTicket == nil)

                    if revealController.revealedKey != nil {
                        Button("立即隐藏") {
                            revealController.hideImmediately(reason: .manualHide)
                        }
                    }
                }

                if let secret = revealController.revealedKey {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("完整密钥（\(revealController.remainingSeconds) 秒后自动隐藏）：")
                            .font(.caption.bold())
                        Text(secret)
                            .font(.system(.caption, design: .monospaced))
                            .textSelection(.enabled)
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.secondary.opacity(0.12))
                            .cornerRadius(6)
                    }
                }

                if !revealController.statusMessage.isEmpty {
                    Text(revealController.statusMessage)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }

            if !statusMessage.isEmpty {
                Text(statusMessage).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .padding(20)
        .onAppear {
            refreshState()
            revealController.refreshPendingTicket()
        }
        .onDisappear {
            revealController.handleWindowClosed()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willResignActiveNotification)) { _ in
            revealController.handleAppLostFocus()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { _ in
            revealController.handleAppLostFocus()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didHideNotification)) { _ in
            revealController.handleAppBackgrounded()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.willCloseNotification)) { _ in
            revealController.handleWindowClosed()
        }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.screensDidSleepNotification)) { _ in
            revealController.handleScreenLocked()
        }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.willSleepNotification)) { _ in
            revealController.handleScreenLocked()
        }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.sessionDidResignActiveNotification)) { _ in
            revealController.handleScreenLocked()
        }
        .onReceive(DistributedNotificationCenter.default().publisher(for: Notification.Name("com.apple.screenIsLocked"))) { _ in
            revealController.handleScreenLocked()
        }
    }

    private func refreshState() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleID) { state, error in
            DispatchQueue.main.async {
                if let state = state {
                    enabledText = state.isEnabled ? "Safari 扩展状态：已启用" : "Safari 扩展状态：未启用"
                } else {
                    enabledText = "无法读取扩展状态（\(error?.localizedDescription ?? "未知")）"
                }
            }
        }
    }
}

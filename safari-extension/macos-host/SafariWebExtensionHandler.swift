import SafariServices
import os.log

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private let store = KeychainStore()

    private func extractProfileId(from userInfo: [AnyHashable: Any]?) -> String? {
        if #available(macOS 14.0, *) {
            if let uuid = userInfo?[SFExtensionProfileKey] as? UUID {
                return uuid.uuidString
            }
        }
        return nil
    }

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let userInfo = request?.userInfo
        let message = userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]
        let op = message["op"] as? String ?? ""
        let key = message["key"] as? String ?? ""
        let profileId = extractProfileId(from: userInfo)

        var reply: [String: Any]
        switch op {
        case "getSecret":
            reply = key.hasPrefix("deepseek:")
                ? store.getSecret(account: key, profileId: profileId)
                : ["ok": false, "error": "INVALID_KEY_PREFIX"]
        case "setSecret":
            if key.hasPrefix("deepseek:"), let value = message["value"] {
                reply = store.setSecret(account: key, value: value, profileId: profileId)
            } else {
                reply = ["ok": false, "error": "INVALID_SECRET_INPUT"]
            }
        case "deleteSecret":
            reply = key.hasPrefix("deepseek:")
                ? store.deleteSecret(account: key, profileId: profileId)
                : ["ok": false, "error": "INVALID_KEY_PREFIX"]
        case "clearAll":
            let allProfiles = (message["allProfiles"] as? Bool) ?? false
            reply = store.clearAll(profileId: profileId, allProfiles: allProfiles)
        case "requestReveal":
            if key.hasPrefix("deepseek:"),
               let payload = message["value"] as? [String: Any],
               let expectedFp = payload["keyFingerprint"] as? String,
               let expectedVer = payload["keyVer"] as? String {
                reply = store.createRevealRequest(
                    account: key,
                    profileId: profileId,
                    expectedFingerprint: expectedFp,
                    expectedKeyVer: expectedVer
                )
            } else {
                reply = ["ok": false, "error": "INVALID_REVEAL_REQUEST"]
            }
        default:
            reply = ["ok": false, "error": "UNKNOWN_OP"]
        }
        reply["profileScoped"] = (profileId != nil)

        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: reply]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}

import Foundation
import RipeCheckFieldCollectorCore
import Security

/// Stores optional Private Owner Sync credentials in the iOS Keychain (never in source code,
/// Info.plist, or unencrypted UserDefaults). Disabled by default.
enum KeychainCredentialsStore {
    private static let service = "com.ripecheck.private-owner-sync"
    private static let enabledKey = "ripecheck.privateOwnerSync.enabled"
    private static let urlAccount = "supabase-url"
    private static let tokenAccount = "supabase-access-token"
    private static let apiKeyAccount = "supabase-api-key"

    static func loadConfig() -> PrivateOwnerSyncConfig {
        let enabled = UserDefaults.standard.bool(forKey: enabledKey)
        let urlString = readSecret(account: urlAccount)
        let token = readSecret(account: tokenAccount)
        let apiKey = readSecret(account: apiKeyAccount)
        return PrivateOwnerSyncConfig(
            isEnabled: enabled,
            supabaseURL: urlString.flatMap(URL.init(string:)),
            accessToken: token,
            apiKey: apiKey
        )
    }

    static func saveConfig(_ config: PrivateOwnerSyncConfig) {
        UserDefaults.standard.set(config.isEnabled, forKey: enabledKey)
        writeSecret(config.supabaseURL?.absoluteString, account: urlAccount)
        writeSecret(config.accessToken, account: tokenAccount)
        writeSecret(config.apiKey, account: apiKeyAccount)
    }

    static func clearAll() {
        UserDefaults.standard.set(false, forKey: enabledKey)
        deleteSecret(account: urlAccount)
        deleteSecret(account: tokenAccount)
        deleteSecret(account: apiKeyAccount)
    }

    private static func readSecret(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func writeSecret(_ value: String?, account: String) {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !trimmed.isEmpty else {
            deleteSecret(account: account)
            return
        }
        deleteSecret(account: account)
        let attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: Data(trimmed.utf8),
        ]
        SecItemAdd(attributes as CFDictionary, nil)
    }

    private static func deleteSecret(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

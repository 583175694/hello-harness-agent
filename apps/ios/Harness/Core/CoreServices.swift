import Foundation

import Security

enum SessionCredential {
    static func shouldExpire(status: Int, currentCookie: String?, requestCookie: String) -> Bool {
        status == 401 && currentCookie == requestCookie
    }

    static func valid(_ token: String?) -> String? {
        guard let token, !token.isEmpty, !token.contains(where: { $0.isWhitespace || $0 == ";" || $0 == "," }) else { return nil }
        return token
    }

    static func migrated(_ legacy: String?, store: (String) -> Bool, remove: () -> Void) -> String? {
        guard let value = valid(legacy), store(value) else { return nil }
        remove()
        return value
    }
}

#if CORE_PORT
import HarnessMobileCore

enum CoreServices {
    private static let sessionCookieKey = "harness.session"
    private(set) static var apiBaseUrl: String = ""

    private static let lock = NSLock()
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Bundle.main.bundleIdentifier ?? "Harness",
         kSecAttrAccount as String: sessionCookieKey]
    }

    static func cookieHeader() -> String? {
        lock.lock()
        defer { lock.unlock() }
        var lookup = query
        lookup[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &value)
        let token: String?
        if status == errSecSuccess, let data = value as? Data {
            token = SessionCredential.valid(String(data: data, encoding: .utf8))
            UserDefaults.standard.removeObject(forKey: sessionCookieKey)
        } else if status == errSecItemNotFound {
            token = SessionCredential.migrated(UserDefaults.standard.string(forKey: sessionCookieKey), store: writeToken) {
                UserDefaults.standard.removeObject(forKey: sessionCookieKey)
            }
        } else { return nil }
        return token.map { "harness_session=\($0)" }
    }

    private static func writeToken(_ token: String) -> Bool {
        let fields: [String: Any] = [
            kSecValueData as String: Data(token.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let result = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
        if result == errSecItemNotFound {
            return SecItemAdd(query.merging(fields) { _, new in new } as CFDictionary, nil) == errSecSuccess
        }
        return result == errSecSuccess
    }

    @discardableResult static func saveSessionCookie(_ token: String?) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if let token {
            guard SessionCredential.valid(token) != nil, writeToken(token) else { return false }
        } else {
            SecItemDelete(query as CFDictionary)
        }
        UserDefaults.standard.removeObject(forKey: sessionCookieKey)
        return true
    }

    static func makeEngineBridge(preferences: PreviewAppPreferences) -> HarnessEngineBridge {
        apiBaseUrl = preferences.apiBaseUrl
        return HarnessEngineBridge(
            apiBaseUrlProvider: { preferences.apiBaseUrl },
            sessionCookieHeaderProvider: { cookieHeader() }
        )
    }

    static func filePreviewURL(fileId: String, preferences: PreviewAppPreferences) -> String? {
        apiBaseUrl = preferences.apiBaseUrl
        let base = preferences.apiBaseUrl
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !base.isEmpty else { return nil }
        return "\(base)/api/agent/files/\(fileId)/preview"
    }
}

#endif

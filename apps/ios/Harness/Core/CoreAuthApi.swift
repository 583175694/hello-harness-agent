import Foundation

#if CORE_PORT

enum CoreAuthApi {
    struct VerifyResult {
        var displayName: String
        var phone: String
    }

    static func isEnabled(preferences: PreviewAppPreferences) -> Bool {
        CoreSettingsApi.isEnabled(preferences: preferences)
    }

    static func sendPhoneCode(preferences: PreviewAppPreferences, phone: String) async throws {
        let _: EmptyResponse = try await post(
            preferences,
            "/api/auth/phone/send-code",
            body: ["phone": phone.trimmingCharacters(in: .whitespacesAndNewlines)]
        )
    }

    static func verifyPhone(
        preferences: PreviewAppPreferences,
        phone: String,
        code: String,
    ) async throws -> VerifyResult {
        let base = try baseURL(preferences: preferences)
        guard let url = URL(string: "/api/auth/phone/verify", relativeTo: base) else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let cookie = CoreServices.cookieHeader() {
            request.setValue(cookie, forHTTPHeaderField: "Cookie")
        }
        let body = ["phone": phone.trimmingCharacters(in: .whitespacesAndNewlines), "code": code.trimmingCharacters(in: .whitespacesAndNewlines)]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        guard (200 ..< 300).contains(http.statusCode) else {
            let detail = String(data: data, encoding: .utf8) ?? "HTTP \(http.statusCode)"
            throw NSError(domain: "CoreAuthApi", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: detail])
        }
        let decoded = try JSONDecoder().decode(AuthLoginResponse.self, from: data)
        let user = decoded.user
        guard !user.id.isEmpty, user.status == "active", let token = extractSessionToken(from: http),
              CoreServices.saveSessionCookie(token) else { throw URLError(.userAuthenticationRequired) }
        let display = user.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        let phoneValue = user.phone?.trimmingCharacters(in: .whitespacesAndNewlines) ?? phone
        return VerifyResult(
            displayName: display.isEmpty ? phoneValue : display,
            phone: phoneValue
        )
    }

    @MainActor static func restore(preferences: PreviewAppPreferences) async -> Bool {
        guard let cookie = CoreServices.cookieHeader() else {
            preferences.updateAuthProfile(nil)
            return false
        }
        do {
            let base = try baseURL(preferences: preferences)
            guard let url = URL(string: "/api/auth/me", relativeTo: base) else { return false }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
            request.httpShouldHandleCookies = false
            request.setValue(cookie, forHTTPHeaderField: "Cookie")
            let (data, response) = try await URLSession.shared.data(for: request)
            guard cookie == CoreServices.cookieHeader(), let http = response as? HTTPURLResponse else { return false }
            if SessionCredential.shouldExpire(status: http.statusCode, currentCookie: CoreServices.cookieHeader(), requestCookie: cookie) {
                CoreServices.saveSessionCookie(nil)
                preferences.updateAuthProfile(nil)
                return false
            }
            guard http.statusCode == 200 else { return false }
            let user = try JSONDecoder().decode(AuthLoginResponse.self, from: data).user
            guard !user.id.isEmpty, user.status == "active" else {
                CoreServices.saveSessionCookie(nil)
                preferences.updateAuthProfile(nil)
                return false
            }
            preferences.updateAuthProfile(PreviewAuthProfile(displayName: user.displayName, phone: user.phone ?? ""))
            return true
        } catch { return false }
    }

    static func logout(preferences: PreviewAppPreferences) async {
        let cookie = CoreServices.cookieHeader()
        CoreServices.saveSessionCookie(nil)
        guard let cookie, let base = try? baseURL(preferences: preferences),
              let url = URL(string: "/api/auth/logout", relativeTo: base) else { return }
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        request.httpMethod = "POST"
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        _ = try? await URLSession.shared.data(for: request)
    }

    private static func extractSessionToken(from response: HTTPURLResponse) -> String? {
        let headerFields = response.allHeaderFields
        var cookieLines: [String] = []
        for (key, value) in headerFields {
            guard let keyString = key as? String, keyString.lowercased() == "set-cookie" else { continue }
            if let line = value as? String {
                cookieLines.append(line)
            }
        }
        let pattern = /(?:^|[,;]\s*)harness_session=([^;,\s]+)/
        for line in cookieLines {
            if let match = line.firstMatch(of: pattern) {
                return String(match.1)
            }
        }
        return nil
    }

    private static func baseURL(preferences: PreviewAppPreferences) throws -> URL {
        let raw = preferences.apiBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: raw) else { throw URLError(.badURL) }
        return url
    }

    private static func post<T: Decodable>(
        _ preferences: PreviewAppPreferences,
        _ path: String,
        body: [String: String],
    ) async throws -> T {
        let base = try baseURL(preferences: preferences)
        guard let url = URL(string: path, relativeTo: base) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let cookie = CoreServices.cookieHeader() {
            request.setValue(cookie, forHTTPHeaderField: "Cookie")
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200 ..< 300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        if data.isEmpty {
            return try JSONDecoder().decode(T.self, from: Data("{}".utf8))
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private struct EmptyResponse: Decodable {}

    private struct AuthLoginResponse: Decodable {
        var user: AuthUserResponse
    }

    private struct AuthUserResponse: Decodable {
        var id: String
        var status: String
        var displayName: String
        var phone: String?
    }
}

#endif

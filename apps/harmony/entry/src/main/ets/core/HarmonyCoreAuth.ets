import { http } from '@kit.NetworkKit';
import { PreviewAuthProfile } from '../preview/PreviewAuth';
import { PreviewLocalPreferences } from '../preview/PreviewLocalPreferences';
import { HarnessAgentHttp } from './HarnessAgentHttp';
import { resetSharedHarmonySession } from './CoreAgentSessionPort';

export class HarmonyCoreAuth {
  private static attempt: number = 0;

  static cancelVerification(): void {
    HarmonyCoreAuth.attempt++;
  }

  static logout(): Promise<boolean> {
    HarmonyCoreAuth.cancelVerification();
    // postJson captures the old Cookie synchronously, before local sign-out.
    const revoke = HarnessAgentHttp.cookieHeader() ?
      HarnessAgentHttp.postJson<Object>('/api/auth/logout').then(() => true).catch(() => false) :
      Promise.resolve(true);
    PreviewLocalPreferences.updateAuth(null);
    resetSharedHarmonySession();
    return revoke;
  }

  static async sendPhoneCode(phone: string): Promise<void> {
    await HarnessAgentHttp.postJson('/api/auth/phone/send-code', { phone: phone.trim() });
  }

  static async verifyPhone(phone: string, code: string): Promise<PreviewAuthProfile> {
    const attempt = ++HarmonyCoreAuth.attempt;
    const base = HarnessAgentHttp.baseUrl();
    const client = http.createHttp();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const body = JSON.stringify({ phone: phone.trim(), code: code.trim() });
    return new Promise((resolve, reject) => {
      client.request(`${base}/api/auth/phone/verify`, {
        method: http.RequestMethod.POST,
        header: headers,
        extraData: body,
        connectTimeout: 15000,
        readTimeout: 30000,
        expectDataType: http.HttpDataType.STRING,
      }, (err, data) => {
        client.destroy();
        if (err) {
          reject(err);
          return;
        }
        const codeNum = data?.responseCode ?? 0;
        if (codeNum < 200 || codeNum >= 300) {
          reject(new Error(`HTTP ${codeNum}`));
          return;
        }
        if (attempt !== HarmonyCoreAuth.attempt) {
          reject(new Error('登录已取消'));
          return;
        }
        try {
          const headers = data.header as Record<string, string>;
          const cookie = headers?.['Set-Cookie'] ?? headers?.['set-cookie'] ?? data.cookies ?? '';
          const token = HarmonyCoreAuth.parseSessionToken(cookie);
          const parsed = JSON.parse(data.result as string) as Record<string, Object>;
          const user = parsed['user'] as Record<string, string>;
          if (!token || !user?.['id'] || user['status'] !== 'active') {
            reject(new Error('登录凭据或用户信息无效'));
            return;
          }
          const profile: PreviewAuthProfile = {
            displayName: user['displayName'] || phone,
            phone: user['phone'] ?? phone,
          };
          PreviewLocalPreferences.updateAuth(profile, token, user['id']);
          resetSharedHarmonySession();
          resolve(profile);
        } catch (_error) {
          reject(new Error('登录响应格式无效'));
        }
      });
    });
  }

  private static parseSessionToken(setCookie: string): string {
    const match = `${setCookie}`.match(/(?:^|[,;]\s*)harness_session=([^;,\s]+)/);
    return match ? match[1] : '';
  }
}

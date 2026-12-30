import { PreviewAuthProfile, PreviewComposerBlockKind } from './PreviewAuth';

export interface PreviewMcpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface PreviewMemoryEntry {
  id: string;
  text: string;
}

/** 进程内偏好。会话凭据不写入普通偏好存储。 */
export class PreviewLocalPreferences {
  private static mcp: PreviewMcpServer[] = [
    { id: 'local-files', name: '本地文件（Preview）', url: 'stdio://preview-files', enabled: true },
    { id: 'local-search', name: '检索（Preview）', url: 'https://example.com/mcp', enabled: false },
  ];
  private static memory: PreviewMemoryEntry[] = [
    { id: 'mem-1', text: '用户偏好：简洁回答' },
    { id: 'mem-2', text: '常用项目：hello-harness-agent' },
  ];
  static readonly API_BASE_URL: string = 'https://pipishrimp.cn';
  static get apiUrl(): string {
    return PreviewLocalPreferences.API_BASE_URL;
  }

  static set apiUrl(_value: string) {
    // 固定线上地址，忽略写入。
  }
  static sessionToken: string = '';
  static authGeneration: number = 0;
  static themeDark: boolean = false;
  static reduceMotion: boolean = false;
  static contentFontSize: number = 15;
  static memoryAllowWrite: boolean = true;
  static authProfile: PreviewAuthProfile | null = null;
  static composerBlockDemo: PreviewComposerBlockKind = PreviewComposerBlockKind.NONE;

  static get isLoggedIn(): boolean {
    return PreviewLocalPreferences.authProfile !== null &&
      PreviewLocalPreferences.sessionToken.trim().length > 0;
  }

  static resolveComposerBlock(): PreviewComposerBlockKind {
    if (PreviewLocalPreferences.apiUrl.trim().length > 0 && !PreviewLocalPreferences.isLoggedIn) {
      return PreviewComposerBlockKind.LOGIN_REQUIRED;
    }
    return PreviewComposerBlockKind.NONE;
  }

  private static owner: string = '';
  private static expiredOwner: string = '';
  private static expiredDraft: string = '';

  static expire(): void {
    const owner = PreviewLocalPreferences.owner;
    PreviewLocalPreferences.updateAuth(null);
    PreviewLocalPreferences.expiredOwner = owner;
  }

  static saveExpiredDraft(text: string): void {
    if (PreviewLocalPreferences.expiredOwner && !PreviewLocalPreferences.isLoggedIn) {
      PreviewLocalPreferences.expiredDraft = text;
    }
  }

  static takeRestoredDraft(): string {
    if (!PreviewLocalPreferences.isLoggedIn) return '';
    const text = PreviewLocalPreferences.expiredOwner === PreviewLocalPreferences.owner ?
      PreviewLocalPreferences.expiredDraft : '';
    PreviewLocalPreferences.expiredDraft = '';
    PreviewLocalPreferences.expiredOwner = '';
    return text;
  }

  static updateAuth(profile: PreviewAuthProfile | null, token: string = '', owner: string = ''): void {
    if (!profile || owner !== PreviewLocalPreferences.expiredOwner) {
      PreviewLocalPreferences.expiredOwner = '';
      PreviewLocalPreferences.expiredDraft = '';
    }
    PreviewLocalPreferences.owner = owner;
    PreviewLocalPreferences.authGeneration++;
    PreviewLocalPreferences.sessionToken = profile === null ? '' : token;
    PreviewLocalPreferences.authProfile = profile;
  }

  static listMcp(): PreviewMcpServer[] {
    return PreviewLocalPreferences.mcp;
  }

  static upsertMcp(server: PreviewMcpServer): void {
    const idx = PreviewLocalPreferences.mcp.findIndex((s) => s.id === server.id);
    if (idx >= 0) {
      PreviewLocalPreferences.mcp[idx] = server;
    } else {
      PreviewLocalPreferences.mcp.push(server);
    }
  }

  static deleteMcp(id: string): void {
    PreviewLocalPreferences.mcp = PreviewLocalPreferences.mcp.filter((s) => s.id !== id);
  }

  static listMemory(): PreviewMemoryEntry[] {
    return PreviewLocalPreferences.memory;
  }

  static addMemory(text: string): void {
    PreviewLocalPreferences.memory.unshift({
      id: `mem-${Date.now()}`,
      text: text.trim(),
    });
  }

  static deleteMemory(id: string): void {
    PreviewLocalPreferences.memory = PreviewLocalPreferences.memory.filter((m) => m.id !== id);
  }
}

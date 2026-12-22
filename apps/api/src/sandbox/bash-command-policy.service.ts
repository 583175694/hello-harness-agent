import { Injectable } from '@nestjs/common';
import type { BashInput } from '@harness/agent-protocol';

export type BashPolicyClass = 'blocked' | 'network' | 'install';

const BLOCKED_TUNNEL_PATTERNS: RegExp[] = [
  /\bssh\b/i,
  /\bscp\b/i,
  /\brsync\b/i,
  /\bnc\b|\bnetcat\b/i,
];

const BLOCKED_METADATA_OR_BRIDGE_PATTERN =
  /(?:169\.254\.169\.254|host\.docker\.internal)/i;

const PRIVATE_OR_LOOPBACK_URL_PATTERN =
  /https?:\/\/(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?::\d+)?(?:[/?#\s'"]|$)/i;

const PRIVATE_OR_LOOPBACK_HOST_TOKEN_PATTERN =
  /(?:^|[\s/@:])(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|::1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?:[:/\s'"]|$)/i;

const NETWORK_PATTERNS: RegExp[] = [
  /\bcurl\b/i,
  /\bwget\b/i,
  /\bgit\s+clone\b/i,
];

const INSTALL_PATTERNS: RegExp[] = [
  /\bpip3?\s+install\b/i,
  /\buv\s+pip\s+install\b/i,
  /\bpoetry\s+add\b/i,
  /\bnpm\s+install\b/i,
  /\bnpm\s+i\b/i,
  /\byarn\s+add\b/i,
  /\bpnpm\s+add\b/i,
  /\bapt(-get)?\s+install\b/i,
  /\bapk\s+add\b/i,
  /\bdnf\s+install\b/i,
  /\byum\s+install\b/i,
  /\bbrew\s+install\b/i,
];

const NPM_WORKSPACE = /^\s*npm\s+(run|test|ci)\b/i;

@Injectable()
export class BashCommandPolicyService {
  classify(input: Pick<BashInput, 'command'>): BashPolicyClass | null {
    const command = input.command.trim();
    if (this.blockReason({ command }) !== null) return 'blocked';
    if (/\bagent-browser\b/i.test(command) && /https?:\/\//i.test(command)) return 'network';
    if (NPM_WORKSPACE.test(command)) return null;
    if (/\bpip3?\s+install\b/i.test(command) && /\s-i\s+\S+/i.test(command)) return 'install';
    if (/\bnpm\s+install\b/i.test(command) && /\s--registry\s+\S+/i.test(command)) return 'install';
    if (INSTALL_PATTERNS.some((pattern) => pattern.test(command))) return 'install';
    if (NETWORK_PATTERNS.some((pattern) => pattern.test(command))) return 'network';
    return null;
  }

  blockReason(input: Pick<BashInput, 'command'>): string | null {
    const command = input.command.trim();
    if (BLOCKED_TUNNEL_PATTERNS.some((pattern) => pattern.test(command))) {
      return '沙箱禁止执行 ssh/scp/rsync/nc 等远程登录与穿透命令。';
    }
    if (BLOCKED_METADATA_OR_BRIDGE_PATTERN.test(command)) {
      return '沙箱禁止访问宿主机桥接地址或云元数据服务（169.254.169.254 / host.docker.internal）。';
    }
    if (PRIVATE_OR_LOOPBACK_URL_PATTERN.test(command)) {
      return '沙箱禁止访问回环地址或内网网段（localhost / 127.0.0.1 / 私网 IP）。';
    }
    const isNetworkCommand =
      NETWORK_PATTERNS.some((pattern) => pattern.test(command)) || /\bagent-browser\b/i.test(command);
    if (isNetworkCommand && PRIVATE_OR_LOOPBACK_HOST_TOKEN_PATTERN.test(command)) {
      return '沙箱禁止通过网络工具探测回环地址或内网网段。';
    }
    return null;
  }

  policyLabel(policy: BashPolicyClass): string {
    if (policy === 'blocked') return '安全拦截';
    return policy === 'network' ? '网络访问' : '安装依赖';
  }
}

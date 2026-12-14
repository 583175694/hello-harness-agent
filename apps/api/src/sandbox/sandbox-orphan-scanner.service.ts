import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { SandboxInstanceRepository } from './sandbox-instance.repository';
import { SANDBOX_PROVIDER } from './sandbox.types';
import type { SandboxProvider } from './sandbox.types';
import { readSandboxRuntimeConfig, isSandboxConfigured } from './sandbox-config';
import { SANDBOX_MANAGER_SERVICE } from './sandbox-job.tokens';
import type { SandboxManagerService } from './sandbox-manager.service';

@Injectable()
export class SandboxOrphanScannerService implements OnModuleInit {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Optional() @Inject(SANDBOX_PROVIDER) private readonly provider?: SandboxProvider,
    @Optional() private readonly instances?: SandboxInstanceRepository,
    @Optional() @Inject(Logger) private readonly logger?: Logger,
    @Optional() @Inject(SANDBOX_MANAGER_SERVICE) private readonly manager?: SandboxManagerService,
  ) {}

  onModuleInit(): void {
    void this.scan();
    this.timer = setInterval(() => void this.scan(), 5 * 60_000);
    this.timer.unref?.();
  }

  async scan(): Promise<void> {
    if (!this.instances?.enabled() || !this.provider?.connect) return;
    const config = readSandboxRuntimeConfig();
    if (!isSandboxConfigured(config)) return;
    const rows = await this.instances.listActive();
    for (const row of rows) {
      try {
        await this.provider.connect!({ providerSandboxId: row.providerSandboxId });
      } catch {
        await this.manager?.invalidate(row.sessionId);
        await this.instances.markStale(row.sessionId);
        await this.instances.deleteBySessionId(row.sessionId);
        this.logger?.log(
          `Sandbox orphan 回收（Provider 不可达）| session=${row.sessionId}`,
          SandboxOrphanScannerService.name,
        );
      }
    }
  }
}

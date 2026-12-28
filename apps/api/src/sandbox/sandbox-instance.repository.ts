import { Injectable, Optional, Inject } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

export type SandboxInstanceRecord = {
  mountId?:string|null;
  sessionId: string;
  providerSandboxId: string;
  status: 'active' | 'stale' | 'destroying';
  lastActiveAt: Date;
  expiresAt: Date;
  hardExpiresAt: Date;
};

@Injectable()
export class SandboxInstanceRepository {
  constructor(@Optional() @Inject(PrismaService) private readonly prisma?: PrismaService) {}

  enabled(): boolean {
    return Boolean(this.prisma);
  }

  async guard(sessionId:string){
    if(!this.prisma)return;
    const s=await this.prisma.session.findUnique({where:{id:sessionId},select:{moveId:true,removingAt:true,project:{select:{deletingAt:true}},sandboxInstance:true}});
    if(!s||s.moveId||s.removingAt||s.project?.deletingAt||s.sandboxInstance?.status==='destroying')throw new Error('工作区正在清理，暂不可用。');
    return s.sandboxInstance;
  }
  async forget(sessionId:string,providerSandboxId:string){
    await this.prisma?.sandboxInstance.deleteMany({where:{sessionId,providerSandboxId}});
  }
  async findBySessionId(sessionId: string): Promise<SandboxInstanceRecord | undefined> {
    if (!this.prisma) return undefined;
    const row = await this.prisma.sandboxInstance.findUnique({
      where: { sessionId },
    });
    if (!row) return undefined;
    return row;
  }

  async upsertActive(input: {
    mountId?:string;
    sessionId: string;
    providerSandboxId: string;
    lastActiveAt: Date;
    expiresAt: Date;
    hardExpiresAt: Date;
  }): Promise<void> {
    if (!this.prisma) return;
    // 并发创建时保留先占者，失败方的环境由 manager 销毁。
    await this.prisma.sandboxInstance.create({data:{...input,status:'active'}});
  }

  async touchActivity(input: {
    sessionId: string;
    lastActiveAt: Date;
    expiresAt: Date;
  }): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.sandboxInstance.updateMany({
      where: { sessionId: input.sessionId, status: 'active' },
      data: {
        lastActiveAt: input.lastActiveAt,
        expiresAt: input.expiresAt,
      },
    });
  }

  async markStale(sessionId: string): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.sandboxInstance.updateMany({
      where: { sessionId },
      data: { status: 'stale' },
    });
  }

  async deleteBySessionId(sessionId: string,providerSandboxId?:string): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.sandboxInstance.deleteMany({ where: { sessionId,providerSandboxId } });
  }

  async listActive(): Promise<SandboxInstanceRecord[]> {
    if (!this.prisma) return [];
    const rows = await this.prisma.sandboxInstance.findMany({
      where: { status: 'active' },
    });
    return rows;
  }
}

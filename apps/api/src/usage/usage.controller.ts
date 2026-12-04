import { BadRequestException, Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import type { RequestUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { UsageService } from './usage.service';

@Controller('api')
export class UsageController {
  constructor(@Inject(UsageService) private readonly usage: UsageService) {}

  @Get('usage/me')
  getMyUsage(
    @CurrentUser() user: RequestUser,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
  ) {
    const window = this.parseWindow(fromRaw, toRaw);
    return this.usage.getUserSummary(user.id, window);
  }

  @Get('admin/usage/summary')
  @UseGuards(AdminGuard)
  getAdminSummary(
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const window = this.parseWindow(fromRaw, toRaw);
    const limit = this.parseLimit(limitRaw);
    return this.usage.getAdminSummary({ ...window, ...(limit !== undefined ? { limit } : {}) });
  }

  @Get('admin/usage/users/:userId')
  @UseGuards(AdminGuard)
  getAdminUserUsage(
    @Param('userId') userId: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
  ) {
    const window = this.parseWindow(fromRaw, toRaw);
    return this.usage.getUserSummary(userId, window);
  }

  private parseWindow(fromRaw?: string, toRaw?: string): { from?: Date; to?: Date } {
    const from = this.parseDate(fromRaw, 'from');
    const to = this.parseDate(toRaw, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('Invalid date range: "from" must be <= "to"');
    }
    return {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    };
  }

  private parseDate(raw: string | undefined, field: string): Date | undefined {
    if (raw === undefined || raw.trim() === '') return undefined;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid "${field}" date query parameter`);
    }
    return parsed;
  }

  private parseLimit(raw: string | undefined): number | undefined {
    if (raw === undefined || raw.trim() === '') return undefined;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException('Invalid "limit" query parameter');
    }
    return parsed;
  }
}

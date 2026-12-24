import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async health() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      // база недоступна — стенд считается нерабочим, а не «упавшим запросом»
      throw new ServiceUnavailableException({ status: 'db-unavailable' });
    }
    return { status: 'ok' };
  }
}

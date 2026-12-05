import { Global, Module } from '@nestjs/common';
import { DatabaseTimezoneCheck } from './database-timezone.check';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService, DatabaseTimezoneCheck],
  exports: [PrismaService],
})
export class PrismaModule {}

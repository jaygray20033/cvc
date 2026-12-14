import type { PrismaService } from '../../prisma/prisma.service';
import type { RedisService } from '../../redis/redis.service';

export async function reserveMailQuotaForIntegration(prisma: PrismaService, redis: RedisService) {
  const quotas = { 'mail.dailyLimit': 1_000_000, 'mail.perMinuteLimit': 10_000 };
  const originals = new Map<string, number | null>();

  async function restore() {
    for (const [key, value] of originals) {
      if (value === null) await prisma.systemSetting.deleteMany({ where: { key } });
      else await prisma.systemSetting.update({ where: { key }, data: { value } });
      await redis.del(`setting:${key}`);
    }
  }

  try {
    for (const [key, value] of Object.entries(quotas)) {
      const previous = await prisma.systemSetting.findUnique({ where: { key } });
      originals.set(key, previous ? Number(previous.value) : null);
      await prisma.systemSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
      await redis.del(`setting:${key}`);
    }
  } catch (error) {
    await restore();
    throw error;
  }
  return restore;
}

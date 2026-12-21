import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

// Shared Redis client (counters for auth rate limiting/lockout now, BullMQ later).
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(config: ConfigService) {
    this.client = new Redis(config.get<string>('redis.url', 'redis://localhost:6379'), {
      lazyConnect: false,
      maxRetriesPerRequest: 2,
    });
  }

  // Atomic counter with a sliding window: sets TTL on first increment only.
  async incrementWithTtl(key: string, windowSeconds: number): Promise<number> {
    const count = await this.client.incr(key);
    if (count === 1) {
      await this.client.expire(key, windowSeconds);
    }
    return count;
  }

  // Record both counters atomically. The IP window tracks only the most recent
  // failure per identifier. Successful coworkers must not clear this history.
  async recordLoginFailure(input: {
    accountKey: string;
    ipKey: string | null;
    accountHash: string;
    windowSec: number;
    accountLimit: number;
    distinctLimit: number;
  }): Promise<void> {
    const keys = [input.accountKey];
    if (input.ipKey) keys.push(input.ipKey, input.ipKey + ':distinct');
    await this.client.eval(
      `local window = tonumber(ARGV[1])
       local count = redis.call('INCR', KEYS[1])
       if count == 1 or count == tonumber(ARGV[2]) then
         redis.call('EXPIRE', KEYS[1], window)
       end
       if #KEYS == 1 then return count end
       local limit = tonumber(ARGV[3])
       if tonumber(redis.call('GET', KEYS[2]) or '0') >= limit then return count end
       local clock = redis.call('TIME')
       local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
       redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now - window * 1000)
       redis.call('ZADD', KEYS[3], now, ARGV[4])
       redis.call('EXPIRE', KEYS[3], window)
       if redis.call('ZCARD', KEYS[3]) >= limit then
         redis.call('SET', KEYS[2], limit, 'EX', window)
       end
       return count`,
      keys.length,
      ...keys,
      input.windowSec,
      input.accountLimit,
      input.distinctLimit,
      input.accountHash,
    );
  }

  async reserveQuota(key: string, units: number, limit: number, ttlSeconds: number) {
    const result = await this.client.eval(
      `local used = tonumber(redis.call('GET', KEYS[1]) or '0')
       if used + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return 0 end
       redis.call('INCRBY', KEYS[1], ARGV[1])
       redis.call('EXPIRE', KEYS[1], ARGV[3])
       return 1`,
      1,
      key,
      units,
      limit,
      ttlSeconds,
    );
    return result === 1;
  }

  async count(key: string): Promise<number> {
    return this.client.get(key).then((value) => (value === null ? 0 : Number(value)));
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  async reset(key: string): Promise<void> {
    await this.client.del(key);
  }

  // Generic access for locks and realtime room membership (P2.19/P2.20).
  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async setWithTtl(key: string, value: string, ttlMs: number): Promise<void> {
    await this.client.set(key, value, 'PX', ttlMs);
  }

  // SET key value NX PX ttl — the atomic lock primitive (P2.19).
  async setNx(key: string, value: string, ttlMs: number): Promise<boolean> {
    const res = await this.client.set(key, value, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async sadd(key: string, member: string): Promise<void> {
    await this.client.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<void> {
    await this.client.srem(key, member);
  }

  async isMember(key: string, member: string): Promise<boolean> {
    const res = await this.client.sismember(key, member);
    return res === 1;
  }

  // Deletes every key matching a glob pattern (used in tests to clear counters).
  async deleteByPattern(pattern: string): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = next;
      if (keys.length > 0) await this.client.del(...keys);
    } while (cursor !== '0');
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}

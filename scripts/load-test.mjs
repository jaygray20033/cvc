#!/usr/bin/env node
/* global WebSocket */

/**
 * Phase 8 (T8) — Self-contained Load & Performance Benchmark Runner for CVC
 *
 * Exercises all 6 mandatory T8 scenarios against the live Docker stack:
 *   1. Public Catalog, Accent-Insensitive Search & Supplier Storefronts (Redis cache + throttler)
 *   2. Concurrent Argon2id Authentication Logins (CPU saturation & session creation)
 *   3. Group-Buy Campaign Flash-Sale Spike (capacity=20 vs 40 concurrent KYC tokens, 0 oversell)
 *   4. Deal Room Realtime Chat (Socket.IO /ws rooms + HTTP message fan-out, 0 dropped messages)
 *   5. Concurrent P2P Payment Proof Submission & Racing Finance Approvals (0 duplicate ledger rows)
 *   6. Background Queue / Conservation / Bank Statement Reconciliation Sweep under active load
 *
 * Usage:
 *   node scripts/load-test.mjs [--profile standard|smoke] [--base-url http://localhost:3000] [--json-out path]
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

// ---------------------------------------------------------------------------
// Configuration & CLI parsing
// ---------------------------------------------------------------------------

const EMAIL_PREFIX = 'loadtest-t8-';
const CAMPAIGN_PREFIX = '[LOADTEST-T8]';
const ORDER_PREFIX = 'CVC-ORD-T8';
const STATEMENT_PREFIX = 'loadtest-t8-stmt-';
const DEFAULT_BASE_URL = process.env.API_URL || 'http://localhost:3000';
const DEFAULT_API_CONTAINER = process.env.CVC_API_CONTAINER || 'cvc-dev-api-1';
const DEFAULT_REDIS_CONTAINER = process.env.CVC_REDIS_CONTAINER || 'cvc-dev-redis-1';
const JWT_SECRET_FALLBACK =
  process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me-please-32';
const PASSWORD_PLAIN = 'LoadTest@T8#2026';

function parseArgs(argv) {
  const opts = {
    profile: 'standard',
    baseUrl: DEFAULT_BASE_URL,
    jsonOut: null,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--profile' && argv[i + 1]) {
      opts.profile = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--profile=')) {
      opts.profile = arg.slice('--profile='.length);
    } else if (arg === '--base-url' && argv[i + 1]) {
      opts.baseUrl = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base-url=')) {
      opts.baseUrl = arg.slice('--base-url='.length);
    } else if (arg === '--json-out' && argv[i + 1]) {
      opts.jsonOut = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--json-out=')) {
      opts.jsonOut = arg.slice('--json-out='.length);
    }
  }
  if (opts.profile !== 'smoke' && opts.profile !== 'standard') {
    throw new Error(`Invalid --profile "${opts.profile}". Expected "smoke" or "standard".`);
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, '');
  return opts;
}

function getProfileConfig(profile) {
  if (profile === 'smoke') {
    return {
      catalogConcurrency: 20,
      catalogWaves: 3,
      catalogPerRoutePerWave: 20, // 3 routes * 20 * 3 waves = 180 reqs
      loginAccounts: 10,
      loginConcurrency: 10,
      loginWaves: 2, // 20 logins
      flashSaleCapacity: 20,
      flashSaleContenders: 40,
      dealRoomCount: 3,
      socketsPerRoom: 4, // 12 concurrent WS connections
      messagesPerSender: 5, // 3 rooms * 2 senders * 5 = 30 HTTP + 120 WS deliveries
      paymentCount: 8,
      conservationConcurrency: 4,
      reportExportCount: 4,
      bgReaderConcurrency: 6,
    };
  }
  return {
    catalogConcurrency: 50,
    catalogWaves: 8,
    catalogPerRoutePerWave: 25, // 3 routes * 25 * 8 waves = 600 reqs
    loginAccounts: 20,
    loginConcurrency: 12,
    loginWaves: 5, // 60 Argon2id logins
    flashSaleCapacity: 20,
    flashSaleContenders: 40,
    dealRoomCount: 5,
    socketsPerRoom: 4, // 20 concurrent WS connections
    messagesPerSender: 10, // 5 rooms * 2 senders * 10 = 100 HTTP + 400 WS deliveries
    paymentCount: 16,
    conservationConcurrency: 10,
    reportExportCount: 8,
    bgReaderConcurrency: 10,
  };
}

function logLine(msg = '') {
  process.stdout.write(`${msg}\n`);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

// ---------------------------------------------------------------------------
// Minimal RFC 7519 HS256 JWT signer (for pre-seeded fixture sessions)
// ---------------------------------------------------------------------------

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signAccessJwt(payload, secret) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = { ...payload, iat: nowSec, exp: nowSec + 3600 };
  const unsigned = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(body))}`;
  const sig = createHmac('sha256', secret).update(unsigned).digest();
  return `${unsigned}.${base64UrlEncode(sig)}`;
}

// ---------------------------------------------------------------------------
// High-resolution HTTP Keep-Alive client & percentile calculator
// ---------------------------------------------------------------------------

const httpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 256,
  maxFreeSockets: 64,
  timeout: 30_000,
});

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 256,
  maxFreeSockets: 64,
  timeout: 30_000,
});

function httpRequest(baseUrl, path, options = {}) {
  const url = new URL(path, `${baseUrl}/`);
  const isHttps = url.protocol === 'https:';
  const method = options.method || 'GET';
  const payloadStr =
    options.body !== undefined
      ? typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
      : null;

  const headers = {
    Accept: 'application/json',
    ...(payloadStr !== null
      ? {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payloadStr),
        }
      : {}),
    ...(options.headers || {}),
  };

  const started = performance.now();
  return new Promise((resolvePromise) => {
    const req = (isHttps ? https : http).request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout: options.timeoutMs || 25_000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const durationMs = performance.now() - started;
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (raw && (res.headers['content-type'] || '').includes('application/json')) {
            try {
              json = JSON.parse(raw);
            } catch {
              json = null;
            }
          }
          resolvePromise({
            status: res.statusCode || 0,
            headers: res.headers,
            raw,
            json,
            durationMs,
            error: null,
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('REQUEST_TIMEOUT'));
    });

    req.on('error', (err) => {
      const durationMs = performance.now() - started;
      resolvePromise({
        status: 0,
        headers: {},
        raw: '',
        json: null,
        durationMs,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    if (payloadStr !== null) {
      req.write(payloadStr);
    }
    req.end();
  });
}

function summarizeLatencies(samplesMs, wallClockMs = null) {
  if (samplesMs.length === 0) {
    return {
      count: 0,
      minMs: 0,
      meanMs: 0,
      p50Ms: 0,
      p90Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      rps: 0,
    };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pick = (p) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const rps =
    wallClockMs && wallClockMs > 0 ? Number(((sorted.length * 1000) / wallClockMs).toFixed(2)) : 0;
  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
    p50Ms: pick(50),
    p90Ms: pick(90),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    rps,
  };
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// Engine.IO v4 + Socket.IO v4 Native WebSocket Client (zero external deps)
// ---------------------------------------------------------------------------

class LightSocketIoClient {
  constructor(baseUrl, token) {
    this.wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws/?EIO=4&transport=websocket`;
    this.token = token;
    this.ws = null;
    this.ackCounter = 1;
    this.pendingAcks = new Map();
    this.eventHandlers = new Map();
    this.connected = false;
  }

  on(event, handler) {
    const list = this.eventHandlers.get(event) || [];
    list.push(handler);
    this.eventHandlers.set(event, list);
  }

  connect(timeoutMs = 10_000) {
    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          rejectPromise(new Error('WS_CONNECT_TIMEOUT'));
        }
      }, timeoutMs);

      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      ws.addEventListener('message', (evt) => {
        const data = typeof evt.data === 'string' ? evt.data : String(evt.data);
        if (!data) return;
        const eioType = data[0];

        // 0 = Engine.IO OPEN -> send Socket.IO CONNECT (40{token})
        if (eioType === '0') {
          ws.send(`40${JSON.stringify({ token: this.token })}`);
          return;
        }
        // 2 = Engine.IO PING -> reply 3 = PONG
        if (eioType === '2') {
          ws.send('3');
          return;
        }
        // 4 = Engine.IO MESSAGE (Socket.IO packet)
        if (eioType === '4') {
          const sioType = data[1];
          // 40 = Socket.IO CONNECT ACK
          if (sioType === '0') {
            this.connected = true;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolvePromise(true);
            }
            return;
          }
          // 44 = Socket.IO CONNECT_ERROR
          if (sioType === '4') {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              rejectPromise(new Error(`SIO_CONNECT_ERROR:${data.slice(2)}`));
            }
            return;
          }
          // 42 = Socket.IO EVENT (42["event", payload] or 42<id>[...])
          if (sioType === '2') {
            const bracketIdx = data.indexOf('[');
            if (bracketIdx > 1) {
              try {
                const parsed = JSON.parse(data.slice(bracketIdx));
                if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
                  const handlers = this.eventHandlers.get(parsed[0]) || [];
                  const recvAt = performance.now();
                  for (const h of handlers) h(parsed[1], recvAt);
                }
              } catch {
                // ignore malformed frame
              }
            }
            return;
          }
          // 43 = Socket.IO ACK (43<ackId>[payload])
          if (sioType === '3') {
            const bracketIdx = data.indexOf('[');
            if (bracketIdx > 2) {
              const ackId = Number(data.slice(2, bracketIdx));
              const waiter = this.pendingAcks.get(ackId);
              if (waiter) {
                this.pendingAcks.delete(ackId);
                clearTimeout(waiter.timer);
                try {
                  const parsed = JSON.parse(data.slice(bracketIdx));
                  waiter.resolve(Array.isArray(parsed) ? parsed[0] : parsed);
                } catch (err) {
                  waiter.reject(err);
                }
              }
            }
          }
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectPromise(new Error('WS_SOCKET_ERROR'));
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectPromise(new Error('WS_CLOSED_EARLY'));
        }
      });
    });
  }

  emitWithAck(event, payload, timeoutMs = 8_000) {
    return new Promise((resolvePromise, rejectPromise) => {
      if (!this.ws || !this.connected) {
        rejectPromise(new Error('WS_NOT_CONNECTED'));
        return;
      }
      const id = this.ackCounter;
      this.ackCounter += 1;
      const timer = setTimeout(() => {
        this.pendingAcks.delete(id);
        rejectPromise(new Error(`WS_ACK_TIMEOUT:${event}`));
      }, timeoutMs);
      this.pendingAcks.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
      this.ws.send(`42${id}${JSON.stringify([event, payload])}`);
    });
  }

  close() {
    for (const [, waiter] of this.pendingAcks) {
      clearTimeout(waiter.timer);
    }
    this.pendingAcks.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
  }
}

// ---------------------------------------------------------------------------
// Bridge to Container Prisma / Redis & Docker Telemetry
// ---------------------------------------------------------------------------

const IN_CONTAINER = existsSync('/work/apps/api/node_modules/@prisma/client/index.js');

function runBridgeAction(action, payload = {}) {
  const bridgeSource = `
const { createRequire } = require('node:module');
const { createHash, randomUUID } = require('node:crypto');
const req = createRequire('/work/apps/api/package.json');
const { PrismaClient, Prisma } = req('@prisma/client');
const Redis = req('ioredis');
const { hash } = req('@node-rs/argon2');

const input = ${JSON.stringify({ action, payload })};
const prisma = new PrismaClient();
const redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379', { maxRetriesPerRequest: 2 });

function sha256Hex(v) {
  return createHash('sha256').update(String(v), 'utf8').digest('hex');
}

async function queryTrialBalance() {
  const [accounts, sums, txCount, entryCount] = await Promise.all([
    prisma.ledgerAccount.findMany({ select: { id: true, currency: true } }),
    prisma.ledgerEntry.groupBy({ by: ['accountId', 'side'], _sum: { amount: true } }),
    prisma.ledgerTransaction.count(),
    prisma.ledgerEntry.count(),
  ]);
  const currencyMap = new Map(accounts.map((a) => [a.id, a.currency]));
  const buckets = new Map();
  let debit = new Prisma.Decimal(0);
  let credit = new Prisma.Decimal(0);
  for (const row of sums) {
    const cur = currencyMap.get(row.accountId) || 'VND';
    const b = buckets.get(cur) || { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) };
    const amt = row._sum.amount || new Prisma.Decimal(0);
    if (row.side === 'DEBIT') {
      b.debit = b.debit.plus(amt);
      debit = debit.plus(amt);
    } else {
      b.credit = b.credit.plus(amt);
      credit = credit.plus(amt);
    }
    buckets.set(cur, b);
  }
  const byCurrency = [...buckets.entries()].map(([currency, b]) => ({
    currency,
    debitTotal: b.debit.toFixed(2),
    creditTotal: b.credit.toFixed(2),
    balanced: b.debit.equals(b.credit),
  }));
  return {
    balanced: byCurrency.every((x) => x.balanced) && debit.equals(credit),
    debitTotal: debit.toFixed(2),
    creditTotal: credit.toFixed(2),
    txCount,
    entryCount,
    byCurrency,
  };
}

async function queryMysqlAndRedisTelemetry() {
  const statusRows = await prisma.$queryRawUnsafe(\`
    SHOW GLOBAL STATUS WHERE Variable_name IN (
      'Threads_connected',
      'Threads_running',
      'Max_used_connections',
      'Slow_queries',
      'Questions',
      'Innodb_row_lock_waits',
      'Innodb_row_lock_time',
      'Innodb_buffer_pool_read_requests',
      'Innodb_buffer_pool_reads'
    )
  \`);
  const mysql = {};
  for (const r of statusRows) {
    mysql[r.Variable_name] = Number.isNaN(Number(r.Value)) ? r.Value : Number(r.Value);
  }
  const redisInfo = await redis.info();
  const pickRedis = (key) => {
    const m = new RegExp('^' + key + ':(.+)$', 'm').exec(redisInfo);
    return m ? m[1].trim() : null;
  };
  return {
    mysql,
    redis: {
      usedMemoryHuman: pickRedis('used_memory_human'),
      usedMemoryPeakHuman: pickRedis('used_memory_peak_human'),
      connectedClients: Number(pickRedis('connected_clients') || 0),
      keyspaceHits: Number(pickRedis('keyspace_hits') || 0),
      keyspaceMisses: Number(pickRedis('keyspace_misses') || 0),
      totalCommandsProcessed: Number(pickRedis('total_commands_processed') || 0),
    },
  };
}

async function cleanupFixtures(opts) {
  const emailPrefix = opts.emailPrefix;
  const campaignPrefix = opts.campaignPrefix;
  const orderPrefix = opts.orderPrefix;
  const statementPrefix = opts.statementPrefix;
  const testStartedIso = opts.testStartedIso || null;

  const users = await prisma.user.findMany({
    where: { email: { startsWith: emailPrefix } },
    select: { id: true, email: true },
  });
  const userIds = users.map((u) => u.id);

  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: campaignPrefix } },
    select: { id: true },
  });
  const campaignIds = campaigns.map((c) => c.id);

  const orders = await prisma.order.findMany({
    where: { orderNo: { startsWith: orderPrefix } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);

  const rooms = await prisma.dealRoom.findMany({
    where: {
      OR: [
        ...(orderIds.length ? [{ orderId: { in: orderIds } }] : []),
        { title: { startsWith: campaignPrefix } },
      ],
    },
    select: { id: true },
  });
  const roomIds = rooms.map((r) => r.id);

  const payments = await prisma.payment.findMany({
    where: {
      OR: [
        ...(orderIds.length ? [{ purposeType: 'order', purposeId: { in: orderIds } }] : []),
        ...(userIds.length ? [{ userId: { in: userIds } }] : []),
      ],
    },
    select: { id: true, paymentNo: true },
  });
  const paymentIds = payments.map((p) => p.id);
  const paymentNos = payments.map((p) => p.paymentNo);

  const ledgerTxs = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [
        ...(paymentIds.length ? [{ refType: 'payment', refId: { in: paymentIds } }] : []),
        ...(userIds.length ? [{ createdById: { in: userIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const txIds = ledgerTxs.map((t) => t.id);

  const statements = await prisma.bankStatementImport.findMany({
    where: { fileName: { startsWith: statementPrefix } },
    select: { id: true },
  });
  const importIds = statements.map((s) => s.id);

  const reconRuns = await prisma.reconciliationRun.findMany({
    where: {
      OR: [
        ...(importIds.length ? [{ importId: { in: importIds } }] : []),
        ...(userIds.length ? [{ ranById: { in: userIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const reconRunIds = reconRuns.map((r) => r.id);

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw\`SET @cvc_ledger_unlocked = 1\`;
    if (txIds.length) {
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
    }
    if (paymentIds.length) {
      await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
    }
    await tx.$executeRaw\`SET @cvc_ledger_unlocked = NULL\`;
  });

  if (userIds.length) {
    const cusCodes = userIds.map((id) => \`CUS-\${id}\`);
    await prisma.ledgerAccount.deleteMany({ where: { code: { in: cusCodes } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.reportExport.deleteMany({ where: { ownerId: { in: userIds } } });
  }
  if (opts.removeEmptyCvcBank) {
    await prisma.ledgerAccount.deleteMany({
      where: { code: 'CVC-BANK', entries: { none: {} } },
    });
  }

  if (reconRunIds.length) {
    await prisma.reconciliationItem.deleteMany({ where: { runId: { in: reconRunIds } } });
    await prisma.reconciliationRun.deleteMany({ where: { id: { in: reconRunIds } } });
  }
  if (importIds.length) {
    await prisma.bankStatementLine.deleteMany({ where: { importId: { in: importIds } } });
    await prisma.bankStatementImport.deleteMany({ where: { id: { in: importIds } } });
  }

  if (paymentIds.length) {
    await prisma.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }

  if (roomIds.length) {
    const msgs = await prisma.message.findMany({
      where: { roomId: { in: roomIds } },
      select: { id: true },
    });
    const msgIds = msgs.map((m) => m.id);
    if (msgIds.length) {
      await prisma.messageRead.deleteMany({ where: { messageId: { in: msgIds } } });
      await prisma.messageAttachment.deleteMany({ where: { messageId: { in: msgIds } } });
      await prisma.translation.deleteMany({ where: { messageId: { in: msgIds } } });
    }
    await prisma.message.deleteMany({ where: { roomId: { in: roomIds } } });
    await prisma.dealRoomMember.deleteMany({ where: { roomId: { in: roomIds } } });
    await prisma.dealRoom.deleteMany({ where: { id: { in: roomIds } } });
  }

  if (orderIds.length) {
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderStageLog.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderCustomerInfo.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  if (campaignIds.length) {
    await prisma.participation.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignStageLog.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignLine.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignRisk.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignSurvey.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  }

  await prisma.emailDeliveryLog.deleteMany({
    where: {
      OR: [
        { toEmail: { startsWith: emailPrefix } },
        ...(userIds.length ? [{ userId: { in: userIds } }] : []),
      ],
    },
  });

  if (userIds.length) {
    await prisma.moneyConservationRun.deleteMany({
      where: { triggeredById: { in: userIds } },
    });
  }
  if (testStartedIso) {
    await prisma.moneyConservationRun.deleteMany({
      where: {
        checkedAt: { gte: new Date(testStartedIso) },
        source: 'payment.approve',
      },
    });
    // Clean up admin notifications triggered during loadtest-t8 for seeded admins
    if (paymentNos.length || campaignIds.length) {
      const recentAdminNotifs = await prisma.notification.findMany({
        where: { createdAt: { gte: new Date(testStartedIso) } },
        select: { id: true, data: true },
      });
      const notifIdsToDelete = recentAdminNotifs
        .filter((n) => {
          const raw = JSON.stringify(n.data || {});
          return (
            raw.includes(campaignPrefix) ||
            paymentNos.some((pno) => raw.includes(pno)) ||
            campaignIds.some((cid) => raw.includes(cid))
          );
        })
        .map((n) => n.id);
      if (notifIdsToDelete.length) {
        await prisma.notification.deleteMany({ where: { id: { in: notifIdsToDelete } } });
      }
    }
    await prisma.idempotencyKey.deleteMany({
      where: { createdAt: { gte: new Date(testStartedIso) } },
    });
  }

  if (userIds.length) {
    await prisma.fileObject.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.supplierAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  // Clean Redis keys created by loadtest-t8
  for (const rid of roomIds) {
    await redis.del(\`realtime:dealroom:\${rid}:members\`);
    const sendKeys = await redis.keys(\`chat:send:\${rid}:*\`);
    if (sendKeys.length) await redis.del(...sendKeys);
  }
  const failKeys = await redis.keys(\`auth:login:fail:email:\${emailPrefix}*\`);
  if (failKeys.length) await redis.del(...failKeys);
  const ipFailKeys = await redis.keys('auth:login:fail:ip:*');
  if (ipFailKeys.length) await redis.del(...ipFailKeys);
  const throttlerKeys = await redis.keys('{*:default}:*');
  if (throttlerKeys.length) await redis.del(...throttlerKeys);

  const remaining = {
    users: await prisma.user.count({ where: { email: { startsWith: emailPrefix } } }),
    campaigns: await prisma.campaign.count({ where: { name: { startsWith: campaignPrefix } } }),
    orders: await prisma.order.count({ where: { orderNo: { startsWith: orderPrefix } } }),
    statements: await prisma.bankStatementImport.count({
      where: { fileName: { startsWith: statementPrefix } },
    }),
  };
  const trialBalance = await queryTrialBalance();
  const latestConservation = await prisma.moneyConservationRun.findFirst({
    orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
    select: { status: true, ledgerBalanced: true, walletMismatches: true },
  });

  return {
    cleaned: {
      users: userIds.length,
      campaigns: campaignIds.length,
      orders: orderIds.length,
      dealRooms: roomIds.length,
      payments: paymentIds.length,
      ledgerTransactions: txIds.length,
      statements: importIds.length,
      reconciliationRuns: reconRunIds.length,
    },
    remaining,
    trialBalance,
    latestConservation,
  };
}

async function setupFixtures(cfg) {
  await cleanupFixtures(cfg);
  const existingCvcBank = await prisma.ledgerAccount.findUnique({
    where: { code: 'CVC-BANK' },
    select: { id: true },
  });
  const createdCvcBank = !existingCvcBank;
  if (!existingCvcBank) {
    await prisma.ledgerAccount.create({
      data: {
        code: 'CVC-BANK',
        name: 'Tiền gửi ngân hàng CVC',
        type: 'ASSET',
        currency: 'VND',
      },
    });
  }
  // Ensure seeded admins also have notification_preferences rows so concurrent notifyAdmins() never races on first-time upsert
  const seededAdmins = await prisma.userRole.findMany({
    where: { role: { in: ['admin', 'admin_finance', 'admin_super'] } },
    select: { userId: true },
  });
  for (const row of seededAdmins) {
    await prisma.notificationPreference.upsert({
      where: { userId: row.userId },
      create: { userId: row.userId },
      update: {},
    });
  }

  const baseline = {
    createdCvcBank,
    trialBalance: await queryTrialBalance(),
    telemetry: await queryMysqlAndRedisTelemetry(),
  };

  const passwordHash = await hash(cfg.passwordPlain, {
    timeCost: 2,
    memoryCost: 19456,
    parallelism: 1,
  });

  const product = await prisma.product.findFirstOrThrow({
    where: { status: 'PUBLISHED', deletedAt: null },
    select: { id: true, sku: true, name: true },
    orderBy: { sku: 'asc' },
  });
  const supplier = await prisma.supplier.findFirstOrThrow({
    where: { status: 'ACTIVE', deletedAt: null },
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });

  async function makeAccount(email, displayName, roles, opts = {}) {
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: opts.useRealHash ? passwordHash : 'argon2-disabled-session-only',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        termsVersion: '2026.12.1',
        termsAcceptedAt: new Date(),
        profile: {
          create: {
            orgType: 'PERSONAL',
            displayName,
          },
        },
        notificationPreference: {
          create: {
            email: true,
            inApp: true,
          },
        },
      },
      select: { id: true, email: true },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    const sid = randomUUID();
    await prisma.session.create({
      data: {
        id: sid,
        userId: user.id,
        familyId: randomUUID(),
        refreshHash: sha256Hex(randomUUID()),
        activeRole: roles[0],
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    if (opts.kycApproved) {
      await prisma.kycSubmission.create({
        data: {
          userId: user.id,
          status: 'APPROVED',
          reviewedAt: new Date(),
          reviewNote: 'LOADTEST_T8_KYC',
        },
      });
    }
    if (opts.withWallet) {
      const wallet = await prisma.wallet.create({
        data: {
          userId: user.id,
          balance: 0,
          heldBalance: 0,
          currency: 'VND',
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      await prisma.ledgerAccount.create({
        data: {
          code: \`CUS-\${user.id}\`,
          name: \`Khách hàng \${user.id}\`,
          type: 'LIABILITY',
          walletId: wallet.id,
          currency: 'VND',
        },
      });
    }
    return { id: user.id, email: user.email, sid, role: roles[0] };
  }

  // 2 distinct finance/super admins (enables racing approvals & conservation/reconciliation)
  const admin1 = await makeAccount(
    \`\${cfg.emailPrefix}admin-1@cvc.local\`,
    'LoadTest Admin 1',
    ['admin', 'admin_super', 'admin_finance', 'admin_ops', 'admin_support'],
  );
  const admin2 = await makeAccount(
    \`\${cfg.emailPrefix}admin-2@cvc.local\`,
    'LoadTest Admin 2',
    ['admin', 'admin_super', 'admin_finance'],
  );
  const salesUser = await makeAccount(
    \`\${cfg.emailPrefix}sales-1@cvc.local\`,
    'LoadTest Sales',
    ['sales'],
  );
  const supplierUser = await makeAccount(
    \`\${cfg.emailPrefix}supplier-1@cvc.local\`,
    'LoadTest Supplier Member',
    ['supplier'],
  );

  // Scenario 2: Login accounts with real Argon2id hashes
  const loginUsers = [];
  for (let i = 0; i < cfg.loginAccounts; i += 1) {
    const idx = String(i + 1).padStart(2, '0');
    const u = await makeAccount(
      \`\${cfg.emailPrefix}login-\${idx}@cvc.local\`,
      \`LoadTest Login \${idx}\`,
      ['buyer'],
      { useRealHash: true },
    );
    loginUsers.push(u);
  }

  // Scenario 3: 40 KYC-approved participant accounts for flash-sale burst
  const participants = [];
  for (let i = 0; i < cfg.flashSaleContenders; i += 1) {
    const idx = String(i + 1).padStart(2, '0');
    const p = await makeAccount(
      \`\${cfg.emailPrefix}part-\${idx}@cvc.local\`,
      \`LoadTest Participant \${idx}\`,
      ['participant'],
      { kycApproved: true },
    );
    participants.push(p);
  }

  // Scenario 4: Deal Rooms + members + Redis realtime membership
  const dealRooms = [];
  for (let i = 0; i < cfg.dealRoomCount; i += 1) {
    const idx = String(i + 1).padStart(2, '0');
    const roomBuyer = await makeAccount(
      \`\${cfg.emailPrefix}drbuyer-\${idx}@cvc.local\`,
      \`DealRoom Buyer \${idx}\`,
      ['buyer'],
    );
    const order = await prisma.order.create({
      data: {
        orderNo: \`\${cfg.orderPrefix}DR\${idx}-\${Date.now().toString(36).slice(-4).toUpperCase()}\`,
        buyerId: roomBuyer.id,
        supplierId: supplier.id,
        status: 'NEGOTIATING',
        stageIndex: 1,
        totalAmount: 12_000_000,
        depositAmount: 3_600_000,
        currency: 'VND',
      },
      select: { id: true, orderNo: true },
    });
    const room = await prisma.dealRoom.create({
      data: {
        orderId: order.id,
        title: \`\${cfg.campaignPrefix} Deal Room #\${idx}\`,
        status: 'OPEN',
        members: {
          create: [
            { userId: roomBuyer.id, role: 'buyer' },
            { userId: supplierUser.id, role: 'supplier' },
            { userId: salesUser.id, role: 'sales' },
            { userId: admin1.id, role: 'admin' },
          ],
        },
      },
      select: { id: true, title: true },
    });
    await redis.sadd(
      \`realtime:dealroom:\${room.id}:members\`,
      roomBuyer.id,
      supplierUser.id,
      salesUser.id,
      admin1.id,
    );
    dealRooms.push({
      id: room.id,
      orderId: order.id,
      buyer: roomBuyer,
      supplier: supplierUser,
      sales: salesUser,
      admin: admin1,
    });
  }

  // Scenario 5: Orders in CONTRACT status + READY/CLEAN proof FileObjects with unique SHA-256
  const paymentFixtures = [];
  for (let i = 0; i < cfg.paymentCount; i += 1) {
    const idx = String(i + 1).padStart(2, '0');
    const payer = await makeAccount(
      \`\${cfg.emailPrefix}payer-\${idx}@cvc.local\`,
      \`LoadTest Payer \${idx}\`,
      ['buyer'],
      { kycApproved: true, withWallet: true },
    );
    const order = await prisma.order.create({
      data: {
        orderNo: \`\${cfg.orderPrefix}PY\${idx}-\${Date.now().toString(36).slice(-4).toUpperCase()}\`,
        buyerId: payer.id,
        supplierId: supplier.id,
        status: 'CONTRACT',
        stageIndex: 3,
        totalAmount: 4_000_000,
        depositAmount: 1_200_000,
        currency: 'VND',
      },
      select: { id: true, orderNo: true, depositAmount: true },
    });
    const uniqueSha = sha256Hex(\`loadtest-t8-proof-\${idx}-\${randomUUID()}\`);
    const fileObj = await prisma.fileObject.create({
      data: {
        ownerType: 'payment_proof',
        ownerId: payer.id,
        bucket: 'cvc-private',
        s3Key: \`loadtest-t8/proof-\${idx}-\${randomUUID()}.png\`,
        purpose: 'payment_proof',
        declaredMime: 'image/png',
        detectedMime: 'image/png',
        sizeBytes: 28_672,
        width: 800,
        height: 600,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: uniqueSha,
      },
      select: { id: true, sha256: true },
    });
    // Extra FileObject pointing to the SAME sha256 on payer 01 to test anti-duplicate rejection
    let duplicateProbeFileId = null;
    if (i === 0) {
      const dupFile = await prisma.fileObject.create({
        data: {
          ownerType: 'payment_proof',
          ownerId: payer.id,
          bucket: 'cvc-private',
          s3Key: \`loadtest-t8/proof-dup-\${randomUUID()}.png\`,
          purpose: 'payment_proof',
          declaredMime: 'image/png',
          detectedMime: 'image/png',
          sizeBytes: 28_672,
          width: 800,
          height: 600,
          status: 'READY',
          scanStatus: 'CLEAN',
          sha256: uniqueSha,
        },
        select: { id: true },
      });
      duplicateProbeFileId = dupFile.id;
    }
    paymentFixtures.push({
      index: i,
      payer,
      orderId: order.id,
      orderNo: order.orderNo,
      depositAmount: 1_200_000,
      fileObjectId: fileObj.id,
      sha256: fileObj.sha256,
      duplicateProbeFileId,
    });
  }

  return {
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || '${JWT_SECRET_FALLBACK}',
    baseline,
    product,
    supplier,
    admin1,
    admin2,
    salesUser,
    supplierUser,
    loginUsers,
    participants,
    dealRooms,
    paymentFixtures,
  };
}

async function verifyPostRunState(opts) {
  const trialBalance = await queryTrialBalance();
  const telemetry = await queryMysqlAndRedisTelemetry();
  const campaignSum = opts.campaignId
    ? await prisma.participation.aggregate({
        where: { campaignId: opts.campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
        _sum: { unitsBought: true },
        _count: { _all: true },
      })
    : null;
  const paymentTxCount = opts.paymentIds?.length
    ? await prisma.ledgerTransaction.count({
        where: { refType: 'payment', refId: { in: opts.paymentIds } },
      })
    : 0;
  const wallets = opts.payerIds?.length
    ? await prisma.wallet.findMany({
        where: { userId: { in: opts.payerIds } },
        select: { userId: true, balance: true },
      })
    : [];
  return {
    trialBalance,
    telemetry,
    campaignCommittedUnits: campaignSum?._sum?.unitsBought ?? 0,
    campaignParticipantRows: campaignSum?._count?._all ?? 0,
    paymentLedgerTxCount: paymentTxCount,
    wallets: wallets.map((w) => ({ userId: w.userId, balance: w.balance.toFixed(2) })),
  };
}

async function main() {
  try {
    let out;
    if (input.action === 'setup') {
      out = await setupFixtures(input.payload);
    } else if (input.action === 'verify') {
      out = await verifyPostRunState(input.payload);
    } else if (input.action === 'cleanup') {
      out = await cleanupFixtures(input.payload);
    } else if (input.action === 'telemetry') {
      out = await queryMysqlAndRedisTelemetry();
    } else if (input.action === 'resetThrottler') {
      const keys = await redis.keys('{*:default}:*');
      if (keys.length) await redis.del(...keys);
      out = { cleared: keys.length };
    } else {
      throw new Error('Unknown bridge action: ' + input.action);
    }
    process.stdout.write('__BRIDGE_JSON__' + JSON.stringify(out) + '__END_BRIDGE__\\n');
  } finally {
    await redis.quit().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\\n');
  process.exit(1);
});
`;

  const proc = IN_CONTAINER
    ? spawnSync(process.execPath, ['-'], {
        cwd: '/work',
        input: bridgeSource,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      })
    : spawnSync('docker', ['exec', '-i', DEFAULT_API_CONTAINER, 'node', '-'], {
        input: bridgeSource,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      });

  if (proc.status !== 0) {
    throw new Error(
      `Bridge action "${action}" failed (exit ${proc.status}): ${proc.stderr || proc.stdout}`,
    );
  }
  const stdout = proc.stdout || '';
  const startIdx = stdout.indexOf('__BRIDGE_JSON__');
  const endIdx = stdout.indexOf('__END_BRIDGE__');
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`Bridge action "${action}" returned malformed output: ${stdout}`);
  }
  return JSON.parse(stdout.slice(startIdx + '__BRIDGE_JSON__'.length, endIdx));
}

function resetRedisThrottlerFast() {
  if (IN_CONTAINER) {
    const req = createRequire('/work/apps/api/package.json');
    const Redis = req('ioredis');
    const client = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
    return client
      .keys('{*:default}:*')
      .then((keys) => (keys.length ? client.del(...keys) : 0))
      .finally(() => client.quit().catch(() => undefined));
  }
  const lua =
    "local k = redis.call('keys', '{*:default}:*'); if #k > 0 then return redis.call('del', unpack(k)) else return 0 end";
  spawnSync('docker', ['exec', DEFAULT_REDIS_CONTAINER, 'redis-cli', 'EVAL', lua, '0'], {
    encoding: 'utf8',
  });
  return Promise.resolve();
}

function captureDockerStatsSnapshot(label) {
  if (IN_CONTAINER) return null;
  const proc = spawnSync(
    'docker',
    [
      'stats',
      '--no-stream',
      '--format',
      '{{json .}}',
      'cvc-dev-api-1',
      'cvc-dev-worker-1',
      'cvc-dev-mysql-1',
      'cvc-dev-redis-1',
      'cvc-dev-seaweedfs-1',
    ],
    { encoding: 'utf8', timeout: 10_000 },
  );
  if (proc.status !== 0 || !proc.stdout) return null;
  const containers = proc.stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        const parsed = JSON.parse(line);
        return {
          name: parsed.Name,
          cpuPerc: parsed.CPUPerc,
          memUsage: parsed.MemUsage,
          memPerc: parsed.MemPerc,
          netIO: parsed.NetIO,
          pids: parsed.PIDs,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  return { label, capturedAt: new Date().toISOString(), containers };
}

function captureDockerStatsAsync(label) {
  if (IN_CONTAINER) return Promise.resolve(null);
  return new Promise((resolvePromise) => {
    const child = spawn(
      'docker',
      [
        'stats',
        '--no-stream',
        '--format',
        '{{json .}}',
        'cvc-dev-api-1',
        'cvc-dev-worker-1',
        'cvc-dev-mysql-1',
        'cvc-dev-redis-1',
        'cvc-dev-seaweedfs-1',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
    });
    child.on('error', () => resolvePromise(null));
    child.on('close', (code) => {
      if (code !== 0 || !out.trim()) {
        resolvePromise(null);
        return;
      }
      const containers = out
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          try {
            const parsed = JSON.parse(line);
            return {
              name: parsed.Name,
              cpuPerc: parsed.CPUPerc,
              memUsage: parsed.MemUsage,
              memPerc: parsed.MemPerc,
              netIO: parsed.NetIO,
              pids: parsed.PIDs,
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      resolvePromise({ label, capturedAt: new Date().toISOString(), containers });
    });
  });
}

// ---------------------------------------------------------------------------
// Scenario 1: Public Catalog, Search & Supplier Storefronts
// ---------------------------------------------------------------------------

async function runScenario1PublicCatalog(baseUrl, cfg, dockerSnapshots) {
  logLine('\n[1/6] Danh mục công khai, tìm kiếm bỏ dấu & gian hàng nhà cung cấp...');
  await resetRedisThrottlerFast();

  // Cold vs Warm cache micro-benchmark (5 distinct uncached queries vs 15 cached hits)
  const coldSamples = [];
  const warmSamples = [];
  for (let i = 1; i <= 5; i += 1) {
    const probePath = `/api/v1/public/products?q=ao+mua&page=1&limit=${13 + i}`;
    const cRes = await httpRequest(baseUrl, probePath);
    coldSamples.push(cRes.durationMs);
    for (let k = 0; k < 3; k += 1) {
      const wRes = await httpRequest(baseUrl, probePath);
      warmSamples.push(wRes.durationMs);
    }
  }
  const coldAvgMs = Number(
    (coldSamples.reduce((a, b) => a + b, 0) / coldSamples.length).toFixed(2),
  );
  const warmAvgMs = Number(
    (warmSamples.reduce((a, b) => a + b, 0) / warmSamples.length).toFixed(2),
  );

  // Leak check on catalog & store payloads
  const prodSample = await httpRequest(baseUrl, '/api/v1/public/products?page=1&limit=20');
  const storeSample = await httpRequest(baseUrl, '/api/v1/public/stores?page=1');
  const rawCombined = `${prodSample.raw}\n${storeSample.raw}`;
  const forbiddenFields = ['priceRef', 'supplierId', 'contactEmail', 'contactPhone', 'taxId'];
  const leakedFields = forbiddenFields.filter((f) => rawCombined.includes(`"${f}"`));

  await resetRedisThrottlerFast();

  // Sustained multi-wave concurrent readers (50 workers * waves = 600 requests)
  const routes = [
    '/api/v1/public/products?page=1&limit=20',
    '/api/v1/public/products?q=ao+mua&page=1&limit=20',
    '/api/v1/public/stores?page=1',
  ];

  const latencies = [];
  const byRoute = new Map(routes.map((r) => [r, []]));
  let status200 = 0;
  let status429 = 0;
  let status5xx = 0;
  let otherErrors = 0;
  let activeWaveMs = 0;

  let statsPromise = null;
  for (let wave = 0; wave < cfg.catalogWaves; wave += 1) {
    await resetRedisThrottlerFast();
    const tasks = [];
    for (const route of routes) {
      for (let i = 0; i < cfg.catalogPerRoutePerWave; i += 1) {
        tasks.push(route);
      }
    }
    if (wave === Math.floor(cfg.catalogWaves / 2) && !statsPromise) {
      statsPromise = captureDockerStatsAsync('during_scenario1_catalog');
    }
    const waveStart = performance.now();
    const responses = await runPool(tasks, cfg.catalogConcurrency, (route, idx) =>
      httpRequest(baseUrl, route, {
        headers: { 'X-Forwarded-For': `10.10.${wave + 1}.${(idx % 250) + 1}` },
      }),
    );
    activeWaveMs += performance.now() - waveStart;

    for (let i = 0; i < responses.length; i += 1) {
      const res = responses[i];
      latencies.push(res.durationMs);
      byRoute.get(tasks[i]).push(res.durationMs);
      if (res.status === 200) status200 += 1;
      else if (res.status === 429) status429 += 1;
      else if (res.status >= 500 || res.status === 0) status5xx += 1;
      else otherErrors += 1;
    }
  }
  if (statsPromise) {
    const snap = await statsPromise;
    if (snap) dockerSnapshots.push(snap);
  }

  // Dedicated single-IP throttler guard verification (>100 req/min -> clean 429 + Retry-After)
  await resetRedisThrottlerFast();
  const burstTasks = Array.from({ length: 112 }, () => '/api/v1/public/categories');
  const burstRes = await runPool(burstTasks, 30, (route) => httpRequest(baseUrl, route));
  const throttled429 = burstRes.filter((r) => r.status === 429);
  const throttledHasRetryAfter = throttled429.some((r) => Boolean(r.headers['retry-after']));
  const throttled5xx = burstRes.filter((r) => r.status >= 500 || r.status === 0).length;
  await resetRedisThrottlerFast();

  const summary = summarizeLatencies(latencies, activeWaveMs);
  const routeBreakdown = {};
  for (const [route, arr] of byRoute.entries()) {
    routeBreakdown[route] = summarizeLatencies(arr);
  }

  logLine(
    `  -> ${summary.count} reqs | RPS=${summary.rps} | p50=${summary.p50Ms}ms p95=${summary.p95Ms}ms p99=${summary.p99Ms}ms | 200=${status200} 5xx=${status5xx} | leak=${leakedFields.length}`,
  );

  return {
    id: 'S1_PUBLIC_CATALOG_STORES',
    name: 'Danh mục công khai, tìm kiếm bỏ dấu & gian hàng NCC',
    concurrency: cfg.catalogConcurrency,
    totalRequests: summary.count,
    metrics: summary,
    routeBreakdown,
    cacheProbe: {
      coldMs: coldAvgMs,
      warmMs: warmAvgMs,
    },
    statusCounts: { status200, status429, status5xx, otherErrors },
    integrity: {
      zero5xx: status5xx === 0,
      zeroSensitiveFieldLeak: leakedFields.length === 0,
      throttlerVerified429Count: throttled429.length,
      throttlerRetryAfterHeader: throttledHasRetryAfter,
      throttlerZero5xx: throttled5xx === 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario 2: Concurrent Argon2id Authentication Logins
// ---------------------------------------------------------------------------

async function runScenario2AuthLogins(baseUrl, cfg, fixtures, dockerSnapshots) {
  logLine('\n[2/6] Đăng nhập xác thực đồng thời (Argon2id 19 MiB, t=2)...');
  const latencies = [];
  let status200 = 0;
  let status429 = 0;
  let status5xx = 0;
  let otherErrors = 0;
  let activeWaveMs = 0;

  let statsPromise = null;
  for (let wave = 0; wave < cfg.loginWaves; wave += 1) {
    await resetRedisThrottlerFast();
    const batch = Array.from({ length: cfg.loginConcurrency }, (_, idx) => {
      const account =
        fixtures.loginUsers[(wave * cfg.loginConcurrency + idx) % fixtures.loginUsers.length];
      return {
        email: account.email,
        ip: `10.20.${wave + 1}.${idx + 1}`,
      };
    });

    if (wave === 0 && !statsPromise) {
      statsPromise = captureDockerStatsAsync('during_scenario2_argon2_login');
    }

    const waveStart = performance.now();
    const responses = await runPool(batch, cfg.loginConcurrency, (item) =>
      httpRequest(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': item.ip },
        body: { email: item.email, password: PASSWORD_PLAIN },
      }),
    );
    activeWaveMs += performance.now() - waveStart;

    for (const res of responses) {
      latencies.push(res.durationMs);
      if (res.status === 200 && res.json?.accessToken) status200 += 1;
      else if (res.status === 429) status429 += 1;
      else if (res.status >= 500 || res.status === 0) status5xx += 1;
      else otherErrors += 1;
    }
  }

  if (statsPromise) {
    const snap = await statsPromise;
    if (snap) dockerSnapshots.push(snap);
  }
  await resetRedisThrottlerFast();

  const summary = summarizeLatencies(latencies, activeWaveMs);
  logLine(
    `  -> ${summary.count} logins | RPS=${summary.rps} | p50=${summary.p50Ms}ms p95=${summary.p95Ms}ms p99=${summary.p99Ms}ms | 200=${status200} 5xx=${status5xx}`,
  );

  return {
    id: 'S2_AUTH_ARGON2_LOGIN',
    name: 'Đăng nhập xác thực đồng thời (POST /api/v1/auth/login - Argon2id)',
    concurrency: cfg.loginConcurrency,
    totalRequests: summary.count,
    metrics: summary,
    statusCounts: { status200, status429, status5xx, otherErrors },
    integrity: {
      allSucceeded: status200 === summary.count,
      zero5xx: status5xx === 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario 3: Campaign Flash-Sale Spike (capacity=20 vs 40 KYC contenders)
// ---------------------------------------------------------------------------

async function runScenario3CampaignFlashSale(baseUrl, cfg, fixtures, tokens, dockerSnapshots) {
  logLine(
    `\n[3/6] Đột biến mở bán Lô Mua hộ (capacity=${cfg.flashSaleCapacity} vs ${cfg.flashSaleContenders} KYC tokens đồng thời)...`,
  );
  await resetRedisThrottlerFast();

  // 1. Provision campaign via real Admin API & publish
  const deadlineIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const createRes = await httpRequest(baseUrl, '/api/v1/admin/campaigns', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.admin1}` },
    body: {
      name: `${CAMPAIGN_PREFIX} Flash Sale Container 20 Units ${Date.now()}`,
      capacity: cfg.flashSaleCapacity,
      deadline: deadlineIso,
      supplierId: fixtures.supplier.id,
      costPrice: 500_000,
      retailPrice: 750_000,
      logisticsCost: 20_000,
      storageCost: 10_000,
      otherCost: 5_000,
      participantShareRate: 0.1,
      retailerShareRate: 0.1,
      cvcFeeRate: 0.05,
      depositRate: 0.3,
      returnAfterDays: 45,
      returnBonusRate: 0.03,
      lines: [
        {
          productId: fixtures.product.id,
          plannedQty: cfg.flashSaleCapacity,
          unitPrice: 500_000,
        },
      ],
      risks: [{ kind: 'DEMAND', level: 'MEDIUM', note: 'Kiểm thử tải mở bán T8' }],
    },
  });
  if (createRes.status !== 201 || !createRes.json?.id) {
    throw new Error(`Failed to create flash-sale campaign (${createRes.status}): ${createRes.raw}`);
  }
  const campaignId = createRes.json.id;

  const pubRes = await httpRequest(baseUrl, `/api/v1/admin/campaigns/${campaignId}/publish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.admin1}` },
  });
  if (pubRes.status !== 200) {
    throw new Error(`Failed to publish flash-sale campaign (${pubRes.status}): ${pubRes.raw}`);
  }

  await resetRedisThrottlerFast();

  // 2. Fire all 40 KYC-approved participant requests simultaneously!
  const statsPromise = captureDockerStatsAsync('during_scenario3_flash_sale');
  const contenderTasks = fixtures.participants.map((p, idx) => ({
    participant: p,
    token: tokens.participants[idx],
    idemKey: `loadtest-t8-join-${campaignId}-${idx + 1}`,
  }));

  const burstStart = performance.now();
  const joinResponses = await Promise.all(
    contenderTasks.map((item, idx) =>
      httpRequest(baseUrl, `/api/v1/campaigns/${campaignId}/participations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${item.token}`,
          'Idempotency-Key': item.idemKey,
          'X-Forwarded-For': `10.30.1.${idx + 1}`,
        },
        body: { amount: 500_000, note: 'T8 flash-sale 1 unit' },
      }).then((res) => ({ ...res, idemKey: item.idemKey, token: item.token })),
    ),
  );
  const burstWallMs = performance.now() - burstStart;

  const snap = await statsPromise;
  if (snap) dockerSnapshots.push(snap);

  const winners201 = joinResponses.filter((r) => r.status === 201);
  const losers409 = joinResponses.filter((r) => r.status === 409);
  const errors5xx = joinResponses.filter((r) => r.status >= 500 || r.status === 0);
  const errorCodes = {};
  for (const r of losers409) {
    const code = r.json?.code || 'CONFLICT';
    errorCodes[code] = (errorCodes[code] || 0) + 1;
  }

  // 3. Verify idempotency replay on 5 winning keys (must replay 201 without adding units)
  const replayTargets = winners201.slice(0, 5);
  const replayRes = await Promise.all(
    replayTargets.map((w) =>
      httpRequest(baseUrl, `/api/v1/campaigns/${campaignId}/participations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${w.token}`,
          'Idempotency-Key': w.idemKey,
        },
        body: { amount: 500_000, note: 'T8 flash-sale 1 unit' },
      }),
    ),
  );
  const replayAll201 = replayRes.every((r) => r.status === 201);

  // 4. Read public campaign state to verify committed === 20 & remaining === 0
  const detailRes = await httpRequest(baseUrl, `/api/v1/campaigns/${campaignId}`);
  const committedUnits = detailRes.json?.committed ?? -1;
  const remainingUnits = detailRes.json?.remaining ?? -1;
  const finalStatus = detailRes.json?.status ?? 'UNKNOWN';

  const summary = summarizeLatencies(
    joinResponses.map((r) => r.durationMs),
    burstWallMs,
  );

  logLine(
    `  -> ${summary.count} simultaneous joins | RPS=${summary.rps} | p50=${summary.p50Ms}ms p95=${summary.p95Ms}ms p99=${summary.p99Ms}ms | 201=${winners201.length} 409=${losers409.length} 5xx=${errors5xx.length} | committed=${committedUnits}/${cfg.flashSaleCapacity}`,
  );

  return {
    id: 'S3_CAMPAIGN_FLASH_SALE',
    name: 'Đột biến mở bán Lô Mua hộ (capacity=20 vs 40 KYC-approved joins)',
    campaignId,
    concurrency: cfg.flashSaleContenders,
    totalRequests: summary.count,
    metrics: summary,
    statusCounts: {
      winners201: winners201.length,
      losers409: losers409.length,
      status5xx: errors5xx.length,
      loserErrorCodes: errorCodes,
    },
    integrity: {
      exactWinners: winners201.length === cfg.flashSaleCapacity,
      exactLosers: losers409.length === cfg.flashSaleContenders - cfg.flashSaleCapacity,
      zeroOversell: committedUnits === cfg.flashSaleCapacity && remainingUnits === 0,
      autoClosedOnFull: finalStatus === 'CLOSED',
      idempotentReplaySafe: replayAll201,
      zero5xx: errors5xx.length === 0,
      committedUnits,
      capacity: cfg.flashSaleCapacity,
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario 4: Deal Room Realtime Chat (Socket.IO /ws + HTTP fan-out)
// ---------------------------------------------------------------------------

async function runScenario4DealRoomChat(baseUrl, cfg, fixtures, tokens) {
  logLine(
    `\n[4/6] Chat Realtime Deal Room (${cfg.dealRoomCount} phòng × ${cfg.socketsPerRoom} WS sockets, fan-out tin nhắn)...`,
  );
  await resetRedisThrottlerFast();

  const clients = [];
  const connectLatencies = [];
  const wsBroadcastLatencies = [];
  const sentTimestampByTag = new Map();
  let receivedBroadcasts = 0;

  try {
    // 1. Open 4 Socket.IO connections per Deal Room (buyer, supplier, sales, admin) & join room
    const socketSpecs = [];
    for (let rIdx = 0; rIdx < fixtures.dealRooms.length; rIdx += 1) {
      const room = fixtures.dealRooms[rIdx];
      const memberTokens = [
        tokens.dealRoomBuyers[rIdx],
        tokens.supplierUser,
        tokens.salesUser,
        tokens.admin1,
      ].slice(0, cfg.socketsPerRoom);
      for (const tok of memberTokens) {
        socketSpecs.push({ roomId: room.id, token: tok });
      }
    }

    await Promise.all(
      socketSpecs.map(async (spec) => {
        const t0 = performance.now();
        const client = new LightSocketIoClient(baseUrl, spec.token);
        clients.push(client);
        client.on('message.new', (payload, recvAt) => {
          const body = typeof payload?.body === 'string' ? payload.body : '';
          const match = /\[T8-TAG:([a-z0-9-]+)\]/i.exec(body);
          if (match) {
            receivedBroadcasts += 1;
            const sentAt = sentTimestampByTag.get(match[1]);
            if (sentAt !== undefined) {
              wsBroadcastLatencies.push(Math.max(0.05, recvAt - sentAt));
            }
          }
        });
        await client.connect();
        const joinAck = await client.emitWithAck('room:join', { room: `dealRoom:${spec.roomId}` });
        if (!joinAck?.ok) {
          throw new Error(
            `Socket room:join rejected for ${spec.roomId}: ${JSON.stringify(joinAck)}`,
          );
        }
        connectLatencies.push(performance.now() - t0);
      }),
    );

    // 2. Concurrent HTTP message fan-out across all Deal Rooms (buyer + supplier sending)
    // Note: Global throttler is 100 req/60s per IP on DealRoomsController.sendMessage,
    // and per-room+user chat limit is 20 msg/10s (cfg.messagesPerSender <= 10).
    const sendTasks = [];
    for (let rIdx = 0; rIdx < fixtures.dealRooms.length; rIdx += 1) {
      const room = fixtures.dealRooms[rIdx];
      for (let m = 0; m < cfg.messagesPerSender; m += 1) {
        sendTasks.push({
          roomId: room.id,
          token: tokens.dealRoomBuyers[rIdx],
          tag: `r${rIdx}-b-${m}-${randomBytes(3).toString('hex')}`,
        });
        sendTasks.push({
          roomId: room.id,
          token: tokens.supplierUser,
          tag: `r${rIdx}-s-${m}-${randomBytes(3).toString('hex')}`,
        });
      }
    }

    const httpLatencies = [];
    let status201 = 0;
    let status429 = 0;
    let status5xx = 0;
    let activeMs = 0;

    // Split into chunks of 50 so single-IP global throttler (100/60s) can be reset cleanly between chunks
    const chunkSize = 50;
    for (let offset = 0; offset < sendTasks.length; offset += chunkSize) {
      await resetRedisThrottlerFast();
      const slice = sendTasks.slice(offset, offset + chunkSize);
      const waveStart = performance.now();
      const responses = await runPool(slice, 20, (task) => {
        sentTimestampByTag.set(task.tag, performance.now());
        return httpRequest(baseUrl, `/api/v1/deal-rooms/${task.roomId}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${task.token}` },
          body: {
            body: `${CAMPAIGN_PREFIX} Thương lượng lô hàng mẫu [T8-TAG:${task.tag}]`,
          },
        });
      });
      activeMs += performance.now() - waveStart;

      for (const res of responses) {
        httpLatencies.push(res.durationMs);
        if (res.status === 201) status201 += 1;
        else if (res.status === 429) status429 += 1;
        else if (res.status >= 500 || res.status === 0) status5xx += 1;
      }
    }

    // Wait briefly (up to 1.5s) for all async Redis adapter Socket.IO broadcasts to flush
    const expectedBroadcasts = status201 * cfg.socketsPerRoom;
    const waitDeadline = Date.now() + 1_500;
    while (receivedBroadcasts < expectedBroadcasts && Date.now() < waitDeadline) {
      await sleep(25);
    }

    const httpSummary = summarizeLatencies(httpLatencies, activeMs);
    const wsSummary = summarizeLatencies(wsBroadcastLatencies);
    const wsConnectSummary = summarizeLatencies(connectLatencies);

    logLine(
      `  -> HTTP send: ${httpSummary.count} msgs (p50=${httpSummary.p50Ms}ms p95=${httpSummary.p95Ms}ms p99=${httpSummary.p99Ms}ms) | WS broadcast: ${receivedBroadcasts}/${expectedBroadcasts} delivered (p50=${wsSummary.p50Ms}ms p95=${wsSummary.p95Ms}ms p99=${wsSummary.p99Ms}ms)`,
    );

    return {
      id: 'S4_DEAL_ROOM_REALTIME_CHAT',
      name: 'Chat Realtime Deal Room (Socket.IO /ws + POST /deal-rooms/:id/messages)',
      concurrency: socketSpecs.length,
      roomsActive: fixtures.dealRooms.length,
      socketsConnected: socketSpecs.length,
      totalRequests: httpSummary.count,
      metrics: httpSummary,
      wsBroadcastMetrics: wsSummary,
      wsHandshakeMetrics: wsConnectSummary,
      statusCounts: { status201, status429, status5xx },
      integrity: {
        expectedBroadcasts,
        receivedBroadcasts,
        droppedMessages: Math.max(0, expectedBroadcasts - receivedBroadcasts),
        zeroDroppedMessages:
          receivedBroadcasts === expectedBroadcasts && status201 === sendTasks.length,
        zero5xx: status5xx === 0,
      },
    };
  } finally {
    for (const c of clients) c.close();
    await resetRedisThrottlerFast();
  }
}

// ---------------------------------------------------------------------------
// Scenario 5: Concurrent Payment Proofs & Racing Admin Finance Approvals
// ---------------------------------------------------------------------------

async function runScenario5PaymentsAndApprovals(baseUrl, cfg, fixtures, tokens, dockerSnapshots) {
  logLine(
    `\n[5/6] Nộp minh chứng P2P đồng thời (${cfg.paymentCount} khoản) & đua duyệt tài chính (${cfg.paymentCount * 2} requests)...`,
  );
  await resetRedisThrottlerFast();

  // 1. Create DEPOSIT payment requests for all 16 orders concurrently
  const createdPayments = await runPool(
    fixtures.paymentFixtures,
    cfg.paymentCount,
    async (item, idx) => {
      const res = await httpRequest(baseUrl, `/api/v1/orders/${item.orderId}/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.payers[idx]}`,
          'Idempotency-Key': `loadtest-t8-payreq-${item.orderId}`,
        },
        body: { kind: 'DEPOSIT', note: 'T8 deposit payment request' },
      });
      if ((res.status !== 200 && res.status !== 201) || !res.json?.id) {
        throw new Error(`Failed creating payment request (${res.status}): ${res.raw}`);
      }
      return {
        ...item,
        payerToken: tokens.payers[idx],
        paymentId: res.json.id,
        paymentNo: res.json.paymentNo,
        referenceCode: res.json.referenceCode,
      };
    },
  );

  await resetRedisThrottlerFast();

  // 2. Concurrent Proof Submission (POST /api/v1/payments/:id/proofs) with unique SHA-256 + Idempotency-Key
  const nowIso = new Date().toISOString();
  const proofStart = performance.now();
  const proofResponses = await Promise.all(
    createdPayments.map((p, idx) =>
      httpRequest(baseUrl, `/api/v1/payments/${p.paymentId}/proofs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${p.payerToken}`,
          'Idempotency-Key': `loadtest-t8-proof-${p.paymentId}`,
        },
        body: {
          fileObjectId: p.fileObjectId,
          amount: p.depositAmount,
          transferredAt: nowIso,
          senderBank: 'Vietcombank',
          senderName: `LoadTest Payer ${String(idx + 1).padStart(2, '0')}`,
          transactionRef: `FT-T8-${p.paymentNo}-${idx + 1}`,
          note: 'T8 concurrent transfer proof',
        },
      }),
    ),
  );
  const proofWallMs = performance.now() - proofStart;
  const proof200 = proofResponses.filter((r) => r.status === 200).length;
  const proof5xx = proofResponses.filter((r) => r.status >= 500 || r.status === 0).length;

  // Anti-duplicate image hash check: try submitting duplicate SHA-256 on payment[0]
  let duplicateBlocked409 = false;
  if (createdPayments[0]?.duplicateProbeFileId) {
    const dupRes = await httpRequest(
      baseUrl,
      `/api/v1/payments/${createdPayments[0].paymentId}/proofs`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${createdPayments[0].payerToken}`,
          'Idempotency-Key': `loadtest-t8-dup-probe-${createdPayments[0].paymentId}`,
        },
        body: {
          fileObjectId: createdPayments[0].duplicateProbeFileId,
          amount: createdPayments[0].depositAmount,
          transferredAt: nowIso,
          senderBank: 'Vietcombank',
          transactionRef: `FT-T8-DUP-${Date.now()}`,
        },
      },
    );
    duplicateBlocked409 = dupRes.status === 409 && dupRes.json?.code === 'DUPLICATE_PROOF_IMAGE';
  }

  await resetRedisThrottlerFast();

  // 3. Concurrent Racing Finance Approvals: 2 distinct finance admins race simultaneously on EACH payment!
  const statsPromise = captureDockerStatsAsync('during_scenario5_payment_approvals');
  const checklist = {
    correctReceivingAccount: true,
    correctAmount: true,
    correctReference: true,
    validTransferTime: true,
    uniqueProofImage: true,
    settledInBankStatement: true,
  };

  const raceTasks = [];
  for (const p of createdPayments) {
    raceTasks.push({
      paymentId: p.paymentId,
      amount: p.depositAmount,
      adminToken: tokens.admin1,
      idemKey: `loadtest-t8-approve-a1-${p.paymentId}`,
    });
    raceTasks.push({
      paymentId: p.paymentId,
      amount: p.depositAmount,
      adminToken: tokens.admin2,
      idemKey: `loadtest-t8-approve-a2-${p.paymentId}`,
    });
  }

  const approveStart = performance.now();
  const approveResponses = await Promise.all(
    raceTasks.map((t) =>
      httpRequest(baseUrl, `/api/v1/admin/payments/${t.paymentId}/approve`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${t.adminToken}`,
          'Idempotency-Key': t.idemKey,
        },
        body: {
          receivedAmount: t.amount,
          checklist,
          note: 'T8 concurrent finance approval',
        },
      }),
    ),
  );
  const approveWallMs = performance.now() - approveStart;

  const snap = await statsPromise;
  if (snap) dockerSnapshots.push(snap);
  await resetRedisThrottlerFast();

  const approve200 = approveResponses.filter((r) => r.status === 200).length;
  const approve409 = approveResponses.filter((r) => r.status === 409).length;
  const approve5xx = approveResponses.filter((r) => r.status >= 500 || r.status === 0).length;

  const combinedLatencies = [
    ...proofResponses.map((r) => r.durationMs),
    ...approveResponses.map((r) => r.durationMs),
  ];
  const combinedSummary = summarizeLatencies(combinedLatencies, proofWallMs + approveWallMs);
  const proofSummary = summarizeLatencies(
    proofResponses.map((r) => r.durationMs),
    proofWallMs,
  );
  const approveSummary = summarizeLatencies(
    approveResponses.map((r) => r.durationMs),
    approveWallMs,
  );

  logLine(
    `  -> Proofs: ${proof200}/${createdPayments.length} (p95=${proofSummary.p95Ms}ms) | Racing Approvals: 200=${approve200} 409=${approve409} 5xx=${approve5xx} (p95=${approveSummary.p95Ms}ms) | DupImageBlocked=${duplicateBlocked409}`,
  );

  return {
    id: 'S5_PAYMENTS_PROOF_AND_APPROVAL',
    name: 'Nộp minh chứng P2P đồng thời & đua duyệt tài chính ghi sổ cái kép',
    concurrency: raceTasks.length,
    totalRequests: combinedSummary.count,
    metrics: combinedSummary,
    proofMetrics: proofSummary,
    approveMetrics: approveSummary,
    payments: createdPayments,
    statusCounts: {
      proof200,
      proof5xx,
      approve200,
      approve409,
      approve5xx,
    },
    integrity: {
      allProofsAccepted: proof200 === createdPayments.length,
      exactSingleWinnerPerPayment: approve200 === createdPayments.length,
      exactRaceLosers409: approve409 === createdPayments.length,
      duplicateImageRejected: duplicateBlocked409,
      zero5xx: proof5xx === 0 && approve5xx === 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario 6: Background Queue, Conservation & Reconciliation Sweep under Load
// ---------------------------------------------------------------------------

async function runScenario6BackgroundAndReconciliation(baseUrl, cfg, tokens, approvedPayments) {
  logLine(
    '\n[6/6] Job nền BullMQ (Report Export), đối soát sao kê & kiểm tra bảo toàn tiền khi đang có tải...',
  );
  await resetRedisThrottlerFast();

  // Baseline queue & dead-letter counts before Scenario 6
  const jobsBeforeRes = await httpRequest(baseUrl, '/api/v1/admin/jobs', {
    headers: { Authorization: `Bearer ${tokens.admin1}` },
  });
  const dlqBefore =
    (jobsBeforeRes.json?.deadLetter?.counts?.waiting || 0) +
    (jobsBeforeRes.json?.deadLetter?.counts?.failed || 0);
  const failedBefore = (jobsBeforeRes.json?.items || []).reduce(
    (acc, q) => acc + (q.counts?.failed || 0),
    0,
  );

  // Start continuous background read load while Scenario 6 executes
  let stopBgTraffic = false;
  let bgReadCount = 0;
  let bgRead5xx = 0;
  const bgLoop = (async () => {
    const bgRoutes = ['/api/v1/public/products', '/api/v1/public/stores'];
    while (!stopBgTraffic) {
      await resetRedisThrottlerFast();
      const batch = Array.from(
        { length: cfg.bgReaderConcurrency * 2 },
        (_, i) => bgRoutes[i % bgRoutes.length],
      );
      const resList = await runPool(batch, cfg.bgReaderConcurrency, (r) => httpRequest(baseUrl, r));
      for (const r of resList) {
        bgReadCount += 1;
        if (r.status >= 500 || r.status === 0) bgRead5xx += 1;
      }
      await sleep(80);
    }
  })();

  const opLatencies = [];
  const queueCompletionLatencies = [];
  let status5xx = 0;

  try {
    const s6Start = performance.now();

    // 6A. Import CSV Bank Statement matching all approved payments + 4 unmatched bank lines
    const todayStr = new Date().toISOString().slice(0, 10);
    const csvLines = ['date,description,reference,amount'];
    for (let i = 0; i < approvedPayments.length; i += 1) {
      const p = approvedPayments[i];
      csvLines.push(
        `${todayStr},"CK thanh toan ${p.referenceCode}","${p.referenceCode}",${p.depositAmount}`,
      );
    }
    for (let j = 0; j < 4; j += 1) {
      csvLines.push(
        `${todayStr},"CK khong ro ma tham chieu T8 #${j + 1}","UNMATCHED-T8-${Date.now()}-${j}",350000`,
      );
    }

    const stmtRes = await httpRequest(baseUrl, '/api/v1/admin/bank-statements', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.admin1}` },
      body: {
        fileName: `${STATEMENT_PREFIX}${Date.now()}.csv`,
        content: csvLines.join('\n'),
        encoding: 'utf8',
      },
    });
    opLatencies.push(stmtRes.durationMs);
    if (stmtRes.status !== 201 || !stmtRes.json?.id) {
      throw new Error(`Bank statement import failed (${stmtRes.status}): ${stmtRes.raw}`);
    }
    const importId = stmtRes.json.id;

    // 6B. Run reconciliation + concurrent conservation checks + trial balance reads
    const reconPromise = httpRequest(baseUrl, '/api/v1/admin/reconciliation/runs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.admin1}` },
      body: { importId },
    });

    const conservationPromises = Array.from({ length: cfg.conservationConcurrency }, (_, i) =>
      httpRequest(baseUrl, '/api/v1/admin/ledger/conservation/check', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${i % 2 === 0 ? tokens.admin1 : tokens.admin2}`,
        },
      }),
    );

    const trialBalancePromises = [
      httpRequest(baseUrl, '/api/v1/admin/ledger/trial-balance', {
        headers: { Authorization: `Bearer ${tokens.admin1}` },
      }),
      httpRequest(baseUrl, '/api/v1/admin/reconciliation/alerts', {
        headers: { Authorization: `Bearer ${tokens.admin2}` },
      }),
    ];

    // 6C. Enqueue real BullMQ background jobs (`reports` queue -> worker processes Excel/PDF)
    const reportSpecs = [
      { type: 'admin-overview', format: 'xlsx' },
      { type: 'admin-finance', format: 'xlsx' },
      { type: 'admin-operations', format: 'xlsx' },
      { type: 'admin-overview', format: 'pdf' },
      { type: 'admin-finance', format: 'pdf' },
      { type: 'admin-operations', format: 'pdf' },
      { type: 'admin-overview', format: 'xlsx' },
      { type: 'admin-finance', format: 'xlsx' },
    ].slice(0, cfg.reportExportCount);

    const exportStartMap = new Map();
    const exportEnqueuePromises = reportSpecs.map((spec, idx) => {
      const enqAt = performance.now();
      return httpRequest(baseUrl, `/api/v1/reports/${spec.type}/export`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idx % 2 === 0 ? tokens.admin1 : tokens.admin2}`,
        },
        body: { format: spec.format },
      }).then((res) => {
        if (res.json?.id) exportStartMap.set(res.json.id, enqAt);
        return res;
      });
    });

    const [reconRes, conservationResList, auxResList, exportResList] = await Promise.all([
      reconPromise,
      Promise.all(conservationPromises),
      Promise.all(trialBalancePromises),
      Promise.all(exportEnqueuePromises),
    ]);

    for (const r of [reconRes, ...conservationResList, ...auxResList, ...exportResList]) {
      opLatencies.push(r.durationMs);
      if (r.status >= 500 || r.status === 0) status5xx += 1;
    }

    // Fetch JSON report of reconciliation run
    let reconReportOk = false;
    if (reconRes.status === 201 && reconRes.json?.id) {
      const repRes = await httpRequest(
        baseUrl,
        `/api/v1/admin/reconciliation/runs/${reconRes.json.id}/report?format=json`,
        { headers: { Authorization: `Bearer ${tokens.admin1}` } },
      );
      opLatencies.push(repRes.durationMs);
      reconReportOk = repRes.status === 200;
    }

    // Poll BullMQ report export jobs until READY (worker completion time)
    const exportIds = exportResList
      .filter((r) => r.status === 202 && r.json?.id)
      .map((r) => ({
        id: r.json.id,
        token: exportResList.indexOf(r) % 2 === 0 ? tokens.admin1 : tokens.admin2,
      }));

    const pendingIds = new Map(exportIds.map((e) => [e.id, e.token]));
    const pollDeadline = Date.now() + 25_000;
    let exportsReady = 0;
    let exportsFailed = 0;

    while (pendingIds.size > 0 && Date.now() < pollDeadline) {
      await resetRedisThrottlerFast();
      for (const [expId, tok] of [...pendingIds.entries()]) {
        const pollRes = await httpRequest(baseUrl, `/api/v1/reports/exports/${expId}`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        if (pollRes.status === 200) {
          if (pollRes.json?.status === 'READY') {
            exportsReady += 1;
            const enqAt = exportStartMap.get(expId) ?? s6Start;
            queueCompletionLatencies.push(performance.now() - enqAt);
            pendingIds.delete(expId);
          } else if (pollRes.json?.status === 'FAILED') {
            exportsFailed += 1;
            pendingIds.delete(expId);
          }
        }
      }
      if (pendingIds.size > 0) await sleep(120);
    }

    const totalWallMs = performance.now() - s6Start;

    stopBgTraffic = true;
    await bgLoop;
    await resetRedisThrottlerFast();

    // Verify BullMQ queue counts & dead-letter after sweep
    const jobsAfterRes = await httpRequest(baseUrl, '/api/v1/admin/jobs', {
      headers: { Authorization: `Bearer ${tokens.admin1}` },
    });
    const dlqAfter =
      (jobsAfterRes.json?.deadLetter?.counts?.waiting || 0) +
      (jobsAfterRes.json?.deadLetter?.counts?.failed || 0);
    const failedAfter = (jobsAfterRes.json?.items || []).reduce(
      (acc, q) => acc + (q.counts?.failed || 0),
      0,
    );

    const allConservationOk = conservationResList.every(
      (r) => r.status === 200 && r.json?.status === 'OK' && r.json?.ledger?.balanced === true,
    );

    const apiSummary = summarizeLatencies(opLatencies, totalWallMs);
    const workerSummary = summarizeLatencies(queueCompletionLatencies, totalWallMs);

    logLine(
      `  -> Ops: ${apiSummary.count} reqs (p50=${apiSummary.p50Ms}ms p95=${apiSummary.p95Ms}ms p99=${apiSummary.p99Ms}ms) | BullMQ exports READY=${exportsReady}/${exportIds.length} (p95=${workerSummary.p95Ms}ms) | BgTraffic=${bgReadCount} reqs (5xx=${bgRead5xx})`,
    );

    return {
      id: 'S6_QUEUE_CONSERVATION_RECONCILIATION',
      name: 'Job nền BullMQ, đối soát sao kê & kiểm tra bảo toàn tiền dưới tải nền',
      concurrency: cfg.conservationConcurrency + cfg.reportExportCount + cfg.bgReaderConcurrency,
      totalRequests: apiSummary.count,
      metrics: apiSummary,
      workerJobMetrics: workerSummary,
      backgroundTraffic: { requests: bgReadCount, status5xx: bgRead5xx },
      reconciliationSummary: reconRes.json?.summary || null,
      integrity: {
        allConservationOk,
        reconciliationCompleted: reconRes.status === 201 && reconReportOk,
        allWorkerExportsReady:
          exportsReady === reportSpecs.length && exportsFailed === 0 && pendingIds.size === 0,
        newFailedQueueJobs: Math.max(0, failedAfter - failedBefore),
        newDeadLetterJobs: Math.max(0, dlqAfter - dlqBefore),
        zeroFailedOrDeadLetter:
          failedAfter <= failedBefore && dlqAfter <= dlqBefore && exportsFailed === 0,
        zero5xx: status5xx === 0 && bgRead5xx === 0,
      },
    };
  } finally {
    stopBgTraffic = true;
    await bgLoop.catch(() => undefined);
    await resetRedisThrottlerFast();
  }
}

// ---------------------------------------------------------------------------
// Main Orchestrator
// ---------------------------------------------------------------------------

async function main() {
  const cli = parseArgs(process.argv);
  const cfg = getProfileConfig(cli.profile);
  const testStartedIso = new Date().toISOString();

  logLine('========================================================================');
  logLine(`CVC Phase 8 (T8) Load & Performance Benchmark — Profile: ${cli.profile.toUpperCase()}`);
  logLine(`Target API: ${cli.baseUrl} | Started: ${testStartedIso}`);
  logLine('========================================================================');

  // Health check
  const health = await httpRequest(cli.baseUrl, '/health');
  if (health.status !== 200) {
    throw new Error(`API healthcheck failed (${health.status}): ${health.error || health.raw}`);
  }

  const dockerSnapshots = [];
  const beforeDocker = captureDockerStatsSnapshot('before_load');
  if (beforeDocker) dockerSnapshots.push(beforeDocker);

  let fixtures = null;
  let campaignIdCreated = null;
  let postRunVerification = null;
  let cleanupReport = null;
  const scenarios = [];

  try {
    logLine('\n[Setup] Khởi tạo dữ liệu kiểm thử tạm thời (loadtest-t8-*)...');
    fixtures = runBridgeAction('setup', {
      emailPrefix: EMAIL_PREFIX,
      campaignPrefix: CAMPAIGN_PREFIX,
      orderPrefix: ORDER_PREFIX,
      statementPrefix: STATEMENT_PREFIX,
      passwordPlain: PASSWORD_PLAIN,
      loginAccounts: cfg.loginAccounts,
      flashSaleContenders: cfg.flashSaleContenders,
      dealRoomCount: cfg.dealRoomCount,
      paymentCount: cfg.paymentCount,
    });

    const jwtSecret = fixtures.jwtAccessSecret || JWT_SECRET_FALLBACK;
    const mint = (u) =>
      signAccessJwt({ sub: u.id, email: u.email, sid: u.sid, role: u.role }, jwtSecret);

    const tokens = {
      admin1: mint(fixtures.admin1),
      admin2: mint(fixtures.admin2),
      salesUser: mint(fixtures.salesUser),
      supplierUser: mint(fixtures.supplierUser),
      participants: fixtures.participants.map(mint),
      dealRoomBuyers: fixtures.dealRooms.map((r) => mint(r.buyer)),
      payers: fixtures.paymentFixtures.map((p) => mint(p.payer)),
    };

    const s1 = await runScenario1PublicCatalog(cli.baseUrl, cfg, dockerSnapshots);
    scenarios.push(s1);

    const s2 = await runScenario2AuthLogins(cli.baseUrl, cfg, fixtures, dockerSnapshots);
    scenarios.push(s2);

    const s3 = await runScenario3CampaignFlashSale(
      cli.baseUrl,
      cfg,
      fixtures,
      tokens,
      dockerSnapshots,
    );
    campaignIdCreated = s3.campaignId;
    scenarios.push(s3);

    const s4 = await runScenario4DealRoomChat(cli.baseUrl, cfg, fixtures, tokens);
    scenarios.push(s4);

    const s5 = await runScenario5PaymentsAndApprovals(
      cli.baseUrl,
      cfg,
      fixtures,
      tokens,
      dockerSnapshots,
    );
    scenarios.push({
      ...s5,
      payments: undefined,
      approvedPaymentCount: s5.payments.length,
    });

    const s6 = await runScenario6BackgroundAndReconciliation(cli.baseUrl, cfg, tokens, s5.payments);
    scenarios.push(s6);

    // Verify DB & ledger conservation BEFORE cleanup (while loadtest ledger entries exist)
    postRunVerification = runBridgeAction('verify', {
      campaignId: campaignIdCreated,
      paymentIds: s5.payments.map((p) => p.paymentId),
      payerIds: s5.payments.map((p) => p.payer.id),
    });
  } finally {
    logLine(
      '\n[Cleanup] Dọn dẹp toàn bộ dữ liệu tạm (loadtest-t8-*) và kiểm chứng bảo toàn sổ cái...',
    );
    cleanupReport = runBridgeAction('cleanup', {
      emailPrefix: EMAIL_PREFIX,
      campaignPrefix: CAMPAIGN_PREFIX,
      orderPrefix: ORDER_PREFIX,
      statementPrefix: STATEMENT_PREFIX,
      testStartedIso,
      removeEmptyCvcBank: Boolean(fixtures?.baseline?.createdCvcBank),
    });
    const afterDocker = captureDockerStatsSnapshot('after_cleanup');
    if (afterDocker) dockerSnapshots.push(afterDocker);
    httpAgent.destroy();
    httpsAgent.destroy();
  }

  const finishedIso = new Date().toISOString();
  const report = {
    meta: {
      profile: cli.profile,
      baseUrl: cli.baseUrl,
      nodeVersion: process.version,
      startedAt: testStartedIso,
      finishedAt: finishedIso,
    },
    baseline: fixtures?.baseline || null,
    scenarios,
    postRunVerification,
    cleanupReport,
    dockerSnapshots,
  };

  if (cli.jsonOut) {
    const absOut = resolve(cli.jsonOut);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    logLine(`\n[JSON] Đã lưu báo cáo chi tiết tại: ${absOut}`);
  }

  logLine('\n========================================================================');
  logLine('TỔNG KẾT KIỂM CHỨNG TOÀN VẸN & VỆ SINH DỮ LIỆU:');
  logLine(
    `  • Trước khi dọn (sau S5): balanced=${postRunVerification?.trialBalance?.balanced} | DEBIT=${postRunVerification?.trialBalance?.debitTotal} | CREDIT=${postRunVerification?.trialBalance?.creditTotal} | PaymentLedgerTx=${postRunVerification?.paymentLedgerTxCount}`,
  );
  logLine(
    `  • Sau khi dọn (finally):  balanced=${cleanupReport?.trialBalance?.balanced} | DEBIT=${cleanupReport?.trialBalance?.debitTotal} | CREDIT=${cleanupReport?.trialBalance?.creditTotal} | RemainingFixtures=${JSON.stringify(cleanupReport?.remaining)}`,
  );
  logLine('========================================================================');

  // Assert zero critical regressions
  const allIntegrityGreen =
    cleanupReport?.trialBalance?.balanced === true &&
    cleanupReport?.remaining?.users === 0 &&
    cleanupReport?.remaining?.campaigns === 0 &&
    cleanupReport?.remaining?.orders === 0 &&
    cleanupReport?.remaining?.statements === 0 &&
    scenarios.every((s) => s.integrity?.zero5xx === true);

  if (!allIntegrityGreen) {
    process.stderr.write('One or more integrity/hygiene assertions failed!\n');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`\n[FATAL] ${err && err.stack ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});

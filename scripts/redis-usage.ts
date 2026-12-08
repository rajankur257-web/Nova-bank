import { getSharedRedisClient, closeSharedRedisClient } from '../apps/api/src/redis/redis.provider';

function parseInfoSection(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    result[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return result;
}

async function main(): Promise<void> {
  const client = getSharedRedisClient();
  try {
    const [statsRaw, commandStatsRaw, clientsRaw, memoryRaw] = await Promise.all([
      client.info('stats'),
      client.info('commandstats'),
      client.info('clients'),
      client.info('memory'),
    ]);

    const stats = parseInfoSection(statsRaw);
    const clients = parseInfoSection(clientsRaw);
    const memory = parseInfoSection(memoryRaw);
    const commandStats = parseInfoSection(commandStatsRaw);

    console.log('=== NovaBank Redis Usage Summary ===');
    console.log(`Connected clients:         ${clients.connected_clients ?? 'unknown'}`);
    console.log(`Instantaneous ops/sec:     ${stats.instantaneous_ops_per_sec ?? 'unknown'}`);
    console.log(`Total commands processed:  ${stats.total_commands_processed ?? 'unknown'}`);
    console.log(`Used memory:               ${memory.used_memory_human ?? 'unknown'}`);
    console.log('Top commandstats:');

    const entries = Object.entries(commandStats)
      .filter(([key]) => key.startsWith('cmdstat_'))
      .map(([key, val]) => {
        const callsMatch = val.match(/calls=(\d+)/);
        return { cmd: key.replace('cmdstat_', ''), calls: Number(callsMatch?.[1] ?? 0), raw: val };
      })
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 12);

    for (const entry of entries) {
      console.log(`  - ${entry.cmd}: ${entry.raw}`);
    }
  } finally {
    await closeSharedRedisClient();
  }
}

void main().catch((err) => {
  console.error('Failed to query Redis usage:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

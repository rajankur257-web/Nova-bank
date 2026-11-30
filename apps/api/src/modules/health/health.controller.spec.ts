import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns liveness and readiness payloads', () => {
    const controller = new HealthController();
    expect(controller.live().status).toBe('ok');
    expect(controller.ready().status).toBe('ready');
  });
});

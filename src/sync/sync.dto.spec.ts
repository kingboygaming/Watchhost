import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SyncRequestDto } from './dto/sync-request.dto';

describe('SyncRequestDto nested validation', () => {
  it('rejects alert event missing required fields', async () => {
    const dto = plainToInstance(SyncRequestDto, {
      deviceId: 'D1',
      idempotencyKey: 'k1',
      alertEvents: [{ deviceId: 'D1', alertType: 'SOS' }],
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts valid nested alert event', async () => {
    const dto = plainToInstance(SyncRequestDto, {
      deviceId: 'D1',
      idempotencyKey: 'k1',
      alertEvents: [{
        deviceId: 'D1',
        bootId: 'b1',
        eventSequence: 1,
        alertType: 'SOS',
        priority: 'EMERGENCY',
        eventTimestamp: '2026-05-29T10:00:00Z',
      }],
    });
    const errors = await validate(dto);
    expect(errors).toEqual([]);
  });
});
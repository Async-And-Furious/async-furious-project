import { stableSeedId } from '../scripts/stable-seed-id';

describe('stableSeedId', () => {
  it('returns deterministic RFC 4122 UUIDv5 values for stable names', () => {
    const id = stableSeedId('billing-demo:pending-budget');

    expect(stableSeedId('billing-demo:pending-budget')).toBe(id);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableSeedId('billing-demo:pending-payment')).not.toBe(id);
  });
});

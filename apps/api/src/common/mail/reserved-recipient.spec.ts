import { isReservedCnRecipient } from './reserved-recipient';

describe('CN QA email policy', () => {
  it.each(['cn-sourcing@cvc.dev', ' CN-LEAD@CVC.DEV '])(
    'reserves %s only in production',
    (email) => {
      expect(isReservedCnRecipient(email, true)).toBe(true);
      expect(isReservedCnRecipient(email, false)).toBe(false);
    },
  );

  it.each(['cn-lead@example.com', 'other@cvc.dev', 'cn-sourcing@cvc.dev.example.com'])(
    'keeps normal delivery for %s',
    (email) => {
      expect(isReservedCnRecipient(email, true)).toBe(false);
    },
  );
});

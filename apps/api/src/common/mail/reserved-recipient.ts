// These two QA logins have no trusted mailbox. Never deliver credentials or
// business notifications to the external domain from a live deployment.
export function isReservedCnRecipient(email: string, production: boolean): boolean {
  if (!production) return false;
  const address = email.trim().toLowerCase();
  return address === 'cn-sourcing@cvc.dev' || address === 'cn-lead@cvc.dev';
}

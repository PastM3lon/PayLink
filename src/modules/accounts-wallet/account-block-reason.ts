export enum AccountBlockReason {
  SUSPECTED_FRAUD = 'SUSPECTED_FRAUD',
  IDENTITY_REVIEW = 'IDENTITY_REVIEW',
  COMPLIANCE_REVIEW = 'COMPLIANCE_REVIEW',
  TERMS_VIOLATION = 'TERMS_VIOLATION',
  OTHER = 'OTHER',
}

export function isAccountBlockReason(
  value: unknown,
): value is AccountBlockReason {
  return (
    typeof value === 'string' &&
    Object.values(AccountBlockReason).some((reason) => reason === value)
  );
}

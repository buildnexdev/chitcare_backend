export const SUIT_FILE_EP_CLOSING_REPORT = {
  title: 'Suit File EP Closing Register',
  columns: [
    { key: 'chitReference', label: 'Chit Ref' },
    { key: 'suitFileNo', label: 'SF No' },
    { key: 'epNo', label: 'EP No' },
    { key: 'closingDate', label: 'EP Close Date' },
    { key: 'subscriberName', label: 'Name' },
    { key: 'epClaimAmount', label: 'EP Claim', align: 'right' as const },
    { key: 'balance', label: 'Balance', align: 'right' as const },
  ],
} as const;
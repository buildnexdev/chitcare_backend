export const SUIT_FILE_EP_DECLARATION_REPORT = {
  title: 'Suit File EP Declaration Register',
  columns: [
    { key: 'chitReference', label: 'Chit Ref' },
    { key: 'subscriberName', label: 'Name' },
    { key: 'epDate', label: 'EP Date' },
    { key: 'suitFileNo', label: 'SF No' },
    { key: 'epNo', label: 'EP No' },
    { key: 'totalAmt', label: 'EP Amount', align: 'right' as const },
    { key: 'epCost', label: 'EP Cost', align: 'right' as const },
    { key: 'totalEpClaim', label: 'Claim Amount', align: 'right' as const },
  ],
} as const;
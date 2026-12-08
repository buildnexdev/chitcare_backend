export const SUIT_FILE_SETTLEMENT_REPORT = {
  title: 'Suit File Settlement Register',
  columns: [
    { key: 'settleDate', label: 'Settle Date' },
    { key: 'suitFileNo', label: 'SF No' },
    { key: 'subscriberName', label: 'Name' },
    { key: 'settleType', label: 'Settle Type' },
    { key: 'settleAmount', label: 'Settle Amount', align: 'right' as const },
    { key: 'authorizedBy', label: 'Authorized By' },
  ],
} as const;
export const SUIT_FILE_RECEIPT_REPORT = {
  title: 'Suit Filed Receipt Register',
  columns: [
    { key: 'subscriberName', label: 'Subscriber' },
    { key: 'groupCode', label: 'Group' },
    { key: 'ticketNumber', label: 'Ticket' },
    { key: 'receiptNo', label: 'Rec.No' },
    { key: 'mode', label: 'Mode' },
    { key: 'receiptDate', label: 'Date' },
    { key: 'receiptAmount', label: 'Amount', align: 'right' as const },
  ],
} as const;
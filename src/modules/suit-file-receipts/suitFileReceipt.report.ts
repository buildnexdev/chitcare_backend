/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file receipt report for the suit file receipts.
 */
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
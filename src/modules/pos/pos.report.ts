export const POS_UPLOAD_LOG_REPORT = {
  title: 'POS Upload Log',
  columns: [
    { key: 'fileName', label: 'File' },
    { key: 'status', label: 'Status' },
    { key: 'createdAt', label: 'Uploaded At' },
    { key: 'message', label: 'Message' },
  ],
} as const;

export const POS_OUTSTANDING_REPORT = {
  title: 'Collection Agent Wise Outstanding Report',
  columns: [
    { key: 'subscriberName', label: 'Subscriber' },
    { key: 'groupCode', label: 'Group' },
    { key: 'ticketNumber', label: 'Ticket' },
    { key: 'netDue', label: 'Outstanding', align: 'right' as const },
  ],
} as const;
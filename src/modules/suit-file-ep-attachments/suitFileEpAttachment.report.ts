/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file ep attachment report for the suit file ep attachments.
 */
export const SUIT_FILE_EP_ATTACHMENT_REPORT = {
  title: 'Suit File EP Attachment Register',
  columns: [
    { key: 'epNo', label: 'EP No' },
    { key: 'epAttachDate', label: 'Attach Date' },
    { key: 'attachType', label: 'Attach Type' },
    { key: 'suitFileNo', label: 'SF No' },
    { key: 'subscriberName', label: 'Name' },
    { key: 'epClaimAmount', label: 'EP Claim Amount', align: 'right' as const },
  ],
} as const;
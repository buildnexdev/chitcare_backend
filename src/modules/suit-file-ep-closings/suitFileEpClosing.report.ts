/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file ep closing report for the suit file ep closings.
 */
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
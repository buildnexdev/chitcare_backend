/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the support schema for the database.
 */
import type { Pool } from 'mysql2/promise';

const AUDIT = `
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`;

const TAIL = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** Help & Support ticket tables. Safe to run on every start. */
export async function createSupportTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSupportTicket (
      ticketID INT AUTO_INCREMENT PRIMARY KEY,
      ticketNo VARCHAR(20) NULL,
      subject VARCHAR(200) NOT NULL,
      category VARCHAR(40) NOT NULL,
      priority VARCHAR(20) NOT NULL DEFAULT 'Medium',
      status VARCHAR(20) NOT NULL DEFAULT 'Open',
      description TEXT NOT NULL,
      raisedBy INT NOT NULL,
      assignedTo INT NULL,
      resolvedAt DATETIME NULL,
      closedAt DATETIME NULL,${AUDIT},
      UNIQUE KEY uq_ticket_no (ticketNo),
      INDEX idx_ticket_status (status),
      INDEX idx_ticket_raised (raisedBy),
      INDEX idx_ticket_assigned (assignedTo)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSupportTicketReply (
      replyID INT AUTO_INCREMENT PRIMARY KEY,
      ticketID INT NOT NULL,
      userID INT NOT NULL,
      message TEXT NOT NULL,
      isInternal TINYINT(1) NOT NULL DEFAULT 0,
      isSystem TINYINT(1) NOT NULL DEFAULT 0,${AUDIT},
      INDEX idx_reply_ticket (ticketID)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSupportTicketAttachment (
      attachmentID INT AUTO_INCREMENT PRIMARY KEY,
      ticketID INT NOT NULL,
      replyID INT NULL,
      fileName VARCHAR(255) NOT NULL,
      filePath VARCHAR(500) NOT NULL,
      fileSize INT NOT NULL DEFAULT 0,
      mimeType VARCHAR(100) NULL,
      uploadedBy INT NULL,${AUDIT},
      INDEX idx_attach_ticket (ticketID),
      INDEX idx_attach_reply (replyID)
    ) ${TAIL}
  `);
}

/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to create the Help & Support ticket routes.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import { intOrNull, pageParams, str } from '../hr/hrCommon';

const router = Router();
router.use(requireAuthentication);

/* ─────────────────────────── Image attachments ─────────────────────────── */
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

const uploadsRoot = path.join(process.cwd(), 'uploads', 'support');
fs.mkdirSync(uploadsRoot, { recursive: true });

const imageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsRoot),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!file.mimetype.startsWith('image/') || !IMAGE_EXTENSIONS.includes(ext)) {
      cb(new Error('Only image files (PNG, JPG, WEBP, GIF) can be attached.'));
      return;
    }
    cb(null, true);
  },
}).array('images', MAX_IMAGES);

/* Accept optional images on a multipart request and turn upload errors into validation errors */
const acceptImages: RequestHandler = (request: Request, response: Response, next: NextFunction) => {
  imageUpload(request, response, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return next(AppError.validation('Each image must be 5 MB or smaller.'));
      if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(AppError.validation(`You can attach up to ${MAX_IMAGES} images.`));
      }
      return next(AppError.validation(error.message));
    }
    return next(AppError.validation(error instanceof Error ? error.message : 'Unable to upload the image.'));
  });
};

/*
 * This function is used to define the uploadedFiles type.
*/
const uploadedFiles = (request: Request) => ((request.files as Express.Multer.File[] | undefined) ?? []);

/*
 * This function is used to define the discardFiles type.
*/
const discardFiles = (files: Express.Multer.File[]) => {
  for (const file of files) fs.promises.unlink(file.path).catch(() => undefined);
};

/*
 * This function is used to define the saveAttachments type.
*/
const saveAttachments = async (ticketID: number, replyID: number | null, userID: number, files: Express.Multer.File[]) => {
  for (const file of files) {
    await pool.query(
      `INSERT INTO tblSupportTicketAttachment (ticketID, replyID, fileName, filePath, fileSize, mimeType, uploadedBy, createdBy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ticketID,
        replyID,
        file.originalname.slice(0, 255),
        `/uploads/support/${file.filename}`,
        file.size,
        file.mimetype,
        userID,
        userID,
      ]
    );
  }
};

export const TICKET_CATEGORIES = [
  'General Query',
  'Bug / Error',
  'Login & Access',
  'Members & Enrolments',
  'Collections & Payments',
  'Reports',
  'HR & Payroll',
  'Feature Request',
  'Other',
] as const;
export const TICKET_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;
export const TICKET_STATUSES = ['Open', 'In Progress', 'Resolved', 'Closed'] as const;

/*
 * This function is used to define the Status type.
*/
type Status = (typeof TICKET_STATUSES)[number];

/*
 * This function is used to define the isStaff type.
*/
const isStaff = (role: string | undefined) => role === 'Admin';

/*
 * This function is used to define the me type.
*/
const me = (request: { user?: { userId: number } }) => {
  const id = request.user?.userId;
  if (!id) throw AppError.unauthorized('Please sign in again.');
  return id;
};

const TICKET_SELECT = `SELECT t.ticketID, t.ticketNo, t.subject, t.category, t.priority, t.status, t.description,
    t.raisedBy, t.assignedTo, ru.FullName AS raisedByName, ru.employeeCode AS raisedByCode,
    au.FullName AS assignedToName,
    DATE_FORMAT(t.createdAt, '%Y-%m-%d %H:%i') AS createdOn,
    DATE_FORMAT(t.updatedAt, '%Y-%m-%d %H:%i') AS updatedOn,
    DATE_FORMAT(t.resolvedAt, '%Y-%m-%d %H:%i') AS resolvedOn,
    (SELECT COUNT(*) FROM tblSupportTicketReply r WHERE r.ticketID = t.ticketID AND r.isSystem = 0 AND r.isPublish = 1) AS replyCount
  FROM tblSupportTicket t
  LEFT JOIN tblUser ru ON ru.UserId = t.raisedBy
  LEFT JOIN tblUser au ON au.UserId = t.assignedTo`;

/*
 * This function is used to define the ticketRow type.
*/
const ticketRow = (row: RowDataPacket) => ({
  ticketID: Number(row.ticketID),
  ticketNo: String(row.ticketNo ?? `TKT-${String(row.ticketID).padStart(6, '0')}`),
  subject: String(row.subject),
  category: String(row.category),
  priority: String(row.priority),
  status: String(row.status),
  description: String(row.description),
  raisedBy: Number(row.raisedBy),
  raisedByName: row.raisedByName ?? null,
  raisedByCode: row.raisedByCode ?? null,
  assignedTo: row.assignedTo === null ? null : Number(row.assignedTo),
  assignedToName: row.assignedToName ?? null,
  createdOn: row.createdOn ?? null,
  updatedOn: row.updatedOn ?? null,
  resolvedOn: row.resolvedOn ?? null,
  replyCount: Number(row.replyCount ?? 0),
});

/* Load a ticket and make sure the caller may see it */
const loadTicket = async (id: number | null, userId: number, role: string | undefined) => {
  if (!id) throw AppError.invalid('Invalid ticket.');
  const [rows] = await pool.query<RowDataPacket[]>(`${TICKET_SELECT} WHERE t.ticketID = ? AND t.isPublish = 1`, [id]);
  if (!rows[0]) throw AppError.notFound('Ticket not found.');
  const ticket = ticketRow(rows[0]);
  if (!isStaff(role) && ticket.raisedBy !== userId) throw AppError.forbidden('You cannot view this ticket.');
  return ticket;
};

/*
 * This function is used to define the addReply type.
*/
const addReply = async (
  ticketID: number,
  userID: number,
  message: string,
  { internal = false, system = false }: { internal?: boolean; system?: boolean } = {}
) => {
  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO tblSupportTicketReply (ticketID, userID, message, isInternal, isSystem, createdBy) VALUES (?, ?, ?, ?, ?, ?)`,
    [ticketID, userID, message, internal ? 1 : 0, system ? 1 : 0, userID]
  );
  await pool.query(`UPDATE tblSupportTicket SET updatedBy = ? WHERE ticketID = ?`, [userID, ticketID]);
  return result.insertId;
};

/* ───────────────────────────── Lookups ───────────────────────────── */
router.get('/lookups', async (request, response) => {
  const [staff] = await pool.query<RowDataPacket[]>(
    `SELECT UserId, FullName FROM tblUser WHERE Role = 'Admin' AND IsActive = 1 ORDER BY FullName`
  );
  sendSuccess(response, {
    categories: TICKET_CATEGORIES,
    priorities: TICKET_PRIORITIES,
    statuses: TICKET_STATUSES,
    isStaff: isStaff(request.user?.role),
    staff: staff.map((row) => ({ userID: Number(row.UserId), fullName: String(row.FullName ?? '') })),
  });
});

/* ───────────────────────────── Tickets ───────────────────────────── */
router.get('/tickets', async (request, response) => {
  const userId = me(request);
  const staff = isStaff(request.user?.role);
  const query = request.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);

  const filters = ['t.isPublish = 1'];
  const params: Array<string | number> = [];
  const scope = str(query.scope);
  if (!staff || scope === 'mine') {
    filters.push('t.raisedBy = ?');
    params.push(userId);
  } else if (scope === 'assigned') {
    filters.push('t.assignedTo = ?');
    params.push(userId);
  } else if (scope === 'unassigned') {
    filters.push('t.assignedTo IS NULL');
  }
  const priority = str(query.priority);
  if (priority) {
    filters.push('t.priority = ?');
    params.push(priority);
  }
  const category = str(query.category);
  if (category) {
    filters.push('t.category = ?');
    params.push(category);
  }
  const search = str(query.search);
  if (search) {
    filters.push('(t.subject LIKE ? OR t.ticketNo LIKE ? OR ru.FullName LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  const baseWhere = filters.join(' AND ');

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT t.status, COUNT(*) AS total FROM tblSupportTicket t LEFT JOIN tblUser ru ON ru.UserId = t.raisedBy
     WHERE ${baseWhere} GROUP BY t.status`,
    params
  );
  const counts = Object.fromEntries(TICKET_STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const row of countRows) counts[String(row.status) as Status] = Number(row.total);
  const allTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);

  const status = str(query.status);
  const listParams = [...params];
  let where = baseWhere;
  const filtered = (TICKET_STATUSES as readonly string[]).includes(status);
  if (filtered) {
    where += ' AND t.status = ?';
    listParams.push(status);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `${TICKET_SELECT} WHERE ${where}
     ORDER BY FIELD(t.status, 'Open', 'In Progress', 'Resolved', 'Closed'),
       FIELD(t.priority, 'Urgent', 'High', 'Medium', 'Low'), t.ticketID DESC
     LIMIT ? OFFSET ?`,
    [...listParams, pageSize, offset]
  );
  sendSuccess(response, {
    page,
    pageSize,
    total: filtered ? counts[status as Status] : allTotal,
    allTotal,
    counts,
    data: rows.map(ticketRow),
  });
});

router.get('/tickets/:id', async (request, response) => {
  const userId = me(request);
  const staff = isStaff(request.user?.role);
  const ticket = await loadTicket(intOrNull(request.params.id), userId, request.user?.role);
  const [replies] = await pool.query<RowDataPacket[]>(
    `SELECT r.replyID, r.userID, r.message, r.isInternal, r.isSystem, u.FullName AS fullName, u.Role AS role,
       DATE_FORMAT(r.createdAt, '%Y-%m-%d %H:%i') AS createdOn
     FROM tblSupportTicketReply r LEFT JOIN tblUser u ON u.UserId = r.userID
     WHERE r.ticketID = ? AND r.isPublish = 1 ${staff ? '' : 'AND r.isInternal = 0'}
     ORDER BY r.replyID`,
    [ticket.ticketID]
  );
  const [files] = await pool.query<RowDataPacket[]>(
    `SELECT attachmentID, replyID, fileName, filePath, fileSize FROM tblSupportTicketAttachment
     WHERE ticketID = ? AND isPublish = 1 ORDER BY attachmentID`,
    [ticket.ticketID]
  );
  const visibleReplies = new Set(replies.map((row) => Number(row.replyID)));
  const attachmentRow = (row: RowDataPacket) => ({
    attachmentID: Number(row.attachmentID),
    fileName: String(row.fileName),
    filePath: String(row.filePath),
    fileSize: Number(row.fileSize),
  });
  const ticketFiles = files.filter((row) => row.replyID === null).map(attachmentRow);
  sendSuccess(response, {
    ...ticket,
    attachments: ticketFiles,
    replies: replies.map((row) => ({
      replyID: Number(row.replyID),
      userID: Number(row.userID),
      fullName: row.fullName ?? null,
      role: row.role ?? null,
      message: String(row.message),
      isInternal: Boolean(row.isInternal),
      isSystem: Boolean(row.isSystem),
      createdOn: row.createdOn ?? null,
      attachments: files
        .filter((file) => file.replyID !== null && Number(file.replyID) === Number(row.replyID) && visibleReplies.has(Number(file.replyID)))
        .map(attachmentRow),
    })),
  });
});

/* Run a handler and delete any uploaded images again if it fails */
const guarded =
  (handler: (request: Request, response: Response) => Promise<void>): RequestHandler =>
  async (request, response, next) => {
    try {
      await handler(request, response);
    } catch (error) {
      discardFiles(uploadedFiles(request));
      next(error);
    }
  };

router.post('/tickets', acceptImages, guarded(async (request, response) => {
  const userId = me(request);
  const subject = str(request.body?.subject);
  const category = str(request.body?.category);
  const priority = str(request.body?.priority) || 'Medium';
  const description = str(request.body?.description);
  if (subject.length < 5) throw AppError.validation('Subject must be at least 5 characters.');
  if (subject.length > 200) throw AppError.validation('Subject can be 200 characters at most.');
  if (!(TICKET_CATEGORIES as readonly string[]).includes(category)) throw AppError.validation('Choose a category.');
  if (!(TICKET_PRIORITIES as readonly string[]).includes(priority)) throw AppError.validation('Choose a priority.');
  if (description.length < 10) throw AppError.validation('Describe the issue in at least 10 characters.');
  if (description.length > 4000) throw AppError.validation('Description can be 4000 characters at most.');

  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO tblSupportTicket (subject, category, priority, status, description, raisedBy, createdBy)
     VALUES (?, ?, ?, 'Open', ?, ?, ?)`,
    [subject, category, priority, description, userId, userId]
  );
  const ticketNo = `TKT-${String(result.insertId).padStart(6, '0')}`;
  await pool.query(`UPDATE tblSupportTicket SET ticketNo = ? WHERE ticketID = ?`, [ticketNo, result.insertId]);
  await saveAttachments(result.insertId, null, userId, uploadedFiles(request));
  sendSuccess(response, { ticketID: result.insertId, ticketNo }, `Ticket ${ticketNo} raised`, 201);
}));

router.post('/tickets/:id/replies', acceptImages, guarded(async (request, response) => {
  const userId = me(request);
  const staff = isStaff(request.user?.role);
  const ticket = await loadTicket(intOrNull(request.params.id), userId, request.user?.role);
  const message = str(request.body?.message);
  const files = uploadedFiles(request);
  if (!message && files.length === 0) throw AppError.validation('Write a message or attach an image.');
  if (message.length > 4000) throw AppError.validation('Message can be 4000 characters at most.');
  if (ticket.status === 'Closed') throw AppError.validation('This ticket is closed. Reopen it to reply.');

  const internal = staff && ['true', '1', true].includes(request.body?.isInternal);
  const replyID = await addReply(ticket.ticketID, userId, message, { internal });
  await saveAttachments(ticket.ticketID, replyID, userId, files);

  if (!internal) {
    if (staff && ticket.status === 'Open') {
      await pool.query(
        `UPDATE tblSupportTicket SET status = 'In Progress', assignedTo = COALESCE(assignedTo, ?), updatedBy = ? WHERE ticketID = ?`,
        [userId, userId, ticket.ticketID]
      );
    } else if (!staff && ticket.status === 'Resolved') {
      await pool.query(`UPDATE tblSupportTicket SET status = 'Open', resolvedAt = NULL, updatedBy = ? WHERE ticketID = ?`, [
        userId,
        ticket.ticketID,
      ]);
      await addReply(ticket.ticketID, userId, 'Ticket reopened by the requester.', { system: true });
    }
  }
  sendSuccess(response, { ticketID: ticket.ticketID }, 'Reply added', 201);
}));

router.patch('/tickets/:id', async (request, response) => {
  const userId = me(request);
  const staff = isStaff(request.user?.role);
  const ticket = await loadTicket(intOrNull(request.params.id), userId, request.user?.role);
  const sets: string[] = [];
  const values: Array<string | number | null> = [];
  const notes: string[] = [];

  const status = str(request.body?.status);
  if (status && status !== ticket.status) {
    if (!(TICKET_STATUSES as readonly string[]).includes(status)) throw AppError.validation('Invalid status.');
    if (!staff) {
      const allowed =
        (status === 'Closed' && ticket.status !== 'Closed') || (status === 'Open' && ['Resolved', 'Closed'].includes(ticket.status));
      if (!allowed) throw AppError.forbidden('You can only close or reopen your own ticket.');
    }
    sets.push('status = ?');
    values.push(status);
    if (status === 'Resolved') sets.push('resolvedAt = NOW()');
    if (status === 'Closed') sets.push('closedAt = NOW()');
    if (status === 'Open' || status === 'In Progress') sets.push('resolvedAt = NULL, closedAt = NULL');
    notes.push(`Status changed from ${ticket.status} to ${status}.`);
  }

  if (staff) {
    const priority = str(request.body?.priority);
    if (priority && priority !== ticket.priority) {
      if (!(TICKET_PRIORITIES as readonly string[]).includes(priority)) throw AppError.validation('Invalid priority.');
      sets.push('priority = ?');
      values.push(priority);
      notes.push(`Priority changed from ${ticket.priority} to ${priority}.`);
    }
    if (request.body && 'assignedTo' in request.body) {
      const assignee = request.body.assignedTo === '' || request.body.assignedTo === null ? null : intOrNull(request.body.assignedTo);
      if (assignee !== ticket.assignedTo) {
        let name = 'Unassigned';
        if (assignee) {
          const [people] = await pool.query<RowDataPacket[]>(
            `SELECT FullName FROM tblUser WHERE UserId = ? AND Role = 'Admin' AND IsActive = 1`,
            [assignee]
          );
          if (!people[0]) throw AppError.validation('Choose a valid staff member.');
          name = String(people[0].FullName ?? 'staff');
        }
        sets.push('assignedTo = ?');
        values.push(assignee);
        notes.push(assignee ? `Assigned to ${name}.` : 'Ticket unassigned.');
      }
    }
  }

  if (!sets.length) throw AppError.validation('Nothing to update.');
  await pool.query(`UPDATE tblSupportTicket SET ${sets.join(', ')}, updatedBy = ? WHERE ticketID = ?`, [
    ...values,
    userId,
    ticket.ticketID,
  ]);
  for (const note of notes) await addReply(ticket.ticketID, userId, note, { system: true });
  sendSuccess(response, { ticketID: ticket.ticketID }, 'Ticket updated');
});

export default router;

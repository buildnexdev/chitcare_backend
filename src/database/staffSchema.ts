/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 23/12/2026
 * @description Staff registration tables and a one-time copy of existing staff rows.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';

const META_START = '---STAFF_META---';
const META_END = '---END_STAFF_META---';

const parseMeta = (remarks?: string | null): Record<string, unknown> => {
  if (!remarks) return {};
  const start = remarks.indexOf(META_START);
  const end = remarks.indexOf(META_END);
  if (start < 0 || end < 0 || end <= start) return {};
  try {
    return JSON.parse(remarks.slice(start + META_START.length, end).trim()) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const text = (value: unknown) => {
  const next = String(value ?? '').trim();
  return next || null;
};

export async function createStaffTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffDetails (
      staff_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_code VARCHAR(40) NOT NULL,
      user_id INT NULL,
      branch_id INT NULL,
      role_id INT NULL,
      name_prefix VARCHAR(10) NULL,
      staff_name VARCHAR(150) NOT NULL,
      relation_type VARCHAR(10) NULL,
      father_husband_name VARCHAR(150) NULL,
      gender VARCHAR(20) NULL,
      date_of_birth DATE NULL,
      age VARCHAR(10) NULL,
      occupation VARCHAR(80) NULL,
      occupation_other VARCHAR(150) NULL,
      mobile VARCHAR(20) NULL,
      alternate_mobile VARCHAR(20) NULL,
      email VARCHAR(255) NULL,
      registration_date DATE NULL,
      department VARCHAR(150) NULL,
      designation VARCHAR(150) NULL,
      date_of_joining DATE NULL,
      photo_path VARCHAR(500) NULL,
      signature_path VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      companyId BIGINT NULL,
      branchId BIGINT NULL,
      UNIQUE KEY uq_staff_code (staff_code),
      INDEX idx_staff_user (user_id),
      INDEX idx_staff_branch (branch_id),
      INDEX idx_staff_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffAdress (
      address_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      address_type VARCHAR(30) NOT NULL,
      door_no VARCHAR(50) NULL,
      street_name VARCHAR(150) NULL,
      address_line1 VARCHAR(255) NULL,
      city VARCHAR(100) NULL,
      district VARCHAR(100) NULL,
      state VARCHAR(100) NULL,
      country VARCHAR(100) NULL,
      pincode VARCHAR(12) NULL,
      phone VARCHAR(20) NULL,
      mobile VARCHAR(20) NULL,
      fax VARCHAR(20) NULL,
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      companyId BIGINT NULL,
      branchId BIGINT NULL,
      UNIQUE KEY uq_staff_address_type (staff_id, address_type),
      INDEX idx_staff_address_staff (staff_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffDocuments (
      document_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      document_name VARCHAR(150) NOT NULL,
      document_type VARCHAR(100) NULL,
      document_number VARCHAR(100) NULL,
      file_path VARCHAR(500) NULL,
      upload_date DATE NULL,
      remarks VARCHAR(255) NULL,
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      companyId BIGINT NULL,
      branchId BIGINT NULL,
      INDEX idx_staff_document_staff (staff_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffExperince (
      experience_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      company_name VARCHAR(200) NULL,
      designation VARCHAR(150) NULL,
      department VARCHAR(150) NULL,
      from_date DATE NULL,
      to_date DATE NULL,
      total_experience VARCHAR(50) NULL,
      reason_for_leaving VARCHAR(255) NULL,
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      companyId BIGINT NULL,
      branchId BIGINT NULL,
      INDEX idx_staff_experience_staff (staff_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffEduction (
      education_id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      qualification VARCHAR(100) NULL,
      course_name VARCHAR(150) NULL,
      specialization VARCHAR(150) NULL,
      institution_name VARCHAR(200) NULL,
      university_board VARCHAR(200) NULL,
      year_of_passing VARCHAR(10) NULL,
      percentage VARCHAR(20) NULL,
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      companyId BIGINT NULL,
      branchId BIGINT NULL,
      INDEX idx_staff_education_staff (staff_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await migrateExistingStaff(pool);
}

async function migrateExistingStaff(pool: Pool): Promise<void> {
  const [existing] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblStaffDetails`
  );
  if (Number(existing[0]?.total ?? 0) > 0) {
    await repairMigratedStaffMeta(pool);
    return;
  }

  const [users] = await pool.query<RowDataPacket[]>(
    `SELECT
       u.UserId, u.employeeCode, u.FullName, u.firstName, u.fatherName, u.dateOfBirth, u.gender,
       u.PhoneNumber, u.alternatePhoneNumber, u.emailID, u.Email, u.addressLine1, u.city, u.district,
       u.state, u.pincode, u.country, u.branchID, u.employeePhoto, u.staff_meta, u.IsActive,
       o.department, o.designation, o.joiningDate, o.employeeStatus,
       (SELECT a.role_id FROM tblUserRoleAssignment a WHERE a.user_id = u.UserId ORDER BY a.role_id LIMIT 1) AS roleId
     FROM tblUser u
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     WHERE u.isPublish = 1
       AND (u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`
  );

  for (const user of users) {
    const meta = parseMeta(user.staff_meta);
    const employee = (meta.employee ?? {}) as Record<string, unknown>;
    const office = (meta.office ?? {}) as Record<string, unknown>;
    const correspond = (meta.correspond ?? {}) as Record<string, unknown>;
    const staffCode = text(user.employeeCode) || `STF-${String(user.UserId).padStart(3, '0')}`;
    const staffName = text(user.firstName) || text(user.FullName) || staffCode;
    const status = text(user.employeeStatus) || (Number(user.IsActive) === 1 ? 'Active' : 'Inactive');
    const photoPath = text(user.employeePhoto);

    const [result] = await pool.query(
      `INSERT INTO tblStaffDetails (
         staff_code, user_id, branch_id, role_id, name_prefix, staff_name, relation_type,
         father_husband_name, gender, date_of_birth, age, occupation, occupation_other,
         mobile, alternate_mobile, email, registration_date, department, designation,
         date_of_joining, photo_path, status, isActive, branchId
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        staffCode,
        user.UserId,
        user.branchID ?? null,
        user.roleId ?? null,
        text(meta.namePrefix),
        staffName,
        text(meta.relationType),
        text(user.fatherName),
        text(user.gender),
        text(user.dateOfBirth),
        text(meta.age),
        text(meta.occupation),
        text(meta.occupationOther),
        text(user.PhoneNumber),
        text(user.alternatePhoneNumber),
        text(user.emailID) || text(user.Email),
        text(meta.registrationDate),
        text(employee.department) || text(user.department),
        text(employee.designation) || text(user.designation),
        text(employee.dateOfJoining) || text(user.joiningDate),
        photoPath && !photoPath.startsWith('data:') ? photoPath : null,
        status,
        status === 'Active' ? 1 : 0,
        user.branchID ?? null,
      ]
    );
    const staffId = Number((result as { insertId: number }).insertId);

    const addresses = [
      {
        type: 'Residential',
        doorNo: meta.resDoorNo,
        streetName: meta.resStreetName,
        addressLine1: user.addressLine1,
        city: user.city,
        district: user.district,
        state: user.state,
        country: user.country,
        pincode: user.pincode,
        phone: meta.resPhone,
      },
      {
        type: 'Office',
        doorNo: office.doorNo,
        streetName: office.streetName,
        addressLine1: office.addressLine1,
        city: office.city,
        district: office.district,
        state: office.state,
        country: office.country,
        pincode: office.pincode,
        phone: office.phone,
        mobile: office.mobile,
        fax: office.fax,
      },
      {
        type: 'Correspondence',
        doorNo: correspond.doorNo,
        streetName: correspond.streetName,
        addressLine1: correspond.addressLine1,
        city: correspond.city,
        district: correspond.district,
        state: correspond.state,
        country: correspond.country,
        pincode: correspond.pincode,
        phone: correspond.phone,
        mobile: correspond.mobile,
      },
    ];

    for (const address of addresses) {
      await pool.query(
        `INSERT INTO tblStaffAdress (
           staff_id, address_type, door_no, street_name, address_line1, city, district,
           state, country, pincode, phone, mobile, fax, branchId
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          staffId,
          address.type,
          text(address.doorNo),
          text(address.streetName),
          text(address.addressLine1),
          text(address.city),
          text(address.district),
          text(address.state),
          text(address.country),
          text(address.pincode),
          text(address.phone),
          text(address.mobile),
          text(address.fax),
          user.branchID ?? null,
        ]
      );
    }

    const [education] = await pool.query<RowDataPacket[]>(
      `SELECT highestQualification, degreeCourseName, specialization, institutionName,
              universityBoard, yearOfPassing, percentageCgpa
       FROM tblUserEducationDetails
       WHERE userID = ? AND isPublish = 1
       ORDER BY sortOrder ASC, userEducationDetailsID ASC`,
      [user.UserId]
    );
    for (const row of education) {
      await pool.query(
        `INSERT INTO tblStaffEduction (
           staff_id, qualification, course_name, specialization, institution_name,
           university_board, year_of_passing, percentage, branchId
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          staffId,
          text(row.highestQualification),
          text(row.degreeCourseName),
          text(row.specialization),
          text(row.institutionName),
          text(row.universityBoard),
          text(row.yearOfPassing),
          row.percentageCgpa == null ? null : String(row.percentageCgpa),
          user.branchID ?? null,
        ]
      );
    }

    const [experience] = await pool.query<RowDataPacket[]>(
      `SELECT previousCompanyName, previousDesignation, previousDepartment, joiningDate,
              relievingDate, totalExperience, reasonForLeaving
       FROM tblUserExperienceDetails
       WHERE userID = ? AND isPublish = 1 AND IFNULL(isFresher, 0) = 0
       ORDER BY sortOrder ASC, userExperienceDetailsID ASC`,
      [user.UserId]
    );
    for (const row of experience) {
      if (!text(row.previousCompanyName) && !text(row.previousDesignation)) continue;
      await pool.query(
        `INSERT INTO tblStaffExperince (
           staff_id, company_name, designation, department, from_date, to_date,
           total_experience, reason_for_leaving, branchId
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          staffId,
          text(row.previousCompanyName),
          text(row.previousDesignation),
          text(row.previousDepartment),
          text(row.joiningDate),
          text(row.relievingDate),
          text(row.totalExperience),
          text(row.reasonForLeaving),
          user.branchID ?? null,
        ]
      );
    }

    const [documents] = await pool.query<RowDataPacket[]>(
      `SELECT documentName, documentType, documentNumber, filePath, uploadDate, remarks
       FROM tblUserDocumentDetails
       WHERE userID = ? AND isPublish = 1
       ORDER BY userDocumentDetailsID ASC`,
      [user.UserId]
    );
    for (const row of documents) {
      await pool.query(
        `INSERT INTO tblStaffDocuments (
           staff_id, document_name, document_type, document_number, file_path, upload_date, remarks, branchId
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          staffId,
          text(row.documentName) || 'Document',
          text(row.documentType),
          text(row.documentNumber),
          text(row.filePath),
          text(row.uploadDate),
          text(row.remarks),
          user.branchID ?? null,
        ]
      );
    }
  }
}

async function repairMigratedStaffMeta(pool: Pool): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT s.staff_id AS staffId, u.staff_meta AS staffMeta, u.addressLine1, u.city, u.district,
            u.state, u.pincode, u.country, u.branchID
     FROM tblStaffDetails s
     JOIN tblUser u ON u.UserId = s.user_id
     WHERE s.name_prefix IS NULL AND u.staff_meta IS NOT NULL`
  );

  for (const row of rows) {
    const meta = parseMeta(row.staffMeta);
    if (!Object.keys(meta).length) continue;
    const employee = (meta.employee ?? {}) as Record<string, unknown>;
    const office = (meta.office ?? {}) as Record<string, unknown>;
    const correspond = (meta.correspond ?? {}) as Record<string, unknown>;
    await pool.query(
      `UPDATE tblStaffDetails
       SET name_prefix = ?, relation_type = ?, age = ?, occupation = ?, occupation_other = ?,
           registration_date = ?, department = COALESCE(department, ?), designation = COALESCE(designation, ?)
       WHERE staff_id = ?`,
      [
        text(meta.namePrefix),
        text(meta.relationType),
        text(meta.age),
        text(meta.occupation),
        text(meta.occupationOther),
        text(meta.registrationDate),
        text(employee.department),
        text(employee.designation),
        row.staffId,
      ]
    );
    await pool.query(
      `UPDATE tblStaffAdress
       SET door_no = ?, street_name = ?, phone = ?
       WHERE staff_id = ? AND address_type = 'Residential'`,
      [text(meta.resDoorNo), text(meta.resStreetName), text(meta.resPhone), row.staffId]
    );
    await pool.query(
      `UPDATE tblStaffAdress
       SET door_no = ?, street_name = ?, address_line1 = ?, city = ?, district = ?, state = ?,
           country = ?, pincode = ?, phone = ?, mobile = ?, fax = ?
       WHERE staff_id = ? AND address_type = 'Office'`,
      [
        text(office.doorNo),
        text(office.streetName),
        text(office.addressLine1),
        text(office.city),
        text(office.district),
        text(office.state),
        text(office.country),
        text(office.pincode),
        text(office.phone),
        text(office.mobile),
        text(office.fax),
        row.staffId,
      ]
    );
    await pool.query(
      `UPDATE tblStaffAdress
       SET door_no = ?, street_name = ?, address_line1 = ?, city = ?, district = ?, state = ?,
           country = ?, pincode = ?, phone = ?, mobile = ?
       WHERE staff_id = ? AND address_type = 'Correspondence'`,
      [
        text(correspond.doorNo),
        text(correspond.streetName),
        text(correspond.addressLine1),
        text(correspond.city),
        text(correspond.district),
        text(correspond.state),
        text(correspond.country),
        text(correspond.pincode),
        text(correspond.phone),
        text(correspond.mobile),
        row.staffId,
      ]
    );
  }
}

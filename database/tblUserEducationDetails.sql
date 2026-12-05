CREATE TABLE IF NOT EXISTS tblUserEducationDetails (
  userEducationDetailsID INT AUTO_INCREMENT PRIMARY KEY,
  userID INT NOT NULL,
  highestQualification VARCHAR(100) NULL,
  degreeCourseName VARCHAR(150) NULL,
  specialization VARCHAR(150) NULL,
  institutionName VARCHAR(200) NULL,
  universityBoard VARCHAR(200) NULL,
  yearOfPassing VARCHAR(10) NULL,
  percentageCgpa DECIMAL(6,2) NULL,
  educationType VARCHAR(50) NULL,
  certificateFile VARCHAR(500) NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_education_user (userID),
  CONSTRAINT fk_education_user FOREIGN KEY (userID) REFERENCES tblUser(userID) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

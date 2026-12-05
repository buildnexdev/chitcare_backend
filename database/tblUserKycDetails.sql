CREATE TABLE IF NOT EXISTS tblUserKycDetails (
  userKycDetailsID INT AUTO_INCREMENT PRIMARY KEY,
  userID INT NOT NULL,
  aadhaarNumber VARCHAR(64) NULL,
  panNumber VARCHAR(20) NULL,
  voterId VARCHAR(40) NULL,
  passportNumber VARCHAR(40) NULL,
  drivingLicenceNumber VARCHAR(40) NULL,
  aadhaarVerificationStatus VARCHAR(20) NOT NULL DEFAULT 'Pending',
  panVerificationStatus VARCHAR(20) NOT NULL DEFAULT 'Pending',
  kycVerifiedBy INT NULL,
  kycVerifiedDate DATE NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kyc_user (userID),
  CONSTRAINT fk_kyc_user FOREIGN KEY (userID) REFERENCES tblUser(userID) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
